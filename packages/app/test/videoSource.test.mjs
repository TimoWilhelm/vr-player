import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  getDroppedUrl,
  loadVideo,
  loadRemoteVideo,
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

function remoteMedia(t, respond) {
  globalThis.HTMLMediaElement = { HAVE_CURRENT_DATA: 2 };
  t.after(() => delete globalThis.HTMLMediaElement);
  const attempts = [];
  const video = Object.assign(new EventTarget(), {
    readyState: 0,
    videoWidth: 0,
    videoHeight: 0,
    removeAttribute() {},
    load() {
      this.readyState = 0;
      this.videoWidth = 0;
      this.videoHeight = 0;
    },
  });
  Object.defineProperty(video, 'src', {
    set(source) {
      attempts.push(source);
      queueMicrotask(() => respond(source, video));
    },
  });
  return { video, attempts, controller: new AbortController() };
}
function decoded(video) {
  video.videoWidth = 640;
  video.videoHeight = 360;
  video.readyState = 2;
  video.dispatchEvent(new Event('loadeddata'));
}

test('successful direct playback never uses the proxy', async (t) => {
  const api = t.mock.method(globalThis, 'fetch', () => {
    throw new Error('Unexpected proxy request');
  });
  const { video, attempts, controller } = remoteMedia(t, (_source, video) =>
    decoded(video),
  );
  assert.equal(await loadRemoteVideo(video, url, controller.signal), url);
  assert.deepEqual(attempts, [url]);
  assert.equal(api.mock.callCount(), 0);
});

test('a failed direct load obtains a grant and retries the media element', async (t) => {
  let calls = 0;
  t.mock.method(globalThis, 'fetch', async () =>
    Response.json(++calls === 1 ? { csrf: 'session' } : { token: 'grant' }),
  );
  const { video, attempts, controller } = remoteMedia(t, (source, video) =>
    source === url ? video.dispatchEvent(new Event('error')) : decoded(video),
  );
  assert.equal(
    await loadRemoteVideo(video, url, controller.signal),
    '/api/video?token=grant',
  );
  assert.deepEqual(attempts, [url, '/api/video?token=grant']);
  assert.equal(calls, 2);
});

test('aborting a load prevents an automatic proxy retry', async (t) => {
  const api = t.mock.method(globalThis, 'fetch', () => {
    throw new Error('Unexpected proxy request');
  });
  const { video, attempts, controller } = remoteMedia(t, () =>
    controller.abort(),
  );
  await assert.rejects(loadRemoteVideo(video, url, controller.signal), {
    name: 'AbortError',
  });
  assert.deepEqual(attempts, [url]);
  assert.equal(api.mock.callCount(), 0);
});

test('proxy authorization failures do not assign a new media source', async (t) => {
  t.mock.method(
    globalThis,
    'fetch',
    async () => new Response('Forbidden', { status: 403 }),
  );
  const { video, attempts, controller } = remoteMedia(t, (_source, video) =>
    video.dispatchEvent(new Event('error')),
  );
  await assert.rejects(
    loadRemoteVideo(video, url, controller.signal),
    /playback session/,
  );
  assert.deepEqual(attempts, [url]);
});
