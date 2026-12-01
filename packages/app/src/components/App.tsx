import { DebugPlayer } from 'components/DebugPlayer';
import { EnterVr } from './EnterVr';
import { OpenFile, VideoUrl } from './OpenVideo';
import { Toaster, toast } from 'react-hot-toast';
import { UI } from './ui/UI';
import { VrPlayer } from 'components/VrPlayer';
import {
  autoDetectAtom,
  autoPlayAtom,
  debugAtom,
  detectingAtom,
  flipLayoutAtom,
  formatAtom,
  layoutAtom,
} from 'atoms/controls';
import { formatMediaTime } from '@vr-viewer/player';
import { getDroppedUrl } from 'helper/videoSource';
import { getImageFrames } from 'helper/getImageFrames';
import { transfer, wrap } from 'comlink';
import { useAtom, useSetAtom } from 'jotai';
import { useEffect, useRef, useState } from 'react';
import { useVideoSource } from 'hooks/useVideoSource';
import { useXRSession } from 'hooks/useXRSession';
import type { DragEvent } from 'react';
import type { VideoRecognitionWorker } from 'worker/videoRecognition.worker';

const worker = wrap<VideoRecognitionWorker>(
  new Worker(
    new URL('../worker/videoRecognition.worker/index.ts', import.meta.url),
    {
      type: 'module',
    },
  ),
);

export function App() {
  const videoRef = useRef<HTMLVideoElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const overlayRef = useRef<HTMLDivElement>(null);
  const dragDepth = useRef(0);
  const [dragging, setDragging] = useState(false);
  const [layout, setLayout] = useAtom(layoutAtom);
  const [flipLayout] = useAtom(flipLayoutAtom);
  const [format, setFormat] = useAtom(formatAtom);
  const [debug, setDebug] = useAtom(debugAtom);
  const [autoPlay] = useAtom(autoPlayAtom);
  const [autoDetect] = useAtom(autoDetectAtom);
  const setDetecting = useSetAtom(detectingAtom);
  const { source, loading, open } = useVideoSource();
  const [readySource, setReadySource] = useState<string | null>(null);
  const ready = !!source && readySource === source.url;
  const [, xrSession] = useXRSession();

  useEffect(() => {
    if (!ready || !videoRef.current || !autoDetect || xrSession) return;
    const controller = new AbortController();
    const video = videoRef.current;
    setDetecting(true);
    void (async () => {
      try {
        const frames = await getImageFrames(video, controller.signal);
        if (controller.signal.aborted || !frames.length) return;
        const [detectedLayout, detectedFormat] = await worker.recognizeVideo(
          transfer(
            frames,
            frames.map((frame) => frame.data.buffer),
          ),
        );
        if (controller.signal.aborted) return;
        if (detectedLayout) setLayout(detectedLayout);
        if (detectedFormat) setFormat(detectedFormat);
      } catch {
        if (!controller.signal.aborted)
          toast.error('Could not detect the video format.');
      } finally {
        if (!controller.signal.aborted) setDetecting(false);
      }
    })();
    return () => {
      controller.abort();
      setDetecting(false);
    };
  }, [
    autoDetect,
    ready,
    source,
    xrSession,
    setDetecting,
    setFormat,
    setLayout,
  ]);

  const onDrop = (event: DragEvent) => {
    event.preventDefault();
    dragDepth.current = 0;
    setDragging(false);
    if (xrSession) return;
    const files = event.dataTransfer.files;
    if (files.length > 1) {
      toast.error('Open one video at a time.');
      return;
    }
    if (files[0]) {
      void open(files[0]);
      return;
    }
    const url = getDroppedUrl(event.dataTransfer);
    if (url) void open(url);
    else toast.error('Drop a video file or an http:// or https:// video link.');
  };

  return (
    <div
      className="desktop-app"
      onDragEnter={(event) => {
        event.preventDefault();
        if (!xrSession) {
          dragDepth.current++;
          setDragging(true);
        }
      }}
      onDragOver={(event) => {
        event.preventDefault();
        event.dataTransfer.dropEffect = xrSession ? 'none' : 'copy';
      }}
      onDragLeave={() => {
        dragDepth.current = Math.max(0, dragDepth.current - 1);
        if (!dragDepth.current) setDragging(false);
      }}
      onDrop={onDrop}
    >
      <Toaster
        position="bottom-center"
        toastOptions={{
          style: {
            background: '#e9edf0',
            color: '#303840',
            border: '1px solid #d5dade',
            borderRadius: 8,
            boxShadow: '0 4px 16px #0002',
            maxWidth: 520,
          },
        }}
      />
      <div ref={overlayRef} className="xr-overlay" />
      {videoRef.current &&
        canvasRef.current &&
        ready &&
        debug &&
        !xrSession && (
          <DebugPlayer
            video={videoRef.current}
            canvas={canvasRef.current}
            layout={layout}
            flipLayout={flipLayout}
            format={format}
          />
        )}
      {videoRef.current && canvasRef.current && ready && xrSession && (
        <VrPlayer
          xrSession={xrSession}
          video={videoRef.current}
          canvas={canvasRef.current}
          layout={layout}
          flipLayout={flipLayout}
          format={format}
          overlayRoot={overlayRef.current}
        />
      )}

      <header className="app-header">
        <h1>VR Player</h1>
        <EnterVr ready={ready && !loading} overlayRoot={overlayRef} />
        <OpenFile disabled={!!xrSession} onOpen={open} />
        <UI disabled={!!xrSession} />
      </header>
      <main className="player-panel" aria-label="Video player">
        <div className="player-stage" aria-busy={loading}>
          <video
            ref={videoRef}
            className="desktop-video"
            src={source?.url}
            hidden={!source}
            playsInline
            preload="auto"
            controls
            autoPlay={autoPlay}
            loop
            crossOrigin="anonymous"
            onLoadedData={() => setReadySource(source?.url ?? null)}
            onError={() => {
              if (source) toast.error('Video playback failed.');
            }}
          />
          <div className="source-controls" data-compact={!!source}>
            {!source && (
              <>
                <p className="empty-player">
                  <span>Just drag and drop a video file anywhere to play!</span>{' '}
                  <span>(It never leaves your browser)</span>
                </p>
                <div className="source-divider" aria-hidden="true">
                  or
                </div>
              </>
            )}
            <VideoUrl loading={loading} disabled={!!xrSession} onOpen={open} />
          </div>
        </div>
      </main>
      <footer className="app-status">
        <span title={source?.name}>
          {source
            ? `${source.name} · ${source.width} × ${source.height} · ${formatMediaTime(source.duration)}`
            : ''}
        </span>
        <a
          href="https://github.com/TimoWilhelm/vr-player"
          target="_blank"
          rel="noopener noreferrer"
        >
          GitHub
        </a>
      </footer>
      <div className="preview-panel" hidden={!debug || !!xrSession || !source}>
        <div className="preview-heading">
          <span>VR preview</span>
          <button
            type="button"
            onClick={() => setDebug(false)}
            aria-label="Close preview"
          >
            ×
          </button>
        </div>
        <canvas ref={canvasRef} />
      </div>
      {dragging && <div className="drop-overlay">Drop video here</div>}
    </div>
  );
}
