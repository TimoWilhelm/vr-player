const assert = require('node:assert/strict');
const { test } = require('node:test');
const { mat4 } = require('gl-matrix');
const {
  MediaControls,
  CONTROLS_IDLE_MS,
} = require('../.test-build/controls/mediaControls');
const { XrMediaControls } = require('../.test-build/controls/xrMediaControls');

function setup(t) {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const originalDocument = global.document;
  const context = new Proxy(
    {},
    { get: (target, key) => target[key] ?? (() => {}) },
  );
  global.document = { createElement: () => ({ getContext: () => context }) };
  const draws = [];
  const regl = () => (props) => draws.push(props);
  regl.texture = () => ({ subimage() {}, destroy() {} });
  regl.prop = () => () => {};
  const video = Object.assign(new EventTarget(), {
    paused: false,
    ended: false,
    currentTime: 30,
    duration: 120,
    volume: 0.8,
    muted: false,
    error: null,
    pause() {
      this.paused = true;
      this.dispatchEvent(new Event('pause'));
    },
    async play() {
      this.paused = false;
      this.dispatchEvent(new Event('play'));
    },
  });
  const source = { targetRaySpace: {} };
  const session = Object.assign(new EventTarget(), {
    inputSources: [source],
    end: async () => {},
  });
  const controls = new MediaControls(video, session);
  const overlay = new XrMediaControls(regl, session, {}, controls);
  const viewer = { transform: { matrix: mat4.create() } };
  let ray = mat4.create();
  const frame = {
    getViewerPose: () => viewer,
    getPose: () => ({ transform: { matrix: ray } }),
  };
  const pointAt = (x, y) => {
    ray = mat4.fromTranslation(mat4.create(), [
      (x / 1000 - 0.5) * 1.2,
      -0.35 + (0.5 - y / 350) * 0.42,
      0,
    ]);
  };
  const dispatch = (type) =>
    session.dispatchEvent(
      Object.assign(new Event(type), { frame, inputSource: source }),
    );
  overlay.update(1, frame, viewer);
  overlay.update(300, frame, viewer);
  t.after(() => {
    overlay.dispose();
    controls.dispose();
    global.document = originalDocument;
  });
  return {
    video,
    controls,
    overlay,
    viewer,
    frame,
    session,
    source,
    pointAt,
    dispatch,
    draws,
  };
}

test('hidden controls consume the wake-up trigger before allowing playback actions', (t) => {
  const { controls, video, pointAt, dispatch, overlay, frame, viewer } =
    setup(t);
  t.mock.timers.tick(CONTROLS_IDLE_MS);
  overlay.update(4000, frame, viewer);
  assert.equal(controls.getSnapshot().visible, false);
  pointAt(260, 193);
  dispatch('selectstart');
  assert.equal(controls.getSnapshot().visible, true);
  assert.equal(video.paused, false);
  dispatch('selectend');
  dispatch('selectstart');
  assert.equal(video.paused, true);
});

test('controller drag seeks continuously and source removal releases the visibility hold', (t) => {
  const {
    video,
    controls,
    overlay,
    frame,
    viewer,
    session,
    source,
    pointAt,
    dispatch,
  } = setup(t);
  pointAt(500, 110);
  dispatch('selectstart');
  assert.ok(Math.abs(video.currentTime - 60) < 0.001);
  pointAt(730, 110);
  overlay.update(500, frame, viewer);
  assert.ok(Math.abs(video.currentTime - 90) < 0.001);
  t.mock.timers.tick(CONTROLS_IDLE_MS * 2);
  assert.equal(controls.getSnapshot().visible, true);
  session.inputSources = [];
  session.dispatchEvent(
    Object.assign(new Event('inputsourceschange'), { removed: [source] }),
  );
  overlay.update(600, frame, viewer);
  t.mock.timers.tick(CONTROLS_IDLE_MS);
  assert.equal(controls.getSnapshot().visible, false);
});

test('overlay renders separately for each eye and interpolates its fade', (t) => {
  const { controls, overlay, frame, viewer, draws } = setup(t);
  const left = { x: 0, y: 0, width: 500, height: 500 };
  const right = { x: 500, y: 0, width: 500, height: 500 };
  overlay.draw(mat4.create(), left);
  overlay.draw(mat4.create(), right);
  assert.equal(draws.length, 2);
  assert.equal(draws[0].opacity, 1);
  assert.equal(draws[0].viewport, left);
  assert.equal(draws[1].viewport, right);
  t.mock.timers.tick(CONTROLS_IDLE_MS);
  overlay.update(425, frame, viewer);
  overlay.draw(mat4.create(), left);
  assert.equal(controls.getSnapshot().visible, false);
  assert.equal(draws[2].opacity, 0.5);
  overlay.update(550, frame, viewer);
  overlay.draw(mat4.create(), left);
  assert.equal(draws.length, 3);
});
