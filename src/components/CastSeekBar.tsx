import { useRef, useState, type KeyboardEvent, type PointerEvent } from 'react';
import { formatPlayerTime } from '../utils/format';

interface CastSeekBarProps {
  positionSec: number;
  durationSec: number;
  ariaLabel: string;
  onSeek: (positionSec: number) => void;
}

export function CastSeekBar({
  positionSec,
  durationSec,
  ariaLabel,
  onSeek,
}: CastSeekBarProps) {
  const trackRef = useRef<HTMLDivElement | null>(null);
  const draggingRef = useRef(false);
  const [dragSec, setDragSec] = useState<number | null>(null);

  const safeDuration = Math.max(0, Number.isFinite(durationSec) ? durationSec : 0);
  if (safeDuration <= 0) return null;

  const displaySec = Math.max(
    0,
    Math.min(safeDuration, dragSec !== null ? dragSec : Number.isFinite(positionSec) ? positionSec : 0)
  );
  const progressPct = Math.max(0, Math.min(100, (displaySec / safeDuration) * 100));

  const computeTimeFromClientX = (clientX: number): number => {
    const el = trackRef.current;
    if (!el) return displaySec;
    const rect = el.getBoundingClientRect();
    if (rect.width <= 0) return displaySec;
    const ratio = Math.max(0, Math.min(1, (clientX - rect.left) / rect.width));
    return Math.round(ratio * safeDuration);
  };

  const handlePointerDown = (e: PointerEvent<HTMLDivElement>) => {
    if (e.button !== 0 && e.pointerType === 'mouse') return;
    e.preventDefault();
    draggingRef.current = true;
    try {
      e.currentTarget.setPointerCapture(e.pointerId);
    } catch {
      // Ignore if pointer capture is unavailable in older WebViews
    }
    setDragSec(computeTimeFromClientX(e.clientX));
  };

  const handlePointerMove = (e: PointerEvent<HTMLDivElement>) => {
    if (!draggingRef.current) return;
    setDragSec(computeTimeFromClientX(e.clientX));
  };

  const commitSeek = (e: PointerEvent<HTMLDivElement>) => {
    if (!draggingRef.current) return;
    draggingRef.current = false;
    try {
      if (e.currentTarget.hasPointerCapture(e.pointerId)) {
        e.currentTarget.releasePointerCapture(e.pointerId);
      }
    } catch {
      // Ignore release errors
    }
    const nextSec = computeTimeFromClientX(e.clientX);
    setDragSec(null);
    onSeek(nextSec);
  };

  const handlePointerCancel = () => {
    draggingRef.current = false;
    setDragSec(null);
  };

  const handleKeyDown = (e: KeyboardEvent<HTMLDivElement>) => {
    let nextSec: number | null = null;
    if (e.key === 'ArrowRight') nextSec = Math.min(safeDuration, Math.round(displaySec + 10));
    else if (e.key === 'ArrowLeft') nextSec = Math.max(0, Math.round(displaySec - 10));
    else if (e.key === 'Home') nextSec = 0;
    else if (e.key === 'End') nextSec = Math.floor(safeDuration);
    if (nextSec !== null) {
      e.preventDefault();
      onSeek(nextSec);
    }
  };

  return (
    <div className="space-y-1 select-none">
      <div
        ref={trackRef}
        role="slider"
        tabIndex={0}
        aria-label={ariaLabel}
        aria-valuemin={0}
        aria-valuemax={Math.floor(safeDuration)}
        aria-valuenow={Math.floor(displaySec)}
        aria-valuetext={formatPlayerTime(displaySec)}
        onPointerDown={handlePointerDown}
        onPointerMove={handlePointerMove}
        onPointerUp={commitSeek}
        onPointerCancel={handlePointerCancel}
        onKeyDown={handleKeyDown}
        className="relative h-8 flex items-center cursor-pointer touch-none focus:outline-none focus-visible:ring-2 focus-visible:ring-[#FB923C] rounded-full"
      >
        <div className="relative w-full h-2 rounded-full bg-white/15 overflow-visible">
          <div
            className="absolute inset-y-0 left-0 rounded-full bg-gradient-to-r from-[#FACC15] via-[#FB923C] to-[#F472B6]"
            style={{ width: `${progressPct}%` }}
          />
          <div
            className={`absolute top-1/2 -translate-y-1/2 -translate-x-1/2 rounded-full bg-[#F4F5F7] shadow-md ring-2 ring-[#FB923C] transition-transform ${
              dragSec !== null ? 'w-4 h-4 scale-110' : 'w-3.5 h-3.5'
            }`}
            style={{ left: `${progressPct}%` }}
          />
          {dragSec !== null && (
            <span
              className="pointer-events-none absolute -top-7 -translate-x-1/2 px-2 py-0.5 rounded-md bg-[#171C28] border border-white/15 text-[11px] font-mono tabular-nums text-[#F4F5F7] shadow-lg whitespace-nowrap"
              style={{ left: `${progressPct}%` }}
            >
              {formatPlayerTime(dragSec)}
            </span>
          )}
        </div>
      </div>
      <div className="flex items-center justify-between text-[11px] font-mono tabular-nums text-[#9AA3B2]">
        <span>{formatPlayerTime(displaySec)}</span>
        <span>{formatPlayerTime(safeDuration)}</span>
      </div>
    </div>
  );
}
