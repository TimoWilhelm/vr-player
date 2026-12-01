import { useRef, useState } from 'react';
import type { FormEvent } from 'react';

export function OpenFile({
  disabled,
  onOpen,
}: {
  disabled: boolean;
  onOpen: (input: File | string) => Promise<void>;
}) {
  const inputRef = useRef<HTMLInputElement>(null);
  return (
    <>
      <button
        type="button"
        disabled={disabled}
        onClick={() => inputRef.current?.click()}
      >
        Open file
      </button>
      <input
        ref={inputRef}
        type="file"
        accept="video/*,.mkv,.m4v,.mov"
        className="sr-only"
        tabIndex={-1}
        aria-label="Choose a video file"
        disabled={disabled}
        onChange={(event) => {
          const file = event.currentTarget.files?.[0];
          if (file) void onOpen(file);
          event.currentTarget.value = '';
        }}
      />
    </>
  );
}

export function VideoUrl({
  loading,
  disabled,
  onOpen,
}: {
  loading: boolean;
  disabled: boolean;
  onOpen: (input: File | string) => Promise<void>;
}) {
  const [url, setUrl] = useState('');
  const submit = (event: FormEvent) => {
    event.preventDefault();
    if (url.trim()) void onOpen(url);
  };

  return (
    <form className="url-form" onSubmit={submit}>
      <label htmlFor="video-url">Enter Video URL</label>
      <input
        id="video-url"
        type="text"
        inputMode="url"
        placeholder="https://example.com/video.mp4"
        title="Paste a URL, or type one and press Enter"
        autoComplete="off"
        spellCheck={false}
        disabled={disabled}
        value={url}
        onChange={(event) => setUrl(event.target.value)}
        onPaste={(event) => {
          const pasted = event.clipboardData.getData('text/plain').trim();
          if (pasted) {
            event.preventDefault();
            setUrl(pasted);
            void onOpen(pasted);
          }
        }}
      />
      {loading && (
        <span className="source-loading" role="status">
          Loading…
        </span>
      )}
    </form>
  );
}
