import assert from 'node:assert/strict';
import { test } from 'node:test';
import { getMediaProxyUrl, isProxyAllowed } from '../.test-build/mediaProxy.js';
import { publicAddress } from '../.test-build/worker/server/destination.js';
import worker from '../.test-build/worker/server/index.js';

const target =
  'https://test-videos.co.uk/vids/bigbuckbunny/mp4/av1/360/Big_Buck_Bunny_360_10s_1MB.mp4';
const limit = 8 * 1024 * 1024;
function request(path = '/api/video', options = {}) {
  const { headers, ...init } = options;
  return new Request(`https://vrplayer.io${path}`, {
    method: path.split('?')[0] === '/api/video' ? 'GET' : 'POST',
    ...init,
    headers: {
      'sec-fetch-site': 'same-origin',
      'sec-fetch-dest': path.split('?')[0] === '/api/video' ? 'video' : 'empty',
      'cf-connecting-ip': '192.0.2.15',
      referer: 'https://vrplayer.io/',
      origin: 'https://vrplayer.io',
      'user-agent': 'VR Player test browser',
      'x-vr-player': '1',
      ...headers,
    },
  });
}
function environment(overrides = {}) {
  return {
    ASSETS: { fetch: async () => new Response('app') },
    VIDEO_PROXY_SECRET:
      'test-only-signing-secret-that-is-never-used-in-production',
    VIDEO_PROXY_LIMITER: { limit: async () => ({ success: true }) },
    VIDEO_PROXY_TOTAL_LIMITER: { limit: async () => ({ success: true }) },
    ...overrides,
  };
}
async function authorize(env = environment(), source = target) {
  const session = await worker.fetch(request('/api/video/session'), env);
  assert.equal(session.status, 200);
  const cookie = session.headers.get('set-cookie').split(';')[0];
  const { csrf } = await session.json();
  const response = await worker.fetch(
    request('/api/video/grant', {
      headers: {
        cookie,
        'x-vr-token': csrf,
        'content-type': 'application/json',
      },
      body: JSON.stringify({ url: source }),
    }),
    env,
  );
  assert.equal(response.status, 200);
  const { token } = await response.json();
  return {
    cookie,
    csrf,
    token,
    path: `/api/video?${new URLSearchParams({ token })}`,
    session,
  };
}
function videoResponse(body = 'data', extra = {}, status = 206) {
  return new Response(body, {
    status,
    headers: {
      'content-type': 'video/mp4',
      'content-length': '4',
      'content-range': 'bytes 0-3/100',
      'accept-ranges': 'bytes',
      ...extra,
    },
  });
}
function mockUpstream(
  t,
  handler = async () => videoResponse(),
  addresses = ['93.184.216.34'],
) {
  const media = [];
  const calls = t.mock.method(globalThis, 'fetch', async (url, options) => {
    if (new URL(url).origin === 'https://cloudflare-dns.com') {
      return Response.json({
        Status: 0,
        Answer: addresses.map((data) => ({
          type: data.includes(':') ? 28 : 1,
          data,
        })),
      });
    }
    media.push([String(url), options]);
    return handler(url, options);
  });
  return { media, calls };
}

test('accepts arbitrary public web hosts and signed query strings, with no host allowlist', () => {
  for (const url of [
    target,
    'https://arbitrary-cdn.example.com/movie?id=1&signature=a%2Bb',
    'http://media.another-domain.org/video.webm',
  ])
    assert.equal(isProxyAllowed(url), true, url);
  for (const url of [
    'file:///video.mp4',
    'ftp://example.com/video',
    'https://user:password@example.com/video',
    'https://example.com:8443/video',
    'https://localhost/video',
    'https://127.0.0.1/video',
    'https://0x7f000001/video',
    'https://2130706433/video',
    'https://[::1]/video',
    'https://169.254.169.254/video',
    'https://metadata.google.internal/video',
    'https://host.local/video',
    'https://singlelabel/video',
  ])
    assert.equal(isProxyAllowed(url), false, url);
});

