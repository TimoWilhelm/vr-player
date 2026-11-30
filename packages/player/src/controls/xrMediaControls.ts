import { CONTROLS_FADE_MS, formatMediaTime } from './mediaControls';
import {
  PANEL_CONTROLS,
  PANEL_HEIGHT,
  PANEL_WIDTH,
  TEXTURE_HEIGHT,
  TEXTURE_WIDTH,
  hitControl,
  intersectPanel,
} from './panelGeometry';
import { mat4 } from 'gl-matrix';
import type { DefaultContext, DrawCommand, Regl, Texture2D } from 'regl';
import type { MediaControls } from './mediaControls';
import type { PanelControl, PanelPoint } from './panelGeometry';

type DrawProps = {
  mvp: mat4;
  opacity: number;
  viewport: XRViewport;
};

/** A stereo, ray-targetable overlay for sessions without DOM overlay support. */
export class XrMediaControls {
  private readonly canvas = document.createElement('canvas');
  private readonly context: CanvasRenderingContext2D;
  private readonly texture: Texture2D;
  private readonly drawPanel: DrawCommand<DefaultContext, DrawProps>;
  private readonly model = mat4.create();
  private readonly mvp = mat4.create();
  private readonly unsubscribe: () => void;
  private readonly drags = new Map<XRInputSource, PanelControl>();
  private points: PanelPoint[] = [];
  private dirty = true;
  private wasVisible = false;
  private opacity = 0;
  private lastTime = 0;
  private lastPaint = -Infinity;

  constructor(
    regl: Regl,
    private readonly session: XRSession,
    private readonly referenceSpace: XRReferenceSpace,
    private readonly controls: MediaControls,
  ) {
    this.canvas.width = TEXTURE_WIDTH;
    this.canvas.height = TEXTURE_HEIGHT;
    const context = this.canvas.getContext('2d');
    if (!context) throw new Error('Unable to create VR controls');
    this.context = context;
    this.texture = regl.texture({
      data: this.canvas,
      flipY: true,
      min: 'linear',
      mag: 'linear',
      wrap: 'clamp',
    });
    this.drawPanel = regl({
      vert: `
        precision highp float;
        attribute vec2 position;
        uniform mat4 mvp;
        varying vec2 uv;
        void main() {
          uv = position + 0.5;
          gl_Position = mvp * vec4(position * vec2(${PANEL_WIDTH}, ${PANEL_HEIGHT}), 0.0, 1.0);
        }
      `,
      frag: `
        precision mediump float;
        uniform sampler2D panel;
        uniform float opacity;
        varying vec2 uv;
        void main() {
          vec4 color = texture2D(panel, uv);
          gl_FragColor = vec4(color.rgb, color.a * opacity);
        }
      `,
      attributes: {
        position: [
          [-0.5, -0.5],
          [0.5, -0.5],
          [0.5, 0.5],
          [-0.5, 0.5],
        ],
      },
      elements: [
        [0, 1, 2],
        [0, 2, 3],
      ],
      uniforms: {
        panel: this.texture,
        mvp: regl.prop<DrawProps, 'mvp'>('mvp'),
        opacity: regl.prop<DrawProps, 'opacity'>('opacity'),
      },
      viewport: regl.prop<DrawProps, 'viewport'>('viewport'),
      depth: { enable: false, mask: false },
      blend: {
        enable: true,
        func: {
          srcRGB: 'src alpha',
          dstRGB: 'one minus src alpha',
          srcAlpha: 'one',
          dstAlpha: 'one minus src alpha',
        },
      },
    });
    this.unsubscribe = controls.subscribe(() => {
      this.dirty = true;
    });
    session.addEventListener('selectstart', this.onSelectStart);
    session.addEventListener('selectend', this.onSelectEnd);
    session.addEventListener('inputsourceschange', this.onSourcesChange);
  }

  private place(pose: XRViewerPose) {
    mat4.copy(this.model, pose.transform.matrix);
    mat4.translate(this.model, this.model, [0, -0.35, -1.5]);
  }

