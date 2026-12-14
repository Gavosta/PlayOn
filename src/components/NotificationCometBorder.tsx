import { useId } from 'react';

interface NotificationCometBorderProps {
  active: boolean;
  radius?: number;
}

export function NotificationCometBorder({
  active,
  radius = 25,
}: NotificationCometBorderProps) {
  const rawId = useId().replace(/:/g, '');
  const strokeGradId = `playon-comet-stroke-${rawId}`;
  const isTvPerf =
    typeof document !== 'undefined' &&
    document.documentElement.classList.contains('playon-tv-perf');

  if (!active || isTvPerf) return null;

  return (
    <svg
      className="pointer-events-none absolute inset-px h-[calc(100%-2px)] w-[calc(100%-2px)] overflow-visible"
      aria-hidden="true"
    >
      <defs>
        <linearGradient id={strokeGradId} x1="0%" y1="0%" x2="100%" y2="100%">
          <stop offset="0%" stopColor="#ffe6c4" stopOpacity="0.85" />
          <stop offset="35%" stopColor="#ff8a2a" stopOpacity="0.6" />
          <stop offset="70%" stopColor="#ff6a00" stopOpacity="0.3" />
          <stop offset="100%" stopColor="#ff8a2a" stopOpacity="0.7" />
        </linearGradient>
      </defs>
      <rect
        width="100%"
        height="100%"
        rx={radius}
        fill="none"
        stroke={`url(#${strokeGradId})`}
        strokeWidth="1.5"
      />
    </svg>
  );
}