test('bootstrap requires the player origin, referrer and custom request header', async (t) => {
  const { calls } = mockUpstream(t);
  for (const headers of [
    { 'sec-fetch-site': 'cross-site' },
    { 'sec-fetch-site': '' },
    { origin: 'https://evil.example' },
    { origin: '' },
    { referer: '' },
    { referer: 'https://evil.example/' },
    { referer: 'https://vrplayer.io/api/video' },
    { 'x-vr-player': '' },
    { 'cf-connecting-ip': '' },
  ])
    assert.equal(
      (
        await worker.fetch(
          request('/api/video/session', { headers }),
          environment(),
        )
      ).status,
      403,
    );
  assert.equal(
    (
      await worker.fetch(
        request('/api/video/session', { method: 'GET' }),
        environment(),
      )
    ).status,
    405,
  );
  assert.equal(calls.mock.callCount(), 0);
});

test('issues an opaque HttpOnly cookie and requires its matching CSRF token', async (t) => {
  const { calls } = mockUpstream(t);
  const env = environment();
  const auth = await authorize(env);
  assert.match(
    auth.session.headers.get('set-cookie'),
    /HttpOnly; Secure; SameSite=Strict; Path=\//,
  );
  assert.equal(auth.token.includes('test-videos'), false);
  for (const headers of [
    {},
    { cookie: auth.cookie },
    { cookie: auth.cookie, 'x-vr-token': 'forged' },
  ]) {
    const response = await worker.fetch(
      request('/api/video/grant', {
        headers: { 'content-type': 'application/json', ...headers },
        body: JSON.stringify({ url: target }),
      }),
      env,
    );
    assert.equal(response.status, 403);
  }
  const other = await authorize(env);
  const response = await worker.fetch(
    request('/api/video/grant', {
      headers: {
        cookie: auth.cookie,
        'x-vr-token': other.csrf,
        'content-type': 'application/json',
      },
      body: JSON.stringify({ url: target }),
    }),
    env,
  );
  assert.equal(response.status, 403);
  assert.equal(calls.mock.callCount(), 0);
});

test('raw URLs, stolen grants without cookies, modified grants, and grants from another session cannot fetch', async (t) => {
  const env = environment();
  const auth = await authorize(env);
  const other = await authorize(env);
  const { calls } = mockUpstream(t);
  const tampered =
    auth.path.slice(0, -2) + (auth.path.endsWith('aa') ? 'bb' : 'aa');
  for (const input of [
    request(`/api/video?url=${encodeURIComponent(target)}`),
    request(auth.path),
    request(tampered, { headers: { cookie: auth.cookie } }),
    request(auth.path, { headers: { cookie: other.cookie } }),
  ])
    assert.equal((await worker.fetch(input, env)).status, 403);
  assert.equal(calls.mock.callCount(), 0);
});

test('playback is bound to the client address, browser, app origin, and video destination', async (t) => {
  const env = environment();
  const auth = await authorize(env);
  const { calls } = mockUpstream(t);
  for (const headers of [
    { 'cf-connecting-ip': '198.51.100.3' },
    { 'user-agent': 'another browser' },
    { 'sec-fetch-site': 'cross-site' },
    { 'sec-fetch-dest': 'document' },
    { 'sec-fetch-dest': 'image' },
    { referer: 'https://evil.example/' },
    { origin: 'https://evil.example' },
  ]) {
    assert.equal(
      (
        await worker.fetch(
          request(auth.path, { headers: { cookie: auth.cookie, ...headers } }),
          env,
        )
      ).status,
      403,
    );
  }
  assert.equal(calls.mock.callCount(), 0);
});

