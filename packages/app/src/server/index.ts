import {
  createGrant,
  getSession,
  inPlayer,
  readGrant,
  readGrantUrl,
  sessionResponse,
  validCsrf,
} from './access.js';
import { isProxyAllowed } from '../helper/mediaUrl.js';
import { publicDestination } from './destination.js';

const MAX_PROXY_BYTES = 8 * 1024 * 1024;

function failure(status: number, message: string, extra?: HeadersInit) {
  const headers = new Headers(extra);
  headers.set('Cache-Control', 'no-store');
  headers.set('X-Content-Type-Options', 'nosniff');
  return new Response(message, { status, headers });
}

function boundedRange(value: string | null): string | null {
  if (!value) return `bytes=0-${MAX_PROXY_BYTES - 1}`;
  const match = /^bytes=(\d*)-(\d*)$/.exec(value);
  if (!match || (!match[1] && !match[2])) return null;
  if (!match[1]) {
    const length = Number(match[2]);
    return Number.isSafeInteger(length) && length > 0
      ? `bytes=-${Math.min(length, MAX_PROXY_BYTES)}`
      : null;
  }
  const start = Number(match[1]);
  const end = match[2] ? Number(match[2]) : start + MAX_PROXY_BYTES - 1;
  if (!Number.isSafeInteger(start) || !Number.isSafeInteger(end) || end < start)
    return null;
  return `bytes=${start}-${Math.min(end, start + MAX_PROXY_BYTES - 1)}`;
}

