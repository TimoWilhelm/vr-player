import { createPortal } from 'react-dom';
import { formatMediaTime } from '@vr-viewer/player';
import { useEffect, useSyncExternalStore } from 'react';
import type { MediaControls } from '@vr-viewer/player';

export function XrMediaOverlay({
  controls,
  session,
  root,
}: {
  controls: MediaControls;
  session: XRSession;
  root: HTMLElement;
}) {
  const state = useSyncExternalStore(controls.subscribe, controls.getSnapshot);
  const canSeek = Number.isFinite(state.duration) && state.duration > 0;

  useEffect(() => {
    root.dataset.active = 'true';
    let waking = false;
    const wake = () => {
      if (!controls.getSnapshot().visible) waking = true;
      controls.reveal();
    };
    const onBeforeSelect = (event: Event) => {
      // DOM clicks own this interaction, so do not also send it into the XR scene.
      event.preventDefault();
      wake();
    };
    const onPointerDown = (event: PointerEvent) => {
      wake();
      if (waking) {
        event.preventDefault();
        event.stopPropagation();
      }
    };
    const onClick = (event: MouseEvent) => {
      if (!waking) return;
      waking = false;
      event.preventDefault();
      event.stopPropagation();
    };
    const onPointerCancel = () => {
      waking = false;
    };
    root.addEventListener('beforexrselect', onBeforeSelect);
    root.addEventListener('pointermove', controls.reveal);
    root.addEventListener('pointerdown', onPointerDown, true);
    root.addEventListener('click', onClick, true);
    root.addEventListener('pointercancel', onPointerCancel);
    root.addEventListener('keydown', controls.reveal);
    session.addEventListener('selectstart', controls.reveal);
    return () => {
      delete root.dataset.active;
      root.removeEventListener('beforexrselect', onBeforeSelect);
      root.removeEventListener('pointermove', controls.reveal);
      root.removeEventListener('pointerdown', onPointerDown, true);
      root.removeEventListener('click', onClick, true);
      root.removeEventListener('pointercancel', onPointerCancel);
      root.removeEventListener('keydown', controls.reveal);
      session.removeEventListener('selectstart', controls.reveal);
      ['dom-hover', 'dom-focus', 'dom-drag'].forEach((key) =>
        controls.setInteracting(key, false),
      );
    };
  }, [controls, root, session]);

  return createPortal(
    <section
      className="xr-media-controls"
      data-visible={state.visible}
      aria-label="VR playback controls"
      aria-hidden={!state.visible}
      inert={!state.visible}
      onPointerEnter={() => controls.setInteracting('dom-hover', true)}
      onPointerLeave={() => controls.setInteracting('dom-hover', false)}
      onFocus={(event) =>
        controls.setInteracting(
          'dom-focus',
          event.target.matches(':focus-visible'),
        )
      }
      onKeyDown={() => controls.setInteracting('dom-focus', true)}
      onBlur={(event) => {
        if (!event.currentTarget.contains(event.relatedTarget))
          controls.setInteracting('dom-focus', false);
      }}
      onPointerDown={(event) => {
        controls.setInteracting('dom-focus', false);
        controls.setInteracting('dom-drag', true);
        if (event.target instanceof HTMLElement)
          event.target.setPointerCapture(event.pointerId);
      }}
      onPointerUp={() => controls.setInteracting('dom-drag', false)}
      onPointerCancel={() => controls.setInteracting('dom-drag', false)}
      onLostPointerCapture={() => controls.setInteracting('dom-drag', false)}
    >
      <div className="xr-media-heading">
        <strong>VR PLAYER</strong>
        <output>
          {formatMediaTime(state.currentTime)} /{' '}
          {formatMediaTime(state.duration)}
        </output>
      </div>
      <label className="xr-seek">
        <span className="sr-only">Playback position</span>
        <input
          type="range"
          min={0}
          max={canSeek ? state.duration : 0}
          step={0.1}
          value={canSeek ? Math.min(state.currentTime, state.duration) : 0}
          disabled={!canSeek}
          aria-valuetext={formatMediaTime(state.currentTime)}
          onChange={(event) => controls.seek(Number(event.target.value))}
        />
      </label>
      <div className="xr-media-buttons">
        <button
          type="button"
          disabled={!canSeek}
          onClick={() => controls.skip(-10)}
          aria-label="Skip backward 10 seconds"
        >
          −10 s
        </button>
        <button
          type="button"
          className="xr-play"
          onClick={() => {
            void controls.togglePlayback();
          }}
        >
          {state.paused ? 'Play' : 'Pause'}
        </button>
        <button
          type="button"
          disabled={!canSeek}
          onClick={() => controls.skip(10)}
          aria-label="Skip forward 10 seconds"
        >
          +10 s
        </button>
        <button
          type="button"
          onClick={controls.toggleMute}
          aria-pressed={state.muted}
        >
          {state.muted ? 'Unmute' : 'Mute'}
        </button>
        <label className="xr-volume">
          <span className="sr-only">Volume</span>
          <input
            type="range"
            min={0}
            max={1}
            step={0.05}
            value={state.muted ? 0 : state.volume}
            onChange={(event) => controls.setVolume(Number(event.target.value))}
          />
        </label>
        <button
          type="button"
          onClick={() => {
            void controls.exit();
          }}
        >
          Exit VR
        </button>
      </div>
      <p className="xr-media-hint">
        Point or tap to show controls · Controls stay visible while paused
      </p>
      {state.error && (
        <p className="xr-media-error" role="alert">
          {state.error}
        </p>
      )}
    </section>,
    root,
  );
}
