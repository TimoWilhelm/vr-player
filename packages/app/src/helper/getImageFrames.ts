import { loadVideo } from './videoSource';

export async function getImageFrames(
  video: HTMLVideoElement,
  signal: AbortSignal,
): Promise<ImageData[]> {
  if (!Number.isFinite(video.duration) || video.duration <= 0) return [];
  const canvas = document.createElement('canvas');
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  if (!ctx) return [];
  // Recognition only needs a small sample, even when the source is an 8K video.
  const scale = Math.min(
    1,
    512 / Math.max(video.videoWidth, video.videoHeight),
  );
  canvas.width = Math.max(2, Math.round((video.videoWidth * scale) / 2) * 2);
  canvas.height = Math.max(2, Math.round((video.videoHeight * scale) / 2) * 2);
  const clone = document.createElement('video');
  clone.crossOrigin = 'anonymous';
  clone.muted = true;
  clone.preload = 'auto';
  try {
    const loaded = loadVideo(clone, signal);
    clone.src = video.currentSrc || video.src;
    await loaded;
    const frames: ImageData[] = [];
    // Seeking one element concurrently only ever samples the final position.
    for (let i = 0; i < 5; i++) {
      const time = video.duration * (0.3 + i * 0.1);
      await new Promise<void>((resolve, reject) => {
        const cleanup = () => {
          clearTimeout(timeout);
          clone.removeEventListener('seeked', onSeeked);
          clone.removeEventListener('error', onError);
          signal.removeEventListener('abort', onAbort);
        };
        const onSeeked = () => {
          cleanup();
          resolve();
        };
        const onError = () => {
          cleanup();
          reject(new Error('Unable to sample video'));
        };
        const onAbort = () => {
          cleanup();
          reject(new DOMException('Aborted', 'AbortError'));
        };
        const timeout = setTimeout(onError, 15000);
        clone.addEventListener('seeked', onSeeked, { once: true });
        clone.addEventListener('error', onError, { once: true });
        signal.addEventListener('abort', onAbort, { once: true });
        if (signal.aborted) onAbort();
        else clone.currentTime = time;
      });
      ctx.drawImage(clone, 0, 0, canvas.width, canvas.height);
      frames.push(ctx.getImageData(0, 0, canvas.width, canvas.height));
    }
    return frames;
  } finally {
    clone.removeAttribute('src');
    clone.load();
  }
}
