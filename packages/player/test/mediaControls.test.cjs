const assert = require('node:assert/strict');
const { test } = require('node:test');
const {
  MediaControls,
  CONTROLS_IDLE_MS,
  formatMediaTime,
} = require('../.test-build/controls/mediaControls');

class Video extends EventTarget {
  paused = true;
  ended = false;
  currentTime = 30;
  duration = 120;
  volume = 0.8;
  muted = false;
  error = null;
  async play() {
    this.paused = false;
    this.dispatchEvent(new Event('play'));
  }
  pause() {
    this.paused = true;
    this.dispatchEvent(new Event('pause'));
  }
}

function setup(t) {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const video = new Video();
  const session = new EventTarget();
  session.end = async () => session.dispatchEvent(new Event('end'));
  const controls = new MediaControls(video, session);
  t.after(() => controls.dispose());
  return { video, session, controls };
}

test('controls hide during playback, reveal on activity, and remain visible while paused', async (t) => {
  const { controls } = setup(t);
  t.mock.timers.tick(CONTROLS_IDLE_MS * 2);
  assert.equal(controls.getSnapshot().visible, true);
  await controls.togglePlayback();
  t.mock.timers.tick(CONTROLS_IDLE_MS - 1);
  assert.equal(controls.getSnapshot().visible, true);
  t.mock.timers.tick(1);
  assert.equal(controls.getSnapshot().visible, false);
  controls.reveal();
  assert.equal(controls.getSnapshot().visible, true);
  await controls.togglePlayback();
  t.mock.timers.tick(CONTROLS_IDLE_MS * 2);
  assert.equal(controls.getSnapshot().visible, true);
});

test('hover, focus and dragging hold controls until all interactions finish', async (t) => {
  const { controls } = setup(t);
  await controls.togglePlayback();
  controls.setInteracting('hover', true);
  controls.setInteracting('drag', true);
  t.mock.timers.tick(CONTROLS_IDLE_MS * 2);
  controls.setInteracting('hover', false);
  t.mock.timers.tick(CONTROLS_IDLE_MS * 2);
  assert.equal(controls.getSnapshot().visible, true);
  controls.setInteracting('drag', false);
  t.mock.timers.tick(CONTROLS_IDLE_MS);
  assert.equal(controls.getSnapshot().visible, false);
});

test('native media updates synchronize without resetting the idle timer', async (t) => {
  const { video, controls } = setup(t);
  await video.play();
  t.mock.timers.tick(2000);
  video.currentTime = 42;
  video.dispatchEvent(new Event('timeupdate'));
  assert.equal(controls.getSnapshot().currentTime, 42);
  t.mock.timers.tick(1000);
  assert.equal(controls.getSnapshot().visible, false);
  video.pause();
  assert.equal(controls.getSnapshot().paused, true);
  assert.equal(controls.getSnapshot().visible, true);
});

test('seeking clamps bounds and ignores unloaded or live duration', (t) => {
  const { video, controls } = setup(t);
  controls.skip(-100);
  assert.equal(video.currentTime, 0);
  controls.seek(500);
  assert.equal(video.currentTime, 120);
  controls.seek(NaN);
  assert.equal(video.currentTime, 120);
  for (const duration of [NaN, Infinity, 0]) {
    video.duration = duration;
    controls.seek(15);
    assert.equal(video.currentTime, 120);
  }
});

test('volume, mute and rejected playback remain usable', async (t) => {
  const { video, controls } = setup(t);
  controls.toggleMute();
  assert.equal(video.muted, true);
  controls.setVolume(2);
  assert.equal(video.volume, 1);
  assert.equal(video.muted, false);
  controls.setVolume(-1);
  assert.equal(video.volume, 0);
  video.play = async () => {
    throw new Error('Blocked');
  };
  await controls.togglePlayback();
  assert.match(controls.getSnapshot().error, /Playback failed/);
  t.mock.timers.tick(CONTROLS_IDLE_MS * 2);
  assert.equal(controls.getSnapshot().visible, true);
});

test('session end removes timers, subscriptions and media listeners', async (t) => {
  const { video, session, controls } = setup(t);
  await controls.togglePlayback();
  let updates = 0;
  controls.subscribe(() => updates++);
  await session.end();
  video.pause();
  controls.reveal();
  t.mock.timers.tick(CONTROLS_IDLE_MS * 2);
  assert.equal(updates, 0);
});

test('formats long and unknown media times', () => {
  assert.equal(formatMediaTime(0), '0:00');
  assert.equal(formatMediaTime(75), '1:15');
  assert.equal(formatMediaTime(3661), '1:01:01');
  assert.equal(formatMediaTime(NaN), '--:--');
  assert.equal(formatMediaTime(Infinity), '--:--');
});
