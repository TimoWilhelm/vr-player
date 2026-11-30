# VR Player

Play any 180° or 360° videos on your VR HMD using the WebXR APIs. Most common VR headsets should be supported.

Supports mono or stereo video playback with top-bottom or left-right layouts.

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
timing, cleanup and controller-ray hit testing. WebXR requires HTTPS (or localhost) and a compatible browser/headset.

For headset validation, try both DOM overlay and WebGL fallback sessions:

- Play, pause, skip, seek by dragging, mute and adjust volume.
- Wait for the fade, then reveal controls and confirm that the wake-up press does not change playback. Turn away and
  select to recenter the WebGL panel.
- Keep pointing at a control or dragging a slider beyond three seconds.
- Exit and re-enter VR, including with desktop Preview enabled. Confirm the video and controls render in both eyes with
  mono and stereo video layouts.

---

Icons by [unDraw](https://undraw.co/)
