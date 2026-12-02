import { isProxyAllowed } from '../helper/mediaUrl.js';

export function publicAddress(address: string): boolean {
  if (address.includes(':')) {
    try {
      const canonical = new URL(`https://[${address}]/`).hostname.slice(1, -1);
      const [first, second] = canonical
        .split(':')
        .map((value) => parseInt(value || '0', 16));
      return (
        first >= 0x2000 &&
        first <= 0x3fff &&
        first !== 0x2002 &&
        !(first === 0x2001 && (second < 0x200 || second === 0xdb8))
      );
    } catch {
      return false;
    }
  }
  if (!/^\d{1,3}(?:\.\d{1,3}){3}$/.test(address)) return false;
  const parts = address.split('.').map(Number);
  if (parts.some((part) => part > 255)) return false;
  const [a, b, c] = parts;
  return !(
    a === 0 ||
    a === 10 ||
    a === 127 ||
    a >= 224 ||
    (a === 100 && b >= 64 && b <= 127) ||
    (a === 169 && b === 254) ||
    (a === 172 && b >= 16 && b <= 31) ||
    (a === 192 && (b === 168 || (b === 0 && (c === 0 || c === 2)))) ||
    (a === 198 && (b === 18 || b === 19 || (b === 51 && c === 100))) ||
    (a === 203 && b === 0 && c === 113)
  );
}
export async function publicDestination(
  url: URL,
  origin: string,
  signal: AbortSignal,
): Promise<boolean> {
  if (!isProxyAllowed(url.href) || url.hostname === new URL(origin).hostname)
    return false;
  const answers = await Promise.all(
    [1, 28].map(async (type) => {
      const dns = new URL('https://cloudflare-dns.com/dns-query');
      dns.searchParams.set('name', url.hostname);
      dns.searchParams.set('type', String(type));
      const response = await fetch(dns, {
        headers: { Accept: 'application/dns-json' },
        signal,
      });
      if (!response.ok) throw new Error('DNS unavailable');
      const result = await response.json<{
        Status?: number;
        Answer?: { type: number; data: string }[];
      }>();
      if (result.Status !== 0 || !Array.isArray(result.Answer)) return [];
      return result.Answer.filter(
        (answer) => answer.type === 1 || answer.type === 28,
      ).map((answer) => answer.data);
    }),
  );
  const addresses = answers.flat();
  return addresses.length > 0 && addresses.every(publicAddress);
}
