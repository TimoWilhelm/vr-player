const COOKIE = '__Host-vr-player';
const SESSION_TTL = 8 * 60 * 60 * 1000;
const GRANT_TTL = 6 * 60 * 60 * 1000;
const encoder = new TextEncoder();

type Session = {
  id: string;
  ip: string;
  agent: string;
  origin: string;
  expires: number;
};
type Grant = { session: string; url: string; expires: number };

async function key(secret: string) {
  if (!secret || secret.length < 32)
    throw new Error('Missing proxy signing secret');
  return crypto.subtle.importKey(
    'raw',
    await crypto.subtle.digest('SHA-256', encoder.encode(secret)),
    'AES-GCM',
    false,
    ['encrypt', 'decrypt'],
  );
}
async function seal(value: object, purpose: string, secret: string) {
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const encrypted = await crypto.subtle.encrypt(
    { name: 'AES-GCM', iv, additionalData: encoder.encode(purpose) },
    await key(secret),
    encoder.encode(JSON.stringify(value)),
  );
  const bytes = new Uint8Array(iv.length + encrypted.byteLength);
  bytes.set(iv);
  bytes.set(new Uint8Array(encrypted), iv.length);
  return btoa(String.fromCharCode(...bytes))
    .replaceAll('+', '-')
    .replaceAll('/', '_')
    .replaceAll('=', '');
}
async function unseal(
  value: string,
  purpose: string,
  secret: string,
): Promise<unknown> {
  if (!value || value.length > 12_000 || !/^[\w-]+$/.test(value)) return null;
  try {
    const bytes = Uint8Array.from(
      atob(value.replaceAll('-', '+').replaceAll('_', '/')),
      (char) => char.charCodeAt(0),
    );
    const plain = await crypto.subtle.decrypt(
      {
        name: 'AES-GCM',
        iv: bytes.slice(0, 12),
        additionalData: encoder.encode(purpose),
      },
      await key(secret),
      bytes.slice(12),
    );
    return JSON.parse(new TextDecoder().decode(plain));
  } catch {
    return null;
  }
}
function isRecord(value: unknown): value is Record<string, unknown> {
  return !!value && typeof value === 'object';
}
export function inPlayer(request: Request, video = false): boolean {
  const origin = new URL(request.url).origin;
  const referrer = request.headers.get('Referer');
  if (request.headers.get('Sec-Fetch-Site') !== 'same-origin' || !referrer)
    return false;
  try {
    const ref = new URL(referrer);
    if (ref.origin !== origin || ref.pathname.startsWith('/api/')) return false;
  } catch {
    return false;
  }
  if (request.headers.has('Origin') && request.headers.get('Origin') !== origin)
    return false;
  return video
    ? request.headers.get('Sec-Fetch-Dest') === 'video'
    : request.headers.get('Origin') === origin &&
        request.headers.get('X-VR-Player') === '1';
}
export async function getSession(
  request: Request,
  secret: string,
): Promise<Session | null> {
  const cookie = request.headers.get('Cookie') || '';
  if (cookie.length > 16_384) return null;
  const token = cookie
    .split(';')
    .map((value) => value.trim())
    .find((value) => value.startsWith(`${COOKIE}=`))
    ?.slice(COOKIE.length + 1);
  const value = await unseal(token || '', 'vr-player-session-v1', secret);
  if (
    !isRecord(value) ||
    typeof value.id !== 'string' ||
    value.ip !== request.headers.get('CF-Connecting-IP') ||
    value.agent !== (request.headers.get('User-Agent') || '').slice(0, 512) ||
    value.origin !== new URL(request.url).origin ||
    typeof value.expires !== 'number' ||
    value.expires <= Date.now()
  )
    return null;
  return value as Session;
}
export async function sessionResponse(
  request: Request,
  secret: string,
): Promise<Response> {
  const existing = await getSession(request, secret);
  const session = existing || {
    id: crypto.randomUUID(),
    ip: request.headers.get('CF-Connecting-IP')!,
    agent: (request.headers.get('User-Agent') || '').slice(0, 512),
    origin: new URL(request.url).origin,
    expires: Date.now() + SESSION_TTL,
  };
  const csrf = await seal(
    { session: session.id, expires: session.expires },
    'vr-player-csrf-v1',
    secret,
  );
  const headers = new Headers({ 'Cache-Control': 'no-store' });
  if (!existing)
    headers.set(
      'Set-Cookie',
      `${COOKIE}=${await seal(session, 'vr-player-session-v1', secret)}; HttpOnly; Secure; SameSite=Strict; Path=/; Max-Age=${SESSION_TTL / 1000}`,
    );
  return Response.json({ csrf }, { headers });
}
export async function validCsrf(
  request: Request,
  session: Session,
  secret: string,
): Promise<boolean> {
  const value = await unseal(
    request.headers.get('X-VR-Token') || '',
    'vr-player-csrf-v1',
    secret,
  );
  return (
    isRecord(value) &&
    value.session === session.id &&
    typeof value.expires === 'number' &&
    value.expires > Date.now()
  );
}
export async function createGrant(
  session: Session,
  url: string,
  secret: string,
): Promise<string> {
  return seal(
    {
      session: session.id,
      url,
      expires: Math.min(session.expires, Date.now() + GRANT_TTL),
    },
    'vr-player-video-v1',
    secret,
  );
}
export async function readGrant(
  token: string,
  session: Session,
  secret: string,
): Promise<Grant | null> {
  const value = await unseal(token, 'vr-player-video-v1', secret);
  if (
    !isRecord(value) ||
    value.session !== session.id ||
    typeof value.url !== 'string' ||
    typeof value.expires !== 'number' ||
    value.expires <= Date.now()
  )
    return null;
  return value as Grant;
}
export async function readGrantUrl(request: Request): Promise<string | null> {
  if (!request.headers.get('Content-Type')?.startsWith('application/json'))
    return null;
  const reader = request.body?.getReader();
  if (!reader) return null;
  let text = '';
  let bytes = 0;
  const decoder = new TextDecoder();
  let timedOut = false;
  const timer = setTimeout(() => {
    timedOut = true;
    void reader.cancel().catch(() => {});
  }, 5000);
  try {
    for (;;) {
      const result = await reader.read();
      if (result.done) break;
      const value: unknown = result.value;
      if (!(value instanceof Uint8Array)) return null;
      bytes += value.byteLength;
      if (bytes > 8192) {
        await reader.cancel();
        return null;
      }
      text += decoder.decode(value, { stream: true });
    }
    if (timedOut) return null;
    const body: unknown = JSON.parse(text + decoder.decode());
    return isRecord(body) && typeof body.url === 'string' ? body.url : null;
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
    reader.releaseLock();
  }
}
