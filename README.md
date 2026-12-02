# VR Player

Play any 180° or 360° videos on your VR HMD using the WebXR APIs. Most common VR headsets should be supported.

Supports mono or stereo video playback with top-bottom or left-right layouts.

### Opening videos

Drop a video file or link anywhere, use **Open file**, or paste a direct video URL into the link field. Pasting opens
the link immediately; when typing, press Enter. New sources are checked before replacing the current video. If loading
fails, an error toast appears and the current video keeps playing.

Direct playback is tried first. If the host blocks cross-origin playback, the app automatically retries through its
Worker proxy. The browser must still support the video's codec and resolution. Local files stay on your device.

### Video proxy

The proxy accepts public HTTP/HTTPS media URLs without a host allowlist. It requires a same-origin player session and
an encrypted, expiring playback grant for the specific URL. Grants are bound to an HttpOnly, Secure, SameSite=Strict
cookie, the client address, browser, and app origin. Grant requests also require a matching CSRF token. Copied proxy
links cannot be used in another session, and the endpoint does not accept raw target URLs.

Private/reserved destinations, nonstandard ports, credentials, and requests back to the player are rejected. Public
DNS records are checked before each upstream request, including redirects. Only video responses with valid byte ranges
are streamed, with an 8 MiB cap per response and a 30-second upstream timeout. Cookies and authorization headers are
never forwarded. Streaming keeps memory bounded and allows seeking.

Native rate limits cover session creation, grants, and playback: 60 requests per minute per client address, plus 240
per minute across clients in each Cloudflare location. These limits are approximate and location-scoped, not a strict
worldwide bandwidth quota. A public app cannot authenticate a browser's intent: a determined script can imitate the
entire session flow. The session checks prevent hotlinking and cross-site browser use; rate limits constrain automation.

Set a unique `VIDEO_PROXY_SECRET` of at least 32 characters on the existing `vr-player` Worker before deployment.
From `packages/app`, `openssl rand -hex 32 | npx wrangler secret put VIDEO_PROXY_SECRET` generates and stores one without
printing it. For local development, put a separate random value in the ignored `.dev.vars` file as
`VIDEO_PROXY_SECRET=...`. The proxy fails closed when its secret or rate limit bindings are unavailable.

### Playback controls in VR

Load a video, then select **Enter VR**. The floating controls offer play/pause, skip backward/forward 10 seconds, a seek
bar, mute, volume, and **Exit VR**. They fade out after three seconds of inactivity during playback and stay visible
while paused or interacting with them.

On headsets, point at the panel with a controller and use its primary trigger (or a supported hand/gaze select action).
Hold the trigger on a slider to seek or adjust volume. Select empty space to bring the panel in front of you again; the
first press when hidden only reveals it. A cursor shows where your ray hits the panel.

When the browser supports WebXR DOM overlays, the session uses an accessible HTML control panel instead. Pointer
movement, a tap, or a select action reveals it. Sessions without that optional feature render the same controls in both
eyes using WebGL. Unknown/live durations disable seeking; volume support depends on the browser/device's media
implementation.

### Development and verification

Use Node.js 22 or later. Run `npm ci`, `npm run build`, and `npm start`. `npm test` checks playback state, visibility
timing, cleanup, controller-ray hit testing, URL drops, source-loading failures, proxy grants, and abuse controls.
`npm run build` also generates Worker types and typechecks the server. WebXR requires HTTPS (or localhost) and a
compatible browser/headset.

For headset validation, try both DOM overlay and WebGL fallback sessions:

- Play, pause, skip, seek by dragging, mute and adjust volume.
- Wait for the fade, then reveal controls and confirm that the wake-up press does not change playback. Turn away and
  select to recenter the WebGL panel.
- Keep pointing at a control or dragging a slider beyond three seconds.
- Exit and re-enter VR, including with desktop Preview enabled. Confirm the video and controls render in both eyes with
  mono and stereo video layouts.

---

Icons by [unDraw](https://undraw.co/)