test('grants expire, while the current session can obtain a fresh grant', async (t) => {
  let now = Date.now();
  t.mock.method(Date, 'now', () => now);
  const env = environment();
  const auth = await authorize(env);
  const { calls } = mockUpstream(t);
  now += 6 * 60 * 60 * 1000 + 1;
  assert.equal(
    (
      await worker.fetch(
        request(auth.path, { headers: { cookie: auth.cookie } }),
        env,
      )
    ).status,
    403,
  );
  const grant = await worker.fetch(
    request('/api/video/grant', {
      headers: {
        cookie: auth.cookie,
        'x-vr-token': auth.csrf,
        'content-type': 'application/json',
      },
      body: JSON.stringify({ url: target }),
    }),
    env,
  );
  assert.equal(grant.status, 200);
  now += 2 * 60 * 60 * 1000;
  assert.equal(
    (
      await worker.fetch(
        request(auth.path, { headers: { cookie: auth.cookie } }),
        env,
      )
    ).status,
    403,
  );
  assert.equal(calls.mock.callCount(), 0);
});

test('missing signing key and rate limiter failures fail closed', async (t) => {
  const { calls } = mockUpstream(t);
  assert.equal(
    (
      await worker.fetch(
        request('/api/video/session'),
        environment({ VIDEO_PROXY_SECRET: '' }),
      )
    ).status,
    503,
  );
  for (const binding of ['VIDEO_PROXY_LIMITER', 'VIDEO_PROXY_TOTAL_LIMITER']) {
    const response = await worker.fetch(
      request('/api/video/session'),
      environment({ [binding]: { limit: async () => ({ success: false }) } }),
    );
    assert.equal(response.status, 429);
    assert.equal(response.headers.get('retry-after'), '60');
  }
  const broken = {
    limit: async () => {
      throw new Error('Unavailable');
    },
  };
  assert.equal(
    (
      await worker.fetch(
        request('/api/video/session'),
        environment({ VIDEO_PROXY_LIMITER: broken }),
      )
    ).status,
    503,
  );
  assert.equal(calls.mock.callCount(), 0);
});

test('uses the platform address for rate limits, ignoring forwarded client-selected addresses', async () => {
  const keys = [];
  const env = environment({
    VIDEO_PROXY_LIMITER: {
      limit: async ({ key }) => {
        keys.push(key);
        return { success: true };
      },
    },
  });
  await worker.fetch(
    request('/api/video/session', {
      headers: { 'x-forwarded-for': 'attacker', 'x-real-ip': 'attacker' },
    }),
    env,
  );
  assert.deepEqual(keys, ['ip:192.0.2.15']);
});

test('blocks private, mapped, multicast and reserved DNS addresses', async (t) => {
  for (const ip of [
    '127.0.0.1',
    '10.2.3.4',
    '172.16.0.1',
    '192.168.1.1',
    '169.254.169.254',
    '100.64.0.1',
    '0.0.0.0',
    '224.0.0.1',
    '240.1.1.1',
    '198.18.0.1',
    '192.0.2.1',
    '203.0.113.1',
    '::1',
    '::ffff:127.0.0.1',
    'fc00::1',
    'fe80::1',
    '2001:db8::1',
    '2002:7f00:1::1',
    '64:ff9b::7f00:1',
  ])
    assert.equal(publicAddress(ip), false, ip);
  for (const ip of [
    '93.184.216.34',
    '1.1.1.1',
    '2606:4700::1111',
    '2001:4860:4860::8888',
  ])
    assert.equal(publicAddress(ip), true, ip);
  const env = environment();
  const auth = await authorize(env);
  const upstream = mockUpstream(t, undefined, ['93.184.216.34', '127.0.0.1']);
  assert.equal(
    (
      await worker.fetch(
        request(auth.path, { headers: { cookie: auth.cookie } }),
        env,
      )
    ).status,
    403,
  );
  assert.equal(upstream.media.length, 0);
});

