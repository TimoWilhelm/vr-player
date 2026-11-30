import { MediaControls, VrRenderer } from '@vr-viewer/player';
import { XrMediaOverlay } from './XrMediaOverlay';
import { toast } from 'react-hot-toast';
import { useEffect, useState } from 'react';
import type { Format, Layout } from '@vr-viewer/player';

export function VrPlayer({
  xrSession,
  video,
  canvas,
  layout,
  flipLayout,
  format,
  overlayRoot,
}: {
  xrSession: XRSession;
  video: HTMLVideoElement;
  canvas: HTMLCanvasElement;
  layout: Layout;
  flipLayout: boolean;
  format: Format;
  overlayRoot: HTMLElement | null;
}) {
  const [controls, setControls] = useState<MediaControls | null>(null);
  useEffect(() => {
    const mediaControls = new MediaControls(video, xrSession);
    setControls(mediaControls);
    return () => mediaControls.dispose();
  }, [video, xrSession]);

  useEffect(() => {
    if (!controls) return;
    let stopped = false;
    const renderer = new VrRenderer(
      xrSession,
      video,
      canvas,
      layout,
      flipLayout,
      format,
      controls,
    );
    void renderer.start().catch(() => {
      if (stopped) return;
      toast.error('Unable to start VR playback. Please try again.');
      void controls.exit();
    });
    return () => {
      stopped = true;
      renderer.stop();
    };
  }, [canvas, controls, flipLayout, format, layout, video, xrSession]);

  return controls && overlayRoot && xrSession.domOverlayState ? (
    <XrMediaOverlay
      controls={controls}
      session={xrSession}
      root={overlayRoot}
    />
  ) : null;
}
