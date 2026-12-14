import { useEffect, useId, useRef } from 'react';

interface NotificationCometBorderProps {
  active: boolean;
  radius?: number;
}

const SVG_NS = 'http://www.w3.org/2000/svg';
const COMET_DURATION_MS = 9000;
const TAIL_LAYERS: Array<[number, number]> = [
  [12, 0.12],
  [7.5, 0.16],
  [4.0, 0.22],
  [1.6, 0.32],
];

export function NotificationCometBorder({
  active,
  radius = 25,
}: NotificationCometBorderProps) {
  const rawId = useId().replace(/:/g, '');
  const softFilterId = `playon-comet-soft-${rawId}`;
  const haloFilterId = `playon-comet-halo-${rawId}`;
  const haloGroupRef = useRef<SVGGElement | null>(null);
  const coreGroupRef = useRef<SVGGElement | null>(null);
  const isTvPerf =
    typeof document !== 'undefined' &&
    document.documentElement.classList.contains('playon-tv-perf');
  const reducedMotion =
    typeof window !== 'undefined' &&
    Boolean(window.matchMedia?.('(prefers-reduced-motion: reduce)').matches);

  useEffect(() => {
    const haloGroup = haloGroupRef.current;
    const coreGroup = coreGroupRef.current;
    if (!haloGroup || !coreGroup) return;

    haloGroup.replaceChildren();
    coreGroup.replaceChildren();
    if (!active || isTvPerf || reducedMotion) return;

    const anims: Animation[] = [];

    const addRect = (
      parent: SVGGElement,
      len: number,
      width: number,
      color: string,
      opacity: number,
      delay: number
    ) => {
      const rect = document.createElementNS(SVG_NS, 'rect');
      rect.setAttribute('width', '100%');
      rect.setAttribute('height', '100%');
      rect.setAttribute('rx', String(radius));
      rect.setAttribute('pathLength', '100');
      rect.setAttribute('fill', 'none');
      rect.setAttribute('stroke-linecap', 'round');
      rect.setAttribute('stroke-dasharray', `${len} ${100 - len}`);
      rect.setAttribute('stroke-width', String(width));
      rect.setAttribute('stroke', color);
      rect.setAttribute('stroke-opacity', String(opacity));
      parent.appendChild(rect);

      if (typeof rect.animate === 'function') {
        const anim = rect.animate(
          [{ strokeDashoffset: len }, { strokeDashoffset: len - 100 }],
          {
            duration: COMET_DURATION_MS,
            iterations: Infinity,
            delay,
            easing: 'linear',
          }
        );
        anims.push(anim);
      }
    };

    for (const delay of [0, -COMET_DURATION_MS / 2]) {
      for (const [len, op] of TAIL_LAYERS) {
        addRect(haloGroup, len, 7, '#ff6a00', op * 0.6, delay);
        addRect(coreGroup, len, 2, '#ff8a2a', op, delay);
      }
      addRect(coreGroup, 0.4, 3, '#ffe6c4', 0.9, delay);
    }

    return () => {
      for (const anim of anims) {
        anim.cancel();
      }
      haloGroup.replaceChildren();
      coreGroup.replaceChildren();
    };
  }, [active, radius, isTvPerf, reducedMotion]);

  if (!active || isTvPerf || reducedMotion) return null;

  return (
    <svg
      className="pointer-events-none absolute inset-px h-[calc(100%-2px)] w-[calc(100%-2px)] overflow-visible"
      aria-hidden="true"
    >
      <defs>
        <filter id={softFilterId} x="-5%" y="-40%" width="110%" height="180%">
          <feGaussianBlur stdDeviation="0.7" />
        </filter>
        <filter id={haloFilterId} x="-8%" y="-80%" width="116%" height="260%">
          <feGaussianBlur stdDeviation="6" />
        </filter>
      </defs>
      <g ref={haloGroupRef} filter={`url(#${haloFilterId})`} />
      <g ref={coreGroupRef} filter={`url(#${softFilterId})`} />
    </svg>
  );
}