test('rechecks DNS and every redirect; private redirects and loops cannot bypass validation', async (t) => {
  const env = environment();
  const auth = await authorize(env);
  const upstream = mockUpstream(
    t,
    async () =>
      new Response(null, {
        status: 302,
        headers: { location: 'http://127.0.0.1/private' },
      }),
  );
  assert.equal(
    (
      await worker.fetch(
        request(auth.path, { headers: { cookie: auth.cookie } }),
        env,
      )
    ).status,
    403,
  );
  assert.equal(upstream.media.length, 1);
  upstream.calls.mock.mockImplementation(async (url) =>
    String(url).startsWith('https://cloudflare-dns.com/')
      ? Response.json({
          Status: 0,
          Answer: [{ type: 1, data: '93.184.216.34' }],
        })
      : new Response(null, { status: 302, headers: { location: target } }),
  );
  const before = upstream.calls.mock.callCount();
  assert.equal(
    (
      await worker.fetch(
        request(auth.path, { headers: { cookie: auth.cookie } }),
        env,
      )
    ).status,
    502,
  );
  assert.equal(upstream.calls.mock.callCount() - before, 12);
});

test('streams only media headers and bounded ranges, without forwarding cookies or credentials', async (t) => {
  const env = environment();
  const auth = await authorize(env);
  const { media } = mockUpstream(t, async () =>
    videoResponse('data', {
      'set-cookie': 'upstream=secret',
      'access-control-allow-origin': '*',
      etag: '"sample"',
    }),
  );
  const response = await worker.fetch(
    request(auth.path, {
      headers: {
        cookie: auth.cookie,
        authorization: 'Bearer secret',
        range: 'bytes=0-',
        'if-range': '"sample"',
      },
    }),
    env,
  );
  assert.equal(response.status, 206);
  assert.equal(await response.text(), 'data');
  const [url, options] = media[0];
  assert.equal(url, target);
  assert.equal(options.redirect, 'manual');
  assert.equal(options.headers.get('range'), `bytes=0-${limit - 1}`);
  assert.equal(options.headers.get('if-range'), '"sample"');
  for (const name of ['cookie', 'authorization', 'origin', 'referer'])
    assert.equal(options.headers.has(name), false);
  assert.equal(response.headers.get('content-range'), 'bytes 0-3/100');
  assert.equal(response.headers.get('set-cookie'), null);
  assert.equal(response.headers.get('access-control-allow-origin'), null);
  assert.equal(
    response.headers.get('cross-origin-resource-policy'),
    'same-origin',
  );
  assert.match(response.headers.get('content-security-policy'), /sandbox/);
  assert.equal(response.headers.get('cache-control'), 'private, no-store');
});

test('clamps large open, explicit and suffix ranges and refuses multipart or invalid ranges', async (t) => {
  const env = environment();
  const auth = await authorize(env);
  const upstream = mockUpstream(t, async (_url, options) =>
    options.headers.get('range').startsWith('bytes=-')
      ? videoResponse('data', { 'content-range': 'bytes 96-99/100' })
      : videoResponse('data', { 'content-range': 'bytes 10-13/100' }),
  );
  for (const range of ['bytes=10-', 'bytes=10-999999999', 'bytes=-4'])
    assert.equal(
      (
        await worker.fetch(
          request(auth.path, { headers: { cookie: auth.cookie, range } }),
          env,
        )
      ).status,
      206,
    );
  assert.deepEqual(
    upstream.media.map((call) => call[1].headers.get('range')),
    [`bytes=10-${limit + 9}`, `bytes=10-${limit + 9}`, 'bytes=-4'],
  );
  for (const range of [
    'bytes=0-3,10-20',
    'bytes=10-5',
    'bytes=-0',
    'bytes=-',
    'bytes=9007199254740991-',
  ])
    assert.equal(
      (
        await worker.fetch(
          request(auth.path, { headers: { cookie: auth.cookie, range } }),
          env,
        )
      ).status,
      416,
    );
});

test('rejects HTML, compressed, unbounded and inconsistent range responses', async (t) => {
  const env = environment();
  const auth = await authorize(env);
  let next;
  mockUpstream(t, async () => next);
  for (const response of [
    videoResponse('<html>', { 'content-type': 'text/html' }),
    videoResponse('data', {
      'content-length': String(limit + 1),
      'content-range': `bytes 0-${limit}/${limit + 2}`,
    }),
    videoResponse('data', { 'content-range': 'bytes 10-13/100' }),
    videoResponse('data', { 'content-range': 'bytes 0-2/100' }),
    videoResponse('data', { 'content-encoding': 'gzip' }),
    videoResponse('data', {}, 200),
    videoResponse('data', { 'content-length': '0' }),
    videoResponse('data', {}, 404),
  ]) {
    next = response;
    assert.equal(
      (
        await worker.fetch(
          request(auth.path, { headers: { cookie: auth.cookie } }),
          env,
        )
      ).status,
      502,
    );
  }
});

