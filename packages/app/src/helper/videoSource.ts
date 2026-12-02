import { getMediaProxyUrl, isProxyAllowed } from './mediaProxy.js';

export function parseVideoUrl(value: string): string | null {
  try {
    const url = new URL(value.trim());
    return url.protocol === 'https:' || url.protocol === 'http:'
      ? url.href
      : null;
  } catch {
    return null;
  }
}

export function getDroppedUrl(
  data: Pick<DataTransfer, 'getData'>,
): string | null {
  // Browser links use text/uri-list, which may include comments and CRLF lines.
  const uriList = data.getData('text/uri-list');
  const uri = uriList
    .split(/\r?\n/)
    .map((line) => line.trim())
    .find((line) => line && !line.startsWith('#'));
  return parseVideoUrl(uri || data.getData('text/plain'));
}

export function videoName(url: string): string {
  const parsed = new URL(url);
  const name = parsed.pathname.split('/').filter(Boolean).pop();
  if (!name) return parsed.hostname;
  try {
    return decodeURIComponent(name);
  } catch {
    return name;
  }
}

export function loadVideo(
  video: HTMLVideoElement,
  signal: AbortSignal,
): Promise<void> {
  return new Promise((resolve, reject) => {
    const cleanup = () => {
      clearTimeout(timeout);
      video.removeEventListener('loadeddata', onLoaded);
      video.removeEventListener('error', onError);
      signal.removeEventListener('abort', onAbort);
    };
    const onLoaded = () => {
      // Audio can load successfully even when this browser can't decode the video.
      if (!video.videoWidth || !video.videoHeight) {
        onError();
        return;
      }
      cleanup();
      resolve();
    };
    const onError = () => {
      cleanup();
      reject(new Error('Unable to load video'));
    };
    const onAbort = () => {
      cleanup();
      reject(new DOMException('Aborted', 'AbortError'));
    };
    const timeout = setTimeout(onError, 30000);
    video.addEventListener('loadeddata', onLoaded, { once: true });
    video.addEventListener('error', onError, { once: true });
    signal.addEventListener('abort', onAbort, { once: true });
    if (signal.aborted) onAbort();
    else if (video.readyState >= HTMLMediaElement.HAVE_CURRENT_DATA) onLoaded();
  });
}

export async function loadRemoteVideo(
  video: HTMLVideoElement,
  url: string,
  signal: AbortSignal,
): Promise<string> {
  const load = async (source: string) => {
    const loaded = loadVideo(video, signal);
    video.src = source;
    await loaded;
    return source;
  };
  try {
    return await load(url);
  } catch (error) {
    if (signal.aborted || !isProxyAllowed(url)) throw error;
    const proxy = await getMediaProxyUrl(url, signal);
    video.removeAttribute('src');
    video.load();
    return load(proxy);
  }
}