export default {
  async fetch(request, env): Promise<Response> {
    const url = new URL(request.url);
    if (!url.pathname.startsWith('/api/')) return env.ASSETS.fetch(request);
    const video = url.pathname === '/api/video';
    if (
      !video &&
      !['/api/video/session', '/api/video/grant'].includes(url.pathname)
    )
      return failure(404, 'Not found.');
    if (
      video
        ? !['GET', 'HEAD'].includes(request.method)
        : request.method !== 'POST'
    ) {
      return failure(405, 'Method not allowed.', {
        Allow: video ? 'GET, HEAD' : 'POST',
      });
    }
    // These checks stop other websites and generic hotlinks. Signed sessions,
    // playback grants and rate limits also constrain non-browser clients.
    if (!inPlayer(request, video)) {
      return failure(403, 'VR Player requests only.');
    }
    const range = boundedRange(request.headers.get('Range'));
    if (!range) return failure(416, 'A single valid byte range is required.');
    const ip = request.headers.get('CF-Connecting-IP');
    if (!ip) return failure(403, 'Missing client address.');
    try {
      const client = await env.VIDEO_PROXY_LIMITER.limit({ key: `ip:${ip}` });
      const total = await env.VIDEO_PROXY_TOTAL_LIMITER.limit({
        key: 'video-proxy',
      });
      if (!client.success || !total.success) {
        return failure(429, 'Too many video requests. Try again shortly.', {
          'Retry-After': '60',
        });
      }
    } catch {
      return failure(503, 'Video proxy temporarily unavailable.');
    }
    if (!env.VIDEO_PROXY_SECRET || env.VIDEO_PROXY_SECRET.length < 32)
      return failure(503, 'Video proxy is not configured.');
    if (url.pathname === '/api/video/session')
      return sessionResponse(request, env.VIDEO_PROXY_SECRET);
    const session = await getSession(request, env.VIDEO_PROXY_SECRET);
    if (!session) return failure(403, 'A valid player session is required.');
    if (url.pathname === '/api/video/grant') {
      if (!(await validCsrf(request, session, env.VIDEO_PROXY_SECRET)))
        return failure(403, 'Invalid player request.');
      const source = await readGrantUrl(request);
      if (
        !source ||
        !isProxyAllowed(source) ||
        new URL(source).hostname === url.hostname
      )
        return failure(400, 'A public video URL is required.');
      return Response.json(
        { token: await createGrant(session, source, env.VIDEO_PROXY_SECRET) },
        { headers: { 'Cache-Control': 'no-store' } },
      );
    }
    const grant = await readGrant(
      url.searchParams.get('token') || '',
      session,
      env.VIDEO_PROXY_SECRET,
    );
    if (!grant) return failure(403, 'Invalid or expired playback grant.');
    const target = grant.url;

    const headers = new Headers({
      Accept: 'video/*',
      'Accept-Encoding': 'identity',
    });
    if (request.method === 'GET') headers.set('Range', range);
    const ifRange = request.headers.get('If-Range');
    if (ifRange) headers.set('If-Range', ifRange);
    const signal = AbortSignal.any([
      request.signal,
      AbortSignal.timeout(30_000),
    ]);
    let upstream: Response | undefined;
    let current = new URL(target);
    try {
      for (let redirects = 0; redirects <= 3; redirects++) {
        if (!(await publicDestination(current, url.origin, signal)))
          return failure(403, 'Video destination is not public.');
        upstream = await fetch(current.href, {
          method: request.method,
          headers,
          redirect: 'manual',
          signal,
        });
        if (![301, 302, 303, 307, 308].includes(upstream.status)) break;
        await upstream.body?.cancel();
        const location = upstream.headers.get('Location');
        if (!location || redirects === 3)
          return failure(502, 'Video redirect failed.');
        current = new URL(location, current);
      }
      if (!upstream) return failure(502, 'Video host unavailable.');
      if (upstream.status === 416) {
        await upstream.body?.cancel();
        return failure(416, 'Video range unavailable.', {
          'Content-Range': upstream.headers.get('Content-Range') || 'bytes */*',
        });
      }
      const type = upstream.headers.get('Content-Type') || '';
      const length = Number(upstream.headers.get('Content-Length'));
      const contentRange = /^bytes (\d+)-(\d+)\/(\d+)$/.exec(
        upstream.headers.get('Content-Range') || '',
      );
      const [start, end, size] = contentRange
        ? contentRange.slice(1).map(Number)
        : [];
      const requestedRange = /^bytes=(\d*)-(\d*)$/.exec(range)!;
      const expectedStart = requestedRange[1]
        ? Number(requestedRange[1])
        : Math.max(0, size - Number(requestedRange[2]));
      const expectedEnd = requestedRange[1]
        ? Math.min(Number(requestedRange[2]), size - 1)
        : size - 1;
      const validRange =
        contentRange &&
        [start, end, size].every(Number.isSafeInteger) &&
        start === expectedStart &&
        end >= start &&
        end <= expectedEnd &&
        size > end &&
        end - start + 1 === length;
      const encoding = upstream.headers.get('Content-Encoding');
      if (
        !upstream.ok ||
        !/^video\/(?:mp4|webm|ogg|quicktime)(?:;|$)/i.test(type) ||
        (encoding && encoding !== 'identity') ||
        (request.method === 'GET' &&
          (upstream.status !== 206 ||
            !upstream.body ||
            !validRange ||
            !Number.isSafeInteger(length) ||
            length <= 0 ||
            length > MAX_PROXY_BYTES))
      ) {
        await upstream.body?.cancel();
        return failure(
          502,
          'The host did not return a bounded video response.',
        );
      }
      const responseHeaders = new Headers({
        'Cache-Control': 'private, no-store',
        'X-Content-Type-Options': 'nosniff',
        'Cross-Origin-Resource-Policy': 'same-origin',
        'Content-Security-Policy': "default-src 'none'; sandbox",
      });
      for (const name of [
        'Content-Type',
        'Content-Length',
        'Content-Range',
        'Accept-Ranges',
        'ETag',
        'Last-Modified',
      ]) {
        const value = upstream.headers.get(name);
        if (value) responseHeaders.set(name, value);
      }
      let bytes = 0;
      const body =
        request.method === 'HEAD'
          ? null
          : upstream.body?.pipeThrough(
              new TransformStream<Uint8Array, Uint8Array>({
                transform(chunk, controller) {
                  bytes += chunk.byteLength;
                  if (bytes > MAX_PROXY_BYTES)
                    throw new Error('Video response exceeded the byte limit.');
                  controller.enqueue(chunk);
                },
              }),
            );
      return new Response(body, {
        status: upstream.status,
        headers: responseHeaders,
      });
    } catch {
      await upstream?.body?.cancel().catch(() => {});
      console.error(
        JSON.stringify({
          message: 'Video proxy upstream failed',
          host: current.hostname,
        }),
      );
      return failure(502, 'Could not fetch the video.');
    }
  },
} satisfies ExportedHandler<Env>;
