import {
  autoDetectAtom,
  autoPlayAtom,
  debugAtom,
  detectingAtom,
  flipLayoutAtom,
  formatAtom,
  layoutAtom,
} from 'atoms/controls';
import { useAtom, useAtomValue } from 'jotai';

export function UI({ disabled }: { disabled: boolean }) {
  const [autoPlay, setAutoPlay] = useAtom(autoPlayAtom);
  const [autoDetect, setAutoDetect] = useAtom(autoDetectAtom);
  const detecting = useAtomValue(detectingAtom);
  const [layout, setLayout] = useAtom(layoutAtom);
  const [flipLayout, setFlipLayout] = useAtom(flipLayoutAtom);
  const [format, setFormat] = useAtom(formatAtom);
  const [debug, setDebug] = useAtom(debugAtom);

  return (
    <section className="settings-bar" aria-label="Video settings">
      <fieldset disabled={disabled}>
        <button
          type="button"
          aria-pressed={autoPlay}
          onClick={() => setAutoPlay(!autoPlay)}
        >
          Autoplay
        </button>
        <div className="auto-detect-control" data-detecting={detecting}>
          <button
            type="button"
            aria-pressed={autoDetect}
            onClick={() => setAutoDetect(!autoDetect)}
          >
            Auto-detect
          </button>
          <span className="sr-only" role="status">
            {detecting ? 'Detecting video settings…' : ''}
          </span>
        </div>
        <div className="control-group" role="group" aria-label="Stereo">
          <button
            type="button"
            aria-pressed={layout === 'mono'}
            onClick={() => setLayout('mono')}
          >
            Mono
          </button>
          <button
            type="button"
            aria-pressed={layout === 'stereoLeftRight'}
            onClick={() => setLayout('stereoLeftRight')}
          >
            Side by side
          </button>
          <button
            type="button"
            aria-pressed={layout === 'stereoTopBottom'}
            onClick={() => setLayout('stereoTopBottom')}
          >
            Top / bottom
          </button>
          <div
            className="swap-eyes-control"
            data-visible={layout !== 'mono'}
            aria-hidden={layout === 'mono'}
            inert={layout === 'mono'}
          >
            <div>
              <button
                type="button"
                aria-pressed={flipLayout && layout !== 'mono'}
                disabled={layout === 'mono'}
                onClick={() => setFlipLayout(!flipLayout)}
              >
                Swap eyes
              </button>
            </div>
          </div>
        </div>
        <div className="control-group" role="group" aria-label="Projection">
          <button
            type="button"
            aria-pressed={format === 'screen'}
            onClick={() => setFormat('screen')}
          >
            Flat
          </button>
          <button
            type="button"
            aria-pressed={format === '180'}
            onClick={() => setFormat('180')}
          >
            180°
          </button>
          <button
            type="button"
            aria-pressed={format === '360'}
            onClick={() => setFormat('360')}
          >
            360°
          </button>
        </div>
        <button
          type="button"
          aria-pressed={debug}
          onClick={() => setDebug(!debug)}
        >
          VR preview
        </button>
      </fieldset>
    </section>
  );
}
