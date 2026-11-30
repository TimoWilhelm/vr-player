import { mat4, vec3 } from 'gl-matrix';

export const PANEL_WIDTH = 1.2;
export const PANEL_HEIGHT = 0.42;
export const TEXTURE_WIDTH = 1000;
export const TEXTURE_HEIGHT = 350;

export type PanelPoint = { x: number; y: number };
export type PanelAction =
  | 'play'
  | 'back'
  | 'forward'
  | 'mute'
  | 'exit'
  | 'seek'
  | 'volume';
export type PanelControl = {
  action: PanelAction;
  x: number;
  y: number;
  width: number;
  height: number;
};

export const PANEL_CONTROLS: PanelControl[] = [
  { action: 'seek', x: 40, y: 85, width: 920, height: 50 },
  { action: 'back', x: 40, y: 155, width: 130, height: 76 },
  { action: 'play', x: 185, y: 155, width: 150, height: 76 },
  { action: 'forward', x: 350, y: 155, width: 130, height: 76 },
  { action: 'mute', x: 510, y: 155, width: 130, height: 76 },
  { action: 'volume', x: 660, y: 155, width: 140, height: 76 },
  { action: 'exit', x: 830, y: 155, width: 130, height: 76 },
];

export function hitControl(point: PanelPoint): PanelControl | undefined {
  return PANEL_CONTROLS.find(
    ({ x, y, width, height }) =>
      point.x >= x &&
      point.x <= x + width &&
      point.y >= y &&
      point.y <= y + height,
  );
}

/** Intersect a WebXR -Z target ray with the panel in its local coordinates. */
export function intersectPanel(
  panelMatrix: mat4,
  rayMatrix: Float32Array,
): PanelPoint | null {
  const inverse = mat4.invert(mat4.create(), panelMatrix);
  if (!inverse) return null;
  const local = mat4.multiply(mat4.create(), inverse, rayMatrix);
  const origin = vec3.fromValues(local[12], local[13], local[14]);
  const direction = vec3.fromValues(-local[8], -local[9], -local[10]);
  if (direction[2] >= -0.00001) return null;
  const distance = -origin[2] / direction[2];
  if (distance < 0) return null;
  const x = origin[0] + direction[0] * distance;
  const y = origin[1] + direction[1] * distance;
  if (Math.abs(x) > PANEL_WIDTH / 2 || Math.abs(y) > PANEL_HEIGHT / 2)
    return null;
  return {
    x: (x / PANEL_WIDTH + 0.5) * TEXTURE_WIDTH,
    y: (0.5 - y / PANEL_HEIGHT) * TEXTURE_HEIGHT,
  };
}
