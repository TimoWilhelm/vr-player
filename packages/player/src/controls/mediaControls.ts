export const CONTROLS_IDLE_MS = 3000;
export const CONTROLS_FADE_MS = 250;

export type MediaControlsState = {
  visible: boolean;
  paused: boolean;
  currentTime: number;
  duration: number;
  volume: number;
  muted: boolean;
  error: string;
};

export function formatMediaTime(seconds: number): string {
  if (!Number.isFinite(seconds) || seconds < 0) return '--:--';
  const total = Math.floor(seconds);
  const hours = Math.floor(total / 3600);
  const minutes = Math.floor((total % 3600) / 60);
  const rest = String(total % 60).padStart(2, '0');
  return hours
    ? `${hours}:${String(minutes).padStart(2, '0')}:${rest}`
    : `${minutes}:${rest}`;
}

/** Shared by the DOM overlay and the in-scene WebXR panel. */
export class MediaControls {
  private listeners = new Set<() => void>();
  private interactions = new Set<string>();
  private timer: ReturnType<typeof setTimeout> | undefined;
  private disposed = false;
  private state: MediaControlsState;

  constructor(
    private readonly video: HTMLVideoElement,
    private readonly session: XRSession,
  ) {
    this.state = {
      visible: true,
      paused: video.paused,
      currentTime: video.currentTime,
      duration: video.duration,
      volume: video.volume,
      muted: video.muted,
      error: video.error ? 'Unable to play this video.' : '',
    };
    this.sync();
    ['timeupdate', 'durationchange', 'loadedmetadata', 'volumechange'].forEach(
      (event) => video.addEventListener(event, this.sync),
    );
    ['play', 'pause', 'ended', 'error', 'emptied'].forEach((event) =>
      video.addEventListener(event, this.onPlaybackChange),
    );
    session.addEventListener('end', this.dispose);
    this.reveal();
  }

  getSnapshot = (): MediaControlsState => this.state;

  subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  };

  private publish(patch: Partial<MediaControlsState>) {
    if (this.disposed) return;
    this.state = { ...this.state, ...patch };
    this.listeners.forEach((listener) => listener());
  }

  private sync = () => {
    this.publish({
      paused: this.video.paused || this.video.ended,
      currentTime: this.video.currentTime,
      duration: this.video.duration,
      volume: this.video.volume,
      muted: this.video.muted,
    });
  };

  private onPlaybackChange = () => {
    this.publish({
      error: this.video.error ? 'Unable to play this video.' : '',
    });
    this.sync();
    this.reveal();
  };

  reveal = () => {
    if (this.disposed) return;
    clearTimeout(this.timer);
    this.publish({ visible: true });
    if (!this.state.paused && !this.state.error && !this.interactions.size) {
      this.timer = setTimeout(() => {
        this.publish({ visible: false });
      }, CONTROLS_IDLE_MS);
    }
  };

  setInteracting(key: string, active: boolean) {
    if (this.interactions.has(key) === active) return;
    if (active) this.interactions.add(key);
    else this.interactions.delete(key);
    this.reveal();
  }

  togglePlayback = async () => {
    this.publish({ error: '' });
    try {
      if (this.video.paused || this.video.ended) await this.video.play();
      else this.video.pause();
    } catch {
      this.publish({ error: 'Playback failed. Select Play to try again.' });
    }
    this.sync();
    this.reveal();
  };

  seek = (time: number) => {
    const duration = this.video.duration;
    if (!Number.isFinite(duration) || duration <= 0 || !Number.isFinite(time))
      return;
    this.video.currentTime = Math.max(0, Math.min(duration, time));
    this.sync();
    this.reveal();
  };

  skip = (seconds: number) => this.seek(this.video.currentTime + seconds);

  setVolume = (volume: number) => {
    if (!Number.isFinite(volume)) return;
    this.video.volume = Math.max(0, Math.min(1, volume));
    this.video.muted = false;
    this.sync();
    this.reveal();
  };

  toggleMute = () => {
    this.video.muted = !this.video.muted;
    this.sync();
    this.reveal();
  };

  exit = async () => {
    try {
      await this.session.end();
    } catch {
      this.publish({ error: 'Unable to exit VR. Please try again.' });
      this.reveal();
    }
  };

  dispose = () => {
    this.disposed = true;
    clearTimeout(this.timer);
    ['timeupdate', 'durationchange', 'loadedmetadata', 'volumechange'].forEach(
      (event) => this.video.removeEventListener(event, this.sync),
    );
    ['play', 'pause', 'ended', 'error', 'emptied'].forEach((event) =>
      this.video.removeEventListener(event, this.onPlaybackChange),
    );
    this.session.removeEventListener('end', this.dispose);
    this.listeners.clear();
    this.interactions.clear();
  };
}
