import { useState, type ReactNode } from 'react';
import { ChevronRight, Sparkles } from 'lucide-react';

export type SeasonalThemeKind = 'holiday' | 'remembrance' | 'valentine' | 'halloween';

interface SeasonalThemeConfig {
  imageSrc: string;
  sectionBorderClass: string;
  sectionBgClass: string;
  wellBgClass: string;
  bottomFadeFromClass: string;
  accentTextClass: string;
  accentBorderClass: string;
  fallbackBgClass: string;
  fallbackBadgeClass: string;
  glowClass: string;
}

const SEASONAL_THEMES: Record<SeasonalThemeKind, SeasonalThemeConfig> = {
  remembrance: {
    imageSrc: '/seasonal/remembrance.jpg',
    sectionBorderClass: 'border-[#B94A38]/45',
    sectionBgClass: 'bg-[#160B07]',
    wellBgClass: 'bg-[#110A08]/95',
    bottomFadeFromClass: 'from-[#110A08]',
    accentTextClass: 'text-[#FDE68A]',
    accentBorderClass: 'border-[#DC5A42]/45 bg-[#180A07]/90 hover:border-[#FDE68A]',
    fallbackBgClass: 'bg-gradient-to-r from-[#2D100B] via-[#1C0C08] to-[#140907]',
    fallbackBadgeClass: 'border-[#DC5A42]/55 bg-[#7F1D1D]/85 text-[#FDE68A]',
    glowClass: 'bg-[#DC2626]/10',
  },
  valentine: {
    imageSrc: '/seasonal/valentine.jpg',
    sectionBorderClass: 'border-[#E11D48]/45',
    sectionBgClass: 'bg-[#180A0E]',
    wellBgClass: 'bg-[#12090C]/95',
    bottomFadeFromClass: 'from-[#12090C]',
    accentTextClass: 'text-[#FCE7F3]',
    accentBorderClass: 'border-[#FB7185]/45 bg-[#1B090F]/90 hover:border-[#FCE7F3]',
    fallbackBgClass: 'bg-gradient-to-r from-[#310E19] via-[#1E0B11] to-[#14080C]',
    fallbackBadgeClass: 'border-[#FB7185]/55 bg-[#9F1239]/85 text-[#FCE7F3]',
    glowClass: 'bg-[#E11D48]/12',
  },
  holiday: {
    imageSrc: '/seasonal/holiday.jpg',
    sectionBorderClass: 'border-[#C89643]/45',
    sectionBgClass: 'bg-[#170E07]',
    wellBgClass: 'bg-[#120C07]/95',
    bottomFadeFromClass: 'from-[#120C07]',
    accentTextClass: 'text-[#FDE68A]',
    accentBorderClass: 'border-[#D4AF37]/45 bg-[#140B05]/90 hover:border-[#FDE68A]',
    fallbackBgClass: 'bg-gradient-to-r from-[#281509] via-[#1A0F07] to-[#120B06]',
    fallbackBadgeClass: 'border-[#D4AF37]/55 bg-[#7F1D1D]/85 text-[#FDE68A]',
    glowClass: 'bg-[#D97706]/10',
  },
  halloween: {
    imageSrc: '/seasonal/halloween.jpg',
    sectionBorderClass: 'border-[#C26B27]/45',
    sectionBgClass: 'bg-[#140A14]',
    wellBgClass: 'bg-[#110912]/95',
    bottomFadeFromClass: 'from-[#110912]',
    accentTextClass: 'text-[#FDBA74]',
    accentBorderClass: 'border-[#F97316]/45 bg-[#150A18]/90 hover:border-[#FDBA74]',
    fallbackBgClass: 'bg-gradient-to-r from-[#241033] via-[#180C1F] to-[#110812]',
    fallbackBadgeClass: 'border-[#F97316]/55 bg-[#4C1D95]/85 text-[#FDBA74]',
    glowClass: 'bg-[#9333EA]/12',
  },
};

interface SeasonalShelfSectionProps {
  kind: SeasonalThemeKind;
  title: string;
  actionLabel?: string;
  onAction?: () => void;
  adminSlot?: ReactNode;
  variant?: 'web' | 'tv';
  children: ReactNode;
}

