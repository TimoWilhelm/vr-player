import { toast } from 'react-hot-toast';
import { useXRSession } from 'hooks/useXRSession';
import type { RefObject } from 'react';

export function EnterVr({
  ready,
  overlayRoot,
}: {
  ready: boolean;
  overlayRoot: RefObject<HTMLDivElement | null>;
}) {
  const [supported, session, requestSession] = useXRSession();
  return (
    <button
      type="button"
      className="enter-vr"
      disabled={!supported || (!ready && !session)}
      title={
        !supported
          ? 'WebXR is not available in this browser'
          : !ready && !session
            ? 'Open a video first'
            : undefined
      }
      onClick={() => {
        const action = session
          ? session.end()
          : requestSession(overlayRoot.current);
        void action.catch(() =>
          toast.error(
            session
              ? 'Unable to exit VR. Please try again.'
              : 'Unable to enter VR. Check your headset and try again.',
          ),
        );
      }}
    >
      {session ? 'Exit VR' : 'Enter VR'}
    </button>
  );
}