  private pointFor(frame: XRFrame, source: XRInputSource) {
    const pose = frame.getPose(source.targetRaySpace, this.referenceSpace);
    return pose ? intersectPanel(this.model, pose.transform.matrix) : null;
  }

  private onSelectStart = (event: XRInputSourceEvent) => {
    const pose = event.frame.getViewerPose(this.referenceSpace);
    if (!pose) return;
    // A wake-up press only reveals/recenters the panel; it never changes playback.
    if (!this.controls.getSnapshot().visible) {
      this.place(pose);
      this.controls.reveal();
      return;
    }
    const point = this.pointFor(event.frame, event.inputSource);
    const control = point && hitControl(point);
    if (!point || !control) {
      this.place(pose);
      this.controls.reveal();
      return;
    }
    if (control.action === 'seek' || control.action === 'volume') {
      this.drags.set(event.inputSource, control);
      this.controls.setInteracting('xr-drag', true);
      this.adjustSlider(control, point);
    } else {
      switch (control.action) {
        case 'play':
          void this.controls.togglePlayback();
          break;
        case 'back':
          this.controls.skip(-10);
          break;
        case 'forward':
          this.controls.skip(10);
          break;
        case 'mute':
          this.controls.toggleMute();
          break;
        case 'exit':
          void this.controls.exit();
          break;
      }
    }
  };

  private onSelectEnd = (event: XRInputSourceEvent) => {
    this.drags.delete(event.inputSource);
    this.controls.setInteracting('xr-drag', this.drags.size > 0);
  };

  private onSourcesChange = (event: XRInputSourcesChangeEvent) => {
    event.removed.forEach((source) => this.drags.delete(source));
    this.controls.setInteracting('xr-drag', this.drags.size > 0);
  };

  private adjustSlider(control: PanelControl, point: PanelPoint) {
    const fraction = Math.max(
      0,
      Math.min(1, (point.x - control.x) / control.width),
    );
    if (control.action === 'seek')
      this.controls.seek(fraction * this.controls.getSnapshot().duration);
    else this.controls.setVolume(fraction);
  }

  update(time: number, frame: XRFrame, pose: XRViewerPose) {
    const { visible } = this.controls.getSnapshot();
    if (visible && !this.wasVisible) this.place(pose);
    this.wasVisible = visible;
    const step = this.lastTime ? (time - this.lastTime) / CONTROLS_FADE_MS : 0;
    this.opacity = Math.max(
      0,
      Math.min(1, this.opacity + (visible ? step : -step)),
    );
    this.lastTime = time;

    const points: PanelPoint[] = [];
    if (visible) {
      Array.from(this.session.inputSources).forEach((source) => {
        const point = this.pointFor(frame, source);
        if (!point) return;
        points.push(point);
        const drag = this.drags.get(source);
        if (drag) this.adjustSlider(drag, point);
      });
    }
    this.controls.setInteracting(
      'xr-hover',
      points.some((point) => !!hitControl(point)),
    );
    if (
      points.length !== this.points.length ||
      points.some(
        (point, i) =>
          Math.abs(point.x - this.points[i].x) > 1 ||
          Math.abs(point.y - this.points[i].y) > 1,
      )
    ) {
      this.points = points;
      this.dirty = true;
    }
    // Media events and pointer movement invalidate the texture, never the video frame rate.
    if (this.opacity > 0 && this.dirty && time - this.lastPaint >= 33) {
      this.paint();
      this.texture.subimage({ data: this.canvas, flipY: true });
      this.dirty = false;
      this.lastPaint = time;
    }
  }

  draw(viewProjection: mat4, viewport: XRViewport) {
    if (this.opacity <= 0) return;
    mat4.multiply(this.mvp, viewProjection, this.model);
    this.drawPanel({ mvp: this.mvp, opacity: this.opacity, viewport });
  }