export function SeasonalShelfSection({
  kind,
  title,
  actionLabel = 'Tout voir',
  onAction,
  adminSlot,
  variant = 'web',
  children,
}: SeasonalShelfSectionProps) {
  const theme = SEASONAL_THEMES[kind];
  const [imgFailed, setImgFailed] = useState(false);

  return (
    <section
      aria-label={title}
      className={`playon-shelf-section relative overflow-hidden rounded-[22px] sm:rounded-[26px] border shadow-[0_14px_40px_rgba(0,0,0,0.62)] ${theme.sectionBorderClass} ${theme.sectionBgClass}`}
    >
      {/* Desktop & TV: full uncropped template artwork across top header, outer frame, and right corner */}
      {!imgFailed ? (
        <>
          <img
            src={theme.imageSrc}
            alt=""
            aria-hidden="true"
            referrerPolicy="no-referrer"
            onError={() => setImgFailed(true)}
            className="hidden md:block pointer-events-none select-none absolute inset-x-0 top-0 w-full h-auto"
          />
          {/* Bottom shelf rim extracted from the exact template bottom edge */}
          <div
            aria-hidden="true"
            className="hidden md:block pointer-events-none select-none absolute inset-x-0 bottom-0 h-7 lg:h-9 overflow-hidden"
          >
            <img
              src={theme.imageSrc}
              alt=""
              referrerPolicy="no-referrer"
              className="absolute inset-x-0 bottom-0 w-full h-auto"
            />
            <div
              className={`absolute inset-x-0 top-0 h-4 bg-gradient-to-b ${theme.bottomFadeFromClass} to-transparent`}
            />
          </div>
          {/* Right-corner cascading botanical/holiday ornament overlay */}
          <div
            aria-hidden="true"
            className="hidden md:block pointer-events-none select-none absolute top-0 right-0 w-[7.5%] aspect-[175/195] overflow-hidden z-20 [mask-image:radial-gradient(ellipse_at_100%_0%,black_48%,transparent_88%)]"
          >
            <img
              src={theme.imageSrc}
              alt=""
              referrerPolicy="no-referrer"
              className="absolute top-0 right-0 max-w-none w-[1333.33%] h-auto"
            />
          </div>
        </>
      ) : (
        <div className={`hidden md:flex items-center px-5 py-3.5 ${theme.fallbackBgClass}`}>
          <span
            className={`inline-flex items-center gap-2 rounded-md border px-3.5 py-1 text-xs font-bold tracking-[0.14em] uppercase shadow ${theme.fallbackBadgeClass}`}
          >
            {title}
          </span>
        </div>
      )}

      {/* Desktop & TV clickable top header zone (keeps top-right corner artwork completely unobstructed) */}
      {onAction && variant === 'web' && (
        <button
          type="button"
          onClick={onAction}
          aria-label={`${title} — ${actionLabel}`}
          className="hidden md:block absolute inset-x-0 top-0 h-[3.2%] min-h-[34px] z-30 cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-[#FDE68A]/70"
        />
      )}

      {/* Mobile compact header using the real template left ribbon badge + right corner */}
      <div
        className={`md:hidden relative flex items-center justify-between gap-2 px-3 py-2 border-b border-white/10 ${theme.fallbackBgClass}`}
      >
        {!imgFailed ? (
          <button
            type="button"
            onClick={onAction}
            disabled={!onAction}
            className="relative flex items-center justify-between w-full text-left cursor-pointer focus-visible:outline-none"
          >
            <div className="relative w-[184px] h-[52px] overflow-hidden shrink-0 [mask-image:linear-gradient(to_right,black_78%,transparent_100%)]">
              <img
                src={theme.imageSrc}
                alt={title}
                referrerPolicy="no-referrer"
                onError={() => setImgFailed(true)}
                className="max-w-none h-[320px] w-auto object-left-top select-none"
              />
            </div>
            {onAction && (
              <span
                className={`inline-flex items-center gap-1 rounded-lg border px-2.5 py-1 text-xs font-semibold shrink-0 transition-colors ${theme.accentBorderClass} ${theme.accentTextClass}`}
              >
                <span>{actionLabel}</span>
                <ChevronRight className="w-4 h-4" />
              </span>
            )}
          </button>
        ) : (
          <button
            type="button"
            onClick={onAction}
            disabled={!onAction}
            className="flex items-center justify-between w-full text-left cursor-pointer"
          >
            <span className={`flex items-center gap-2 min-w-0 ${theme.accentTextClass}`}>
              <Sparkles className="h-4 w-4 shrink-0" />
              <span className="truncate text-[17px] font-bold tracking-tight">{title}</span>
            </span>
            {onAction && <ChevronRight className={`w-5 h-5 shrink-0 ${theme.accentTextClass}`} />}
          </button>
        )}
      </div>

      {/* Shelf cards content positioned cleanly inside the template frame */}
      <div className="relative z-10 md:pt-[3.2%]">
        <div className="relative px-3.5 pb-3 pt-3 md:pl-[1.6%] md:pr-[3.8%] md:pt-1.5 md:pb-3.5">
          {!imgFailed && (
            <div
              aria-hidden="true"
              className={`hidden md:block pointer-events-none absolute inset-x-[1.1%] top-0 bottom-2 rounded-xl ${theme.wellBgClass}`}
            />
          )}
          <div
            aria-hidden="true"
            className={`pointer-events-none absolute -top-8 left-1/4 h-24 w-1/2 rounded-full blur-3xl ${theme.glowClass}`}
          />
          <div className="relative z-10">
            {children}

            {/* Subtle bottom bar: admin excluded-items control + "Tout voir" link without covering top garlands */}
            {(adminSlot || onAction) && (
              <div
                className={`pt-2 ${
                  adminSlot
                    ? 'flex flex-wrap items-center justify-between gap-2'
                    : 'hidden md:flex justify-end'
                }`}
              >
                {adminSlot ? <div className="min-w-0 flex-1">{adminSlot}</div> : null}
                {onAction && (
                  <button
                    type="button"
                    onClick={onAction}
                    className={`${
                      adminSlot ? 'hidden md:inline-flex' : 'inline-flex'
                    } items-center gap-1 rounded-lg border px-3 py-1 text-xs font-semibold transition-colors cursor-pointer focus-visible:ring-2 focus-visible:ring-[#FDE68A] focus:outline-none ${theme.accentBorderClass} ${theme.accentTextClass}`}
                  >
                    <span>{actionLabel}</span>
                    <ChevronRight className="w-3.5 h-3.5" />
                  </button>
                )}
              </div>
            )}
          </div>
        </div>
      </div>
    </section>
  );
}

