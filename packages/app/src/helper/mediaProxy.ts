import { isProxyAllowed } from './mediaUrl.js';
export { isProxyAllowed } from './mediaUrl.js';

export async function getMediaProxyUrl(
  value: string,
  signal: AbortSignal,
): Promise<string> {
  if (!isProxyAllowed(value))
    throw new Error('This video URL cannot be proxied.');
  const session = await fetch('/api/video/session', {
    method: 'POST',
    credentials: 'same-origin',
    signal,
    headers: { 'X-VR-Player': '1' },
  });
  if (!session.ok) throw new Error('Could not start a playback session.');
  const { csrf } = (await session.json()) as { csrf?: string };
  if (!csrf) throw new Error('Missing playback session.');
  const grant = await fetch('/api/video/grant', {
    method: 'POST',
    credentials: 'same-origin',
    signal,
    headers: {
      'Content-Type': 'application/json',
      'X-VR-Player': '1',
      'X-VR-Token': csrf,
    },
    body: JSON.stringify({ url: value }),
  });
  if (!grant.ok) throw new Error('Could not authorize video playback.');
  const { token } = (await grant.json()) as { token?: string };
  if (!token) throw new Error('Missing playback grant.');
  return `/api/video?${new URLSearchParams({ token })}`;
}
