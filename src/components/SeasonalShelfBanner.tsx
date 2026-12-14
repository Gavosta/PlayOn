import { useState } from 'react';
import { ChevronRight, Sparkles } from 'lucide-react';

interface SeasonalShelfBannerProps {
  kind: 'holiday' | 'remembrance' | 'valentine' | 'halloween';
  title: string;
  actionLabel?: string;
  onAction?: () => void;
  variant?: 'web' | 'tv';
}

export function SeasonalShelfBanner({
  kind,
  title,
  actionLabel = 'Tout voir',
  onAction,
  variant = 'web',
}: SeasonalShelfBannerProps) {
  const [remembranceImgFailed, setRemembranceImgFailed] = useState(false);
  const [valentineImgFailed, setValentineImgFailed] = useState(false);
  const [halloweenImgFailed, setHalloweenImgFailed] = useState(false);

  if (kind === 'remembrance') {
    return (
      <div className="relative w-full overflow-hidden border-b border-[#B94A38]/30 bg-[#160B07]">
        {/* Wide desktop / TV header using the exact Jour du Souvenir template */}
        {!remembranceImgFailed ? (
          <div className="hidden md:block relative w-full overflow-hidden">
            <img
              src="/assets/aistudio/Template_Jour_du_souvenir_a94e7251.jpg"
              alt={title}
              referrerPolicy="no-referrer"
              onError={() => setRemembranceImgFailed(true)}
              className="block w-full aspect-[2322/92] min-h-[52px] object-cover object-top select-none"
            />
            <div className="pointer-events-none absolute inset-x-0 bottom-0 h-5 bg-gradient-to-b from-transparent to-[#140A07]" />
          </div>
        ) : (
          <div className="hidden md:flex items-center justify-between px-5 py-3.5 bg-gradient-to-r from-[#2D100B] via-[#1C0C08] to-[#140907]">
            <span className="inline-flex items-center gap-2 rounded-md border border-[#DC5A42]/55 bg-[#7F1D1D]/85 px-3.5 py-1 text-xs font-bold tracking-[0.14em] uppercase text-[#FDE68A] shadow">
              {title}
            </span>
          </div>
        )}

        {/* Compact mobile header */}
        <div className="md:hidden flex items-center justify-between gap-2 px-3.5 pt-3.5 pb-2.5 bg-gradient-to-r from-[#28100B] via-[#1A0C08] to-[#120907]">
          <span className="flex items-center gap-2 min-w-0">
            <span
              aria-hidden="true"
              className="inline-block w-3 h-3 rounded-full bg-[#DC2626] ring-2 ring-[#FDE68A]/50 shrink-0"
            />
            <span className="truncate text-[17px] font-bold tracking-tight text-[#FDE68A]">
              {title}
            </span>
          </span>
          {variant === 'web' && (
            <ChevronRight className="w-5 h-5 text-[#FDE68A] shrink-0" />
          )}
        </div>

        {/* Action pill */}
        {variant === 'web' ? (
          <div className="hidden md:flex pointer-events-none absolute inset-y-0 right-3 sm:right-5 items-center">
            <span className="inline-flex items-center gap-1 rounded-lg border border-[#DC5A42]/50 bg-[#180A07]/90 px-2.5 py-1 text-xs font-semibold text-[#FDE68A] group-hover/header:border-[#FDE68A] group-hover/header:bg-[#27100B] transition-colors">
              <span>{actionLabel}</span>
              <ChevronRight className="w-4 h-4" />
            </span>
          </div>
        ) : onAction ? (
          <div className="md:absolute md:inset-y-0 md:right-4 flex items-center px-3.5 pb-3 md:p-0">
            <button
              type="button"
              onClick={onAction}
              className="inline-flex items-center gap-2 px-4 py-2 rounded-xl bg-[#180A07]/90 border border-[#DC5A42]/50 text-xs font-semibold text-[#FDE68A] hover:border-[#FDE68A] focus-visible:ring-2 focus-visible:ring-[#FDE68A] focus:outline-none cursor-pointer"
            >
              <span>{actionLabel}</span>
            </button>
          </div>
        ) : null}
      </div>
    );
  }

  if (kind === 'valentine') {
    return (
      <div className="relative w-full overflow-hidden border-b border-[#E11D48]/30 bg-[#180A0E]">
        {/* Wide desktop / TV header using the exact Saint-Valentin template */}
        {!valentineImgFailed ? (
          <div className="hidden md:block relative w-full overflow-hidden">
            <img
              src="/assets/aistudio/Template_St_Valentin_63696b5a.jpg"
              alt={title}
              referrerPolicy="no-referrer"
              onError={() => setValentineImgFailed(true)}
              className="block w-full aspect-[2322/92] min-h-[52px] object-cover object-top select-none"
            />
            <div className="pointer-events-none absolute inset-x-0 bottom-0 h-5 bg-gradient-to-b from-transparent to-[#16090D]" />
          </div>
        ) : (
          <div className="hidden md:flex items-center justify-between px-5 py-3.5 bg-gradient-to-r from-[#310E19] via-[#1E0B11] to-[#14080C]">
            <span className="inline-flex items-center gap-2 rounded-md border border-[#FB7185]/55 bg-[#9F1239]/85 px-3.5 py-1 text-xs font-bold tracking-[0.14em] uppercase text-[#FCE7F3] shadow">
              {title}
            </span>
          </div>
        )}

        {/* Compact mobile header */}
        <div className="md:hidden flex items-center justify-between gap-2 px-3.5 pt-3.5 pb-2.5 bg-gradient-to-r from-[#2D0D17] via-[#1C0A10] to-[#13080C]">
          <span className="flex items-center gap-2 min-w-0">
            <span
              aria-hidden="true"
              className="inline-block w-3 h-3 rounded-full bg-[#FB7185] ring-2 ring-[#FCE7F3]/50 shrink-0"
            />
            <span className="truncate text-[17px] font-bold tracking-tight text-[#FCE7F3]">
              {title}
            </span>
          </span>
          {variant === 'web' && (
            <ChevronRight className="w-5 h-5 text-[#FCE7F3] shrink-0" />
          )}
        </div>

        {/* Action pill */}
        {variant === 'web' ? (
          <div className="hidden md:flex pointer-events-none absolute inset-y-0 right-3 sm:right-5 items-center">
            <span className="inline-flex items-center gap-1 rounded-lg border border-[#FB7185]/50 bg-[#1B090F]/90 px-2.5 py-1 text-xs font-semibold text-[#FCE7F3] group-hover/header:border-[#FCE7F3] group-hover/header:bg-[#2F0F19] transition-colors">
              <span>{actionLabel}</span>
              <ChevronRight className="w-4 h-4" />
            </span>
          </div>
        ) : onAction ? (
          <div className="md:absolute md:inset-y-0 md:right-4 flex items-center px-3.5 pb-3 md:p-0">
            <button
              type="button"
              onClick={onAction}
              className="inline-flex items-center gap-2 px-4 py-2 rounded-xl bg-[#1B090F]/90 border border-[#FB7185]/50 text-xs font-semibold text-[#FCE7F3] hover:border-[#FCE7F3] focus-visible:ring-2 focus-visible:ring-[#FCE7F3] focus:outline-none cursor-pointer"
            >
              <span>{actionLabel}</span>
            </button>
          </div>
        ) : null}
      </div>
    );
  }

  if (kind === 'halloween') {
    return (
      <div className="relative w-full overflow-hidden border-b border-[#9333EA]/35 bg-[#120914]">
        {/* Wide desktop / TV header using the exact Halloween template */}
        {!halloweenImgFailed ? (
          <div className="hidden md:block relative w-full overflow-hidden">
            <img
              src="/assets/aistudio/Template_Holloween_7dde1fc6.jpg"
              alt={title}
              referrerPolicy="no-referrer"
              onError={() => setHalloweenImgFailed(true)}
              className="block w-full aspect-[2322/92] min-h-[52px] object-cover object-top select-none"
            />
            <div className="pointer-events-none absolute inset-x-0 bottom-0 h-5 bg-gradient-to-b from-transparent to-[#110814]" />
          </div>
        ) : (
          <div className="hidden md:flex items-center justify-between px-5 py-3.5 bg-gradient-to-r from-[#241033] via-[#180C1F] to-[#110812]">
            <span className="inline-flex items-center gap-2 rounded-md border border-[#F97316]/55 bg-[#4C1D95]/85 px-3.5 py-1 text-xs font-bold tracking-[0.14em] uppercase text-[#FDBA74] shadow">
              {title}
            </span>
          </div>
        )}

        {/* Compact mobile header */}
        <div className="md:hidden flex items-center justify-between gap-2 px-3.5 pt-3.5 pb-2.5 bg-gradient-to-r from-[#210E2D] via-[#160B1C] to-[#100811]">
          <span className="flex items-center gap-2 min-w-0">
            <span
              aria-hidden="true"
              className="inline-block w-3 h-3 rounded-full bg-[#F97316] ring-2 ring-[#C084FC]/50 shrink-0"
            />
            <span className="truncate text-[17px] font-bold tracking-tight text-[#FDBA74]">
              {title}
            </span>
          </span>
          {variant === 'web' && (
            <ChevronRight className="w-5 h-5 text-[#FDBA74] shrink-0" />
          )}
        </div>

        {/* Action pill */}
        {variant === 'web' ? (
          <div className="hidden md:flex pointer-events-none absolute inset-y-0 right-3 sm:right-5 items-center">
            <span className="inline-flex items-center gap-1 rounded-lg border border-[#F97316]/50 bg-[#150A18]/90 px-2.5 py-1 text-xs font-semibold text-[#FDBA74] group-hover/header:border-[#FDBA74] group-hover/header:bg-[#231029] transition-colors">
              <span>{actionLabel}</span>
              <ChevronRight className="w-4 h-4" />
            </span>
          </div>
        ) : onAction ? (
          <div className="md:absolute md:inset-y-0 md:right-4 flex items-center px-3.5 pb-3 md:p-0">
            <button
              type="button"
              onClick={onAction}
              className="inline-flex items-center gap-2 px-4 py-2 rounded-xl bg-[#150A18]/90 border border-[#F97316]/50 text-xs font-semibold text-[#FDBA74] hover:border-[#FDBA74] focus-visible:ring-2 focus-visible:ring-[#FDBA74] focus:outline-none cursor-pointer"
            >
              <span>{actionLabel}</span>
            </button>
          </div>
        ) : null}
      </div>
    );
  }

  // Holiday ("Temps des Fêtes") crisp inline vector + fairy lights + snow garland banner
  return (
    <div className="relative w-full overflow-hidden border-b border-[#C89643]/30 bg-gradient-to-r from-[#241208] via-[#1B1008] to-[#211108]">
      {/* Wide desktop / TV festive banner */}
      <div className="hidden md:block relative w-full h-[64px] lg:h-[72px] select-none overflow-hidden">
        {/* Ambient golden bokeh glows */}
        <div className="pointer-events-none absolute inset-0 bg-[radial-gradient(ellipse_at_50%_0%,rgba(251,191,36,0.16),transparent_65%),radial-gradient(ellipse_at_88%_20%,rgba(220,38,38,0.18),transparent_45%)]" />

        {/* Full-width SVG pine, holly, ornaments & fairy-lights garland */}
        <svg
          viewBox="0 0 1600 92"
          preserveAspectRatio="xMidYMid slice"
          aria-hidden="true"
          className="pointer-events-none absolute inset-0 w-full h-full"
        >
          <defs>
            <linearGradient id="playonHolidayRibbon" x1="0%" y1="0%" x2="100%" y2="0%">
              <stop offset="0%" stopColor="#7F1D1D" />
              <stop offset="50%" stopColor="#B91C1C" />
              <stop offset="100%" stopColor="#7F1D1D" />
            </linearGradient>
            <linearGradient id="playonGoldTrim" x1="0%" y1="0%" x2="100%" y2="100%">
              <stop offset="0%" stopColor="#FEF08A" />
              <stop offset="50%" stopColor="#F59E0B" />
              <stop offset="100%" stopColor="#B45309" />
            </linearGradient>
            <radialGradient id="playonLightGlow" cx="50%" cy="50%" r="50%">
              <stop offset="0%" stopColor="#FEF08A" stopOpacity="0.95" />
              <stop offset="45%" stopColor="#FBBF24" stopOpacity="0.45" />
              <stop offset="100%" stopColor="#F59E0B" stopOpacity="0" />
            </radialGradient>
            <radialGradient id="playonBaubleRed" cx="35%" cy="30%" r="70%">
              <stop offset="0%" stopColor="#FCA5A5" />
              <stop offset="35%" stopColor="#DC2626" />
              <stop offset="100%" stopColor="#7F1D1D" />
            </radialGradient>
            <radialGradient id="playonBaubleGold" cx="35%" cy="30%" r="70%">
              <stop offset="0%" stopColor="#FEF9C3" />
              <stop offset="40%" stopColor="#F59E0B" />
              <stop offset="100%" stopColor="#78350F" />
            </radialGradient>
          </defs>

          {/* Warm wire & pine garland swags across top center */}
          <path
            d="M 290,0 Q 470,48 650,12 Q 800,52 950,12 Q 1130,48 1310,0"
            fill="none"
            stroke="#14532D"
            strokeWidth="18"
            strokeLinecap="round"
            opacity="0.85"
          />
          <path
            d="M 310,2 Q 470,44 650,10 Q 800,48 950,10 Q 1130,44 1290,2"
            fill="none"
            stroke="#166534"
            strokeWidth="10"
            strokeLinecap="round"
          />
          <path
            d="M 290,4 Q 470,50 650,14 Q 800,54 950,14 Q 1130,50 1310,4"
            fill="none"
            stroke="#D97706"
            strokeWidth="1.5"
            opacity="0.7"
          />

          {/* Pine needles & holly leaves */}
          {[350, 410, 470, 530, 590, 650, 725, 800, 875, 950, 1010, 1070, 1130, 1190, 1250].map(
            (x, i) => {
              const y = i % 2 === 0 ? 22 : 30;
              return (
                <g key={`pine-${x}`} transform={`translate(${x}, ${y})`}>
                  <path d="M-12,-4 Q0,-14 12,-4 Q0,4 -12,-4 Z" fill="#15803D" opacity="0.9" />
                  <path d="M-9,5 Q2,-2 11,7 Q0,12 -9,5 Z" fill="#166534" opacity="0.85" />
                </g>
              );
            }
          )}

          {/* Warm glowing fairy lights */}
          {[335, 395, 455, 515, 575, 635, 705, 765, 835, 895, 965, 1025, 1085, 1145, 1205, 1265].map(
            (x, idx) => {
              const cy = idx % 3 === 0 ? 18 : idx % 3 === 1 ? 34 : 26;
              return (
                <g key={`light-${x}`}>
                  <circle cx={x} cy={cy} r="13" fill="url(#playonLightGlow)" />
                  <circle cx={x} cy={cy} r="3" fill="#FEF08A" />
                </g>
              );
            }
          )}

          {/* Festive baubles & holly berries */}
          <g transform="translate(470, 46)">
            <line x1="0" y1="-16" x2="0" y2="-8" stroke="#FCD34D" strokeWidth="1.5" />
            <circle cx="0" cy="0" r="10" fill="url(#playonBaubleRed)" />
          </g>
          <g transform="translate(650, 26)">
            <circle cx="-5" cy="0" r="4" fill="#DC2626" />
            <circle cx="4" cy="-2" r="4" fill="#EF4444" />
            <circle cx="1" cy="5" r="3.5" fill="#B91C1C" />
          </g>
          <g transform="translate(800, 48)">
            <line x1="0" y1="-16" x2="0" y2="-9" stroke="#FCD34D" strokeWidth="1.5" />
            <circle cx="0" cy="0" r="11" fill="url(#playonBaubleGold)" />
          </g>
          <g transform="translate(950, 26)">
            <circle cx="-4" cy="-1" r="4" fill="#EF4444" />
            <circle cx="5" cy="1" r="4" fill="#DC2626" />
            <circle cx="0" cy="5" r="3.5" fill="#B91C1C" />
          </g>
          <g transform="translate(1130, 46)">
            <line x1="0" y1="-16" x2="0" y2="-8" stroke="#FCD34D" strokeWidth="1.5" />
            <circle cx="0" cy="0" r="10" fill="url(#playonBaubleRed)" />
          </g>

          {/* Right corner holly wreath */}
          <g transform="translate(1545, 22)">
            <path d="M-45,-12 Q-20,-22 -2,-4 Q-22,6 -45,-12 Z" fill="#15803D" />
            <path d="M-28,6 Q-8,-8 12,12 Q-10,20 -28,6 Z" fill="#166534" />
            <path d="M8,-16 Q26,-6 18,24 Q0,10 8,-16 Z" fill="#15803D" />
            <circle cx="-8" cy="2" r="6" fill="url(#playonBaubleRed)" />
            <circle cx="4" cy="9" r="5" fill="url(#playonBaubleRed)" />
            <circle cx="6" cy="-5" r="4.5" fill="url(#playonBaubleGold)" />
          </g>

          {/* Subtle falling snowflakes / stars */}
          {[
            [240, 22, 2.2],
            [315, 62, 1.8],
            [545, 66, 2.1],
            [695, 68, 1.7],
            [885, 70, 2.3],
            [1045, 66, 1.8],
            [1235, 62, 2.1],
            [1370, 28, 2.4],
            [1445, 58, 1.9],
          ].map(([cx, cy, r], i) => (
            <circle key={`snow-${i}`} cx={cx} cy={cy} r={r} fill="#FEF3C7" opacity="0.72" />
          ))}

          {/* Left crimson-gold Temps des Fêtes ribbon */}
          <g transform="translate(18, 16)">
            <path
              d="M0,10 L18,10 L18,42 L0,42 L10,26 Z"
              fill="#5C1111"
              stroke="#B45309"
              strokeWidth="1"
            />
            <path
              d="M232,10 L250,10 L240,26 L250,42 L232,42 Z"
              fill="#5C1111"
              stroke="#B45309"
              strokeWidth="1"
            />
            <rect
              x="14"
              y="6"
              width="222"
              height="36"
              rx="6"
              fill="url(#playonHolidayRibbon)"
              stroke="url(#playonGoldTrim)"
              strokeWidth="1.5"
            />
          </g>
        </svg>

        {/* Crisp typography inside the ribbon */}
        <div className="relative z-10 h-full flex items-center justify-between px-6">
          <div className="pl-4 flex items-center gap-2">
            <span className="text-[13px] font-bold tracking-[0.16em] uppercase text-[#FEF08A] drop-shadow-[0_1px_2px_rgba(0,0,0,0.9)]">
              {title}
            </span>
          </div>

          {variant === 'web' ? (
            <span className="inline-flex items-center gap-1 rounded-lg border border-[#D4AF37]/50 bg-[#140B05]/90 px-2.5 py-1 text-xs font-semibold text-[#FDE68A] group-hover/header:border-[#FDE68A] group-hover/header:bg-[#231308] transition-colors">
              <span>{actionLabel}</span>
              <ChevronRight className="w-4 h-4" />
            </span>
          ) : onAction ? (
            <button
              type="button"
              onClick={onAction}
              className="inline-flex items-center gap-2 px-4 py-2 rounded-xl bg-[#140B05]/90 border border-[#D4AF37]/50 text-xs font-semibold text-[#FDE68A] hover:border-[#FDE68A] focus-visible:ring-2 focus-visible:ring-[#FDE68A] focus:outline-none cursor-pointer"
            >
              <span>{actionLabel}</span>
            </button>
          ) : null}
        </div>
      </div>

      {/* Compact mobile header */}
      <div className="md:hidden flex items-center justify-between gap-2 px-3.5 pt-3.5 pb-2.5 bg-gradient-to-r from-[#281509] via-[#1A0F07] to-[#120B06]">
        <span className="flex items-center gap-2 min-w-0">
          <Sparkles className="h-4 w-4 shrink-0 text-[#FDE68A]" />
          <span className="truncate text-[17px] font-bold tracking-tight text-[#FDE68A]">
            {title}
          </span>
        </span>
        {variant === 'web' ? (
          <ChevronRight className="w-5 h-5 text-[#FDE68A] shrink-0" />
        ) : onAction ? (
          <button
            type="button"
            onClick={onAction}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-[#140B05]/90 border border-[#D4AF37]/45 text-xs font-semibold text-[#FDE68A] cursor-pointer"
          >
            <span>{actionLabel}</span>
          </button>
        ) : null}
      </div>
    </div>
  );
}
