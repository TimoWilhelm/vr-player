import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  getDroppedUrl,
  loadVideo,
  parseVideoUrl,
  videoName,
} from '../.test-build/videoSource.js';

const url = 'https://example.com/video.mp4?token=abc%2Bdef&expires=123';

test('accepts web video links without changing signed query strings', () => {
  assert.equal(parseVideoUrl(`  ${url}\n`), url);
  assert.equal(
    parseVideoUrl('http://localhost:8000/video.mp4'),
    'http://localhost:8000/video.mp4',
  );
  for (const value of [
    'javascript:alert(1)',
    'file:///video.mp4',
    'data:video/mp4,abc',
    'not a link',
  ]) {
    assert.equal(parseVideoUrl(value), null);
  }
});

test('reads browser link drops and ignores URI-list comments', () => {
  const data = {
    getData: (type) =>
      type === 'text/uri-list' ? `# A browser link\r\n${url}\r\n` : 'A title',
  };
  assert.equal(getDroppedUrl(data), url);
});

test('reads plain text drops and rejects non-URL text', () => {
  assert.equal(
    getDroppedUrl({ getData: (type) => (type === 'text/plain' ? url : '') }),
    url,
  );
  assert.equal(getDroppedUrl({ getData: () => '' }), null);
  assert.equal(getDroppedUrl({ getData: () => 'some text' }), null);
});

test('source names use the filename rather than secret query parameters', () => {
  assert.equal(videoName(url), 'video.mp4');
  assert.equal(videoName('https://example.com/a%20video.mp4'), 'a video.mp4');
  assert.equal(videoName('https://example.com/'), 'example.com');
  assert.equal(videoName('https://example.com/%ZZ.mp4'), '%ZZ.mp4');
});

function media(t) {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  globalThis.HTMLMediaElement = { HAVE_CURRENT_DATA: 2 };
  t.after(() => {
    delete globalThis.HTMLMediaElement;
  });
  const video = Object.assign(new EventTarget(), {
    readyState: 0,
    videoWidth: 640,
    videoHeight: 360,
  });
  const controller = new AbortController();
  return { video, controller, promise: loadVideo(video, controller.signal) };
}

test('only resolves after a frame is decoded', async (t) => {
  const { video, promise } = media(t);
  let done = false;
  void promise.then(() => {
    done = true;
  });
  video.dispatchEvent(new Event('loadedmetadata'));
  await Promise.resolve();
  assert.equal(done, false);
  video.dispatchEvent(new Event('loadeddata'));
  await promise;
  assert.equal(done, true);
  t.mock.timers.tick(30000);
});

test('rejects media errors instead of committing a failed source', async (t) => {
  const { video, promise } = media(t);
  const rejected = assert.rejects(promise, /Unable to load video/);
  video.dispatchEvent(new Event('error'));
  await rejected;
});

test('rejects audio-only playback when the video codec cannot be decoded', async (t) => {
  const { video, promise } = media(t);
  video.videoWidth = 0;
  video.videoHeight = 0;
  const rejected = assert.rejects(promise, /Unable to load video/);
  video.dispatchEvent(new Event('loadeddata'));
  await rejected;
});

test('aborts superseded loads and ignores late media events', async (t) => {
  const { video, controller, promise } = media(t);
  const rejected = assert.rejects(promise, { name: 'AbortError' });
  controller.abort();
  video.dispatchEvent(new Event('loadeddata'));
  await rejected;
});

test('times out an unresponsive video host', async (t) => {
  const { promise } = media(t);
  const rejected = assert.rejects(promise, /Unable to load video/);
  t.mock.timers.tick(30000);
  await rejected;
});
