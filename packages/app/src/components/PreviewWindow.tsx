import { useCallback, useEffect, useRef, useState } from 'react';
import type { PointerEvent, RefObject } from 'react';

type Position = { left: number; top: number };

export function PreviewWindow({
  canvasRef,
  hidden,
  onClose,
}: {
  canvasRef: RefObject<HTMLCanvasElement | null>;
  hidden: boolean;
  onClose: () => void;
}) {
  const panelRef = useRef<HTMLElement>(null);
  const drag = useRef<{ id: number; x: number; y: number } | null>(null);
  const [position, setPosition] = useState<Position | null>(null);
  const [dragging, setDragging] = useState(false);

  const keepInView = useCallback((next: Position): Position => {
    const panel = panelRef.current;
    if (!panel || panel.hidden) return next;
    const { clientWidth, clientHeight } = document.documentElement;
    return {
      left: Math.max(
        8,
        Math.min(next.left, clientWidth - panel.offsetWidth - 8),
      ),
      top: Math.max(
        8,
        Math.min(next.top, clientHeight - panel.offsetHeight - 8),
      ),
    };
  }, []);

  useEffect(() => {
    const resize = () => {
      setPosition((current) => (current ? keepInView(current) : null));
    };
    resize();
    window.addEventListener('resize', resize);
    return () => window.removeEventListener('resize', resize);
  }, [hidden, keepInView]);

  const stopDragging = (event: PointerEvent<HTMLElement>) => {
    if (drag.current?.id !== event.pointerId) return;
    drag.current = null;
    setDragging(false);
  };

  return (
    <section
      ref={panelRef}
      className="preview-panel"
      aria-label="VR preview"
      title="Drag to move"
      tabIndex={0}
      hidden={hidden}
      data-dragging={dragging}
      style={
        position ? { ...position, right: 'auto', bottom: 'auto' } : undefined
      }
      onPointerDown={(event) => {
        if (
          event.button !== 0 ||
          !event.isPrimary ||
          (event.target instanceof Element && event.target.closest('button'))
        )
          return;
        const rect = event.currentTarget.getBoundingClientRect();
        drag.current = {
          id: event.pointerId,
          x: event.clientX - rect.left,
          y: event.clientY - rect.top,
        };
        event.currentTarget.setPointerCapture(event.pointerId);
        setDragging(true);
        event.preventDefault();
      }}
      onPointerMove={(event) => {
        if (drag.current?.id !== event.pointerId) return;
        setPosition(
          keepInView({
            left: event.clientX - drag.current.x,
            top: event.clientY - drag.current.y,
          }),
        );
      }}
      onPointerUp={stopDragging}
      onPointerCancel={stopDragging}
      onLostPointerCapture={stopDragging}
      onKeyDown={(event) => {
        if (event.target !== event.currentTarget) return;
        const directions: Record<string, [number, number]> = {
          ArrowLeft: [-1, 0],
          ArrowRight: [1, 0],
          ArrowUp: [0, -1],
          ArrowDown: [0, 1],
        };
        const direction = directions[event.key];
        if (!direction) return;
        event.preventDefault();
        const rect = event.currentTarget.getBoundingClientRect();
        const step = event.shiftKey ? 40 : 10;
        setPosition(
          keepInView({
            left: rect.left + direction[0] * step,
            top: rect.top + direction[1] * step,
          }),
        );
      }}
    >
      <canvas ref={canvasRef} width={640} height={360} />
      <button
        type="button"
        className="preview-close"
        aria-label="Close preview"
        title="Close preview"
        onClick={onClose}
      >
        ×
      </button>
    </section>
  );
}
