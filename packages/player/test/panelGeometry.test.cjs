const assert = require('node:assert/strict');
const { test } = require('node:test');
const { mat4 } = require('gl-matrix');
const {
  intersectPanel,
  hitControl,
  PANEL_CONTROLS,
} = require('../.test-build/controls/panelGeometry');

test('controller ray intersects the center of an overlay in front of the viewer', () => {
  const panel = mat4.fromTranslation(mat4.create(), [0, 0, -1.5]);
  assert.deepEqual(intersectPanel(panel, mat4.create()), { x: 500, y: 175 });
});

test('ray intersection respects panel placement and headset rotation', () => {
  const viewer = mat4.fromYRotation(mat4.create(), Math.PI / 2);
  mat4.translate(viewer, viewer, [1, 2, 3]);
  const panel = mat4.translate(mat4.create(), viewer, [0, 0, -1.5]);
  const point = intersectPanel(panel, viewer);
  assert.ok(Math.abs(point.x - 500) < 0.001);
  assert.ok(Math.abs(point.y - 175) < 0.001);
});

test('rays behind, parallel to, or outside the panel do not activate controls', () => {
  const panel = mat4.fromTranslation(mat4.create(), [0, 0, -1.5]);
  assert.equal(
    intersectPanel(panel, mat4.fromYRotation(mat4.create(), Math.PI)),
    null,
  );
  assert.equal(
    intersectPanel(panel, mat4.fromYRotation(mat4.create(), Math.PI / 2)),
    null,
  );
  assert.equal(
    intersectPanel(panel, mat4.fromTranslation(mat4.create(), [2, 0, 0])),
    null,
  );
});

test('each visible control can be targeted without overlapping adjacent controls', () => {
  for (const control of PANEL_CONTROLS) {
    assert.equal(
      hitControl({
        x: control.x + control.width / 2,
        y: control.y + control.height / 2,
      }),
      control,
    );
  }
  assert.equal(hitControl({ x: 10, y: 10 }), undefined);
});