  private paint() {
    const ctx = this.context;
    const state = this.controls.getSnapshot();
    const canSeek = Number.isFinite(state.duration) && state.duration > 0;
    ctx.clearRect(0, 0, TEXTURE_WIDTH, TEXTURE_HEIGHT);
    ctx.fillStyle = 'rgba(15, 23, 42, 0.95)';
    ctx.beginPath();
    ctx.roundRect(0, 0, TEXTURE_WIDTH, TEXTURE_HEIGHT, 24);
    ctx.fill();
    ctx.textBaseline = 'middle';
    ctx.textAlign = 'left';
    ctx.font = 'bold 24px system-ui, sans-serif';
    ctx.fillStyle = '#f8fafc';
    ctx.fillText('VR PLAYER', 40, 45);
    ctx.textAlign = 'right';
    ctx.font = '24px system-ui, sans-serif';
    ctx.fillText(
      `${formatMediaTime(state.currentTime)} / ${formatMediaTime(state.duration)}`,
      960,
      45,
    );

    PANEL_CONTROLS.forEach((control) => {
      const { action, x, y, width, height } = control;
      const hovered = this.points.some(
        (point) => hitControl(point) === control,
      );
      ctx.fillStyle = hovered ? '#475569' : '#1e293b';
      ctx.beginPath();
      ctx.roundRect(x, y, width, height, 12);
      ctx.fill();
      if (action === 'seek' || action === 'volume') {
        const fraction =
          action === 'seek'
            ? canSeek
              ? state.currentTime / state.duration
              : 0
            : state.muted
              ? 0
              : state.volume;
        ctx.fillStyle = '#64748b';
        ctx.fillRect(x, y + height / 2 - 4, width, 8);
        ctx.fillStyle = '#38bdf8';
        ctx.fillRect(
          x,
          y + height / 2 - 4,
          width * Math.max(0, Math.min(1, fraction)),
          8,
        );
        if (action === 'volume' || canSeek) {
          ctx.beginPath();
          ctx.arc(
            x + width * Math.max(0, Math.min(1, fraction)),
            y + height / 2,
            10,
            0,
            Math.PI * 2,
          );
          ctx.fill();
        }
        return;
      }
      const labels = {
        back: '-10 s',
        play: state.paused ? 'Play' : 'Pause',
        forward: '+10 s',
        mute: state.muted ? 'Unmute' : 'Mute',
        exit: 'Exit VR',
      };
      ctx.textAlign = 'center';
      ctx.font = 'bold 26px system-ui, sans-serif';
      ctx.fillStyle =
        !canSeek && (action === 'back' || action === 'forward')
          ? '#64748b'
          : '#f8fafc';
      ctx.fillText(labels[action], x + width / 2, y + height / 2);
    });
    ctx.textAlign = 'center';
    ctx.font = '22px system-ui, sans-serif';
    ctx.fillStyle = state.error ? '#fda4af' : '#cbd5e1';
    ctx.fillText(
      state.error || 'Point and select • Hold to seek or change volume',
      500,
      275,
    );
    ctx.fillStyle = '#94a3b8';
    ctx.font = '20px system-ui, sans-serif';
    ctx.fillText('Select anywhere to bring controls back into view', 500, 315);
    this.points.forEach(({ x, y }) => {
      ctx.beginPath();
      ctx.arc(x, y, 8, 0, Math.PI * 2);
      ctx.fillStyle = '#ffffff';
      ctx.fill();
      ctx.strokeStyle = '#0ea5e9';
      ctx.lineWidth = 3;
      ctx.stroke();
    });
  }

  dispose() {
    this.session.removeEventListener('selectstart', this.onSelectStart);
    this.session.removeEventListener('selectend', this.onSelectEnd);
    this.session.removeEventListener(
      'inputsourceschange',
      this.onSourcesChange,
    );
    this.unsubscribe();
    this.controls.setInteracting('xr-drag', false);
    this.controls.setInteracting('xr-hover', false);
    this.drags.clear();
    this.texture.destroy();
  }
}
