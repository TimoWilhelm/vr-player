import {
  loadRemoteVideo,
  loadVideo,
  parseVideoUrl,
  videoName,
} from 'helper/videoSource';
import { toast } from 'react-hot-toast';
import { useCallback, useEffect, useRef, useState } from 'react';

export type VideoSource = {
  url: string;
  name: string;
  kind: 'file' | 'url';
  width: number;
  height: number;
  duration: number;
};

/** Validate a new source before replacing the video that's currently playing. */
export function useVideoSource() {
  const [source, setSource] = useState<VideoSource | null>(null);
  const [loading, setLoading] = useState(false);
  const pending = useRef<AbortController | null>(null);

  useEffect(() => () => pending.current?.abort(), []);
  useEffect(
    () => () => {
      if (source?.kind === 'file') URL.revokeObjectURL(source.url);
    },
    [source],
  );

  const open = useCallback(async (input: File | string) => {
    const url =
      typeof input === 'string'
        ? parseVideoUrl(input)
        : URL.createObjectURL(input);
    if (!url) {
      toast.error('Invalid video URL.', {
        id: 'video-source-error',
      });
      return;
    }
    pending.current?.abort();
    const controller = new AbortController();
    pending.current = controller;
    const video = document.createElement('video');
    video.crossOrigin = 'anonymous';
    video.preload = 'auto';
    video.muted = true;
    video.playsInline = true;
    let committed = false;
    setLoading(true);
    try {
      let playbackUrl = url;
      if (typeof input === 'string') {
        playbackUrl = await loadRemoteVideo(video, url, controller.signal);
      } else {
        const loaded = loadVideo(video, controller.signal);
        video.src = url;
        await loaded;
      }
      if (controller.signal.aborted) return;
      toast.dismiss('video-source-error');
      setSource({
        url: playbackUrl,
        name: typeof input === 'string' ? videoName(url) : input.name,
        kind: typeof input === 'string' ? 'url' : 'file',
        width: video.videoWidth,
        height: video.videoHeight,
        duration: video.duration,
      });
      committed = true;
    } catch {
      if (!controller.signal.aborted) {
        toast.error(
          typeof input === 'string'
            ? "Couldn't load video. Check the URL, video format, or CORS permissions."
            : 'Unsupported or unreadable video file.',
          { id: 'video-source-error', duration: 7000 },
        );
      }
    } finally {
      video.removeAttribute('src');
      video.load();
      if (!committed && typeof input !== 'string') URL.revokeObjectURL(url);
      if (pending.current === controller) {
        pending.current = null;
        setLoading(false);
      }
    }
  }, []);

  return { source, loading, open };
}