interface SeasonalShelfBannerProps {
  kind: SeasonalThemeKind;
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
  const theme = SEASONAL_THEMES[kind];
  const [imgFailed, setImgFailed] = useState(false);

  return (
    <div className={`relative w-full overflow-hidden border-b border-white/10 ${theme.sectionBgClass}`}>
      {!imgFailed ? (
        <div className="hidden md:block relative w-full overflow-hidden">
          <img
            src={theme.imageSrc}
            alt={title}
            referrerPolicy="no-referrer"
            onError={() => setImgFailed(true)}
            className="block w-full h-auto select-none"
          />
        </div>
      ) : (
        <div className={`hidden md:flex items-center px-5 py-3.5 ${theme.fallbackBgClass}`}>
          <span
            className={`inline-flex items-center gap-2 rounded-md border px-3.5 py-1 text-xs font-bold tracking-[0.14em] uppercase shadow ${theme.fallbackBadgeClass}`}
          >
            {title}
          </span>
        </div>
      )}

      <div className={`md:hidden flex items-center justify-between gap-2 px-3 py-2 ${theme.fallbackBgClass}`}>
        <div className="relative w-[184px] h-[52px] overflow-hidden shrink-0 [mask-image:linear-gradient(to_right,black_78%,transparent_100%)]">
          <img
            src={theme.imageSrc}
            alt={title}
            referrerPolicy="no-referrer"
            onError={() => setImgFailed(true)}
            className="max-w-none h-[320px] w-auto object-left-top select-none"
          />
        </div>
        {variant === 'web' ? (
          <ChevronRight className={`w-5 h-5 shrink-0 ${theme.accentTextClass}`} />
        ) : onAction ? (
          <button
            type="button"
            onClick={onAction}
            className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border text-xs font-semibold cursor-pointer ${theme.accentBorderClass} ${theme.accentTextClass}`}
          >
            <span>{actionLabel}</span>
          </button>
        ) : null}
      </div>
    </div>
  );
}