test('caps the body even if the upstream lies about its length', async (t) => {
  const env = environment();
  const auth = await authorize(env);
  let cancelled = false;
  mockUpstream(t, async () =>
    videoResponse(
      new ReadableStream({
        start(controller) {
          controller.enqueue(new Uint8Array(limit + 1));
        },
        cancel() {
          cancelled = true;
        },
      }),
    ),
  );
  const response = await worker.fetch(
    request(auth.path, { headers: { cookie: auth.cookie } }),
    env,
  );
  assert.equal(response.status, 206);
  await assert.rejects(response.arrayBuffer(), /byte limit/);
  await new Promise((resolve) => setTimeout(resolve, 0));
  assert.equal(cancelled, true);
});

test('HEAD returns metadata without a body; unsatisfiable ranges retain 416', async (t) => {
  const env = environment();
  const auth = await authorize(env);
  let invalid = false;
  const upstream = mockUpstream(t, async () =>
    invalid
      ? new Response(null, {
          status: 416,
          headers: { 'content-range': 'bytes */100' },
        })
      : new Response(null, {
          headers: { 'content-type': 'video/mp4', 'content-length': '100' },
        }),
  );
  const response = await worker.fetch(
    request(auth.path, { method: 'HEAD', headers: { cookie: auth.cookie } }),
    env,
  );
  assert.equal(response.status, 200);
  assert.equal(response.body, null);
  assert.equal(upstream.media[0][1].headers.has('range'), false);
  invalid = true;
  const rejected = await worker.fetch(
    request(auth.path, {
      headers: { cookie: auth.cookie, range: 'bytes=1000-' },
    }),
    env,
  );
  assert.equal(rejected.status, 416);
  assert.equal(rejected.headers.get('content-range'), 'bytes */100');
});

test('grant inputs reject private and self-referential URLs and oversized bodies', async (t) => {
  const env = environment();
  const auth = await authorize(env);
  const { calls } = mockUpstream(t);
  for (const url of [
    'https://localhost/video',
    'https://vrplayer.io/api/video',
    'https://127.0.0.1/video',
    'x'.repeat(9000),
  ]) {
    const response = await worker.fetch(
      request('/api/video/grant', {
        headers: {
          cookie: auth.cookie,
          'x-vr-token': auth.csrf,
          'content-type': 'application/json',
        },
        body: JSON.stringify({ url }),
      }),
      env,
    );
    assert.equal(response.status, 400);
  }
  assert.equal(calls.mock.callCount(), 0);
});

test('client obtains a session and grant with same-origin credentials', async (t) => {
  const calls = [];
  t.mock.method(globalThis, 'fetch', async (url, options) => {
    calls.push([url, options]);
    return Response.json(
      calls.length === 1 ? { csrf: 'csrf' } : { token: 'playback' },
    );
  });
  const signal = new AbortController().signal;
  assert.equal(
    await getMediaProxyUrl(target, signal),
    '/api/video?token=playback',
  );
  assert.equal(calls[0][0], '/api/video/session');
  assert.equal(calls[1][0], '/api/video/grant');
  assert.equal(calls[1][1].credentials, 'same-origin');
  assert.equal(calls[1][1].headers['X-VR-Token'], 'csrf');
  assert.equal(JSON.parse(calls[1][1].body).url, target);
  assert.equal(calls[1][1].signal, signal);
});

test('non-API requests use assets and unknown APIs return 404', async () => {
  assert.equal(
    await (
      await worker.fetch(new Request('https://vrplayer.io/'), environment())
    ).text(),
    'app',
  );
  assert.equal(
    (await worker.fetch(request('/api/unknown'), environment())).status,
    404,
  );
});
