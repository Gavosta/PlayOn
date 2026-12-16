export interface VerticalNavRect {
  top: number;
  bottom: number;
  left: number;
  right: number;
  width: number;
  height: number;
}

export interface VerticalNavCandidate<T = unknown> {
  item: T;
  rect: VerticalNavRect;
}

function rectCenterX(rect: VerticalNavRect): number {
  return rect.left + rect.width / 2;
}

function rectCenterY(rect: VerticalNavRect): number {
  return rect.top + rect.height / 2;
}

/**
 * Picks the next focusable element above or below the current element.
 * When `isRepeat` is true (holding D-pad Down/Up), skips an extra visual row
 * when available so navigating large TV catalogs feels significantly faster.
 */
export function findBestVerticalNavigationTarget<T>(
  currentRect: VerticalNavRect | null,
  candidates: Array<VerticalNavCandidate<T>>,
  direction: 1 | -1,
  options?: { isRepeat?: boolean; rowTolerancePx?: number }
): VerticalNavCandidate<T> | null {
  if (candidates.length === 0) return null;
  const rowTolerance = options?.rowTolerancePx ?? 24;
  const isRepeat = Boolean(options?.isRepeat);

  if (!currentRect) {
    const sorted = [...candidates].sort((a, b) =>
      direction === 1 ? a.rect.top - b.rect.top : b.rect.bottom - a.rect.bottom
    );
    return sorted[0] ?? null;
  }

  const curCenterX = rectCenterX(currentRect);
  const curCenterY = rectCenterY(currentRect);

  const directional = candidates.filter((cand) => {
    const candCenterY = rectCenterY(cand.rect);
    if (direction === 1) {
      return cand.rect.top >= currentRect.top + 18 && candCenterY > curCenterY + 18;
    }
    return cand.rect.bottom <= currentRect.bottom - 18 && candCenterY < curCenterY - 18;
  });

  if (directional.length === 0) return null;

  // Group candidates into visual rows ordered by proximity in the movement direction
  const sortedByY = [...directional].sort((a, b) =>
    direction === 1 ? a.rect.top - b.rect.top : b.rect.bottom - a.rect.bottom
  );

  const rows: Array<Array<VerticalNavCandidate<T>>> = [];
  for (const cand of sortedByY) {
    const anchorY = direction === 1 ? cand.rect.top : cand.rect.bottom;
    const lastRow = rows[rows.length - 1];
    if (!lastRow) {
      rows.push([cand]);
      continue;
    }
    const lastAnchorY =
      direction === 1 ? lastRow[0].rect.top : lastRow[0].rect.bottom;
    if (Math.abs(anchorY - lastAnchorY) <= rowTolerance) {
      lastRow.push(cand);
    } else {
      rows.push([cand]);
    }
  }

  const targetRow = isRepeat && rows.length > 1 ? rows[1] : rows[0];
  let best = targetRow[0];
  let bestDx = Math.abs(rectCenterX(best.rect) - curCenterX);
  for (let i = 1; i < targetRow.length; i++) {
    const dx = Math.abs(rectCenterX(targetRow[i].rect) - curCenterX);
    if (dx < bestDx) {
      best = targetRow[i];
      bestDx = dx;
    }
  }
  return best;
}

/**
 * Computes an instant vertical scroll delta tailored for TV remotes so each
 * downward/upward press advances crisply instead of crawling pixel-by-pixel.
 */
export function computeFastVerticalScrollDelta(params: {
  targetRect: VerticalNavRect | null;
  viewportHeight: number;
  direction: 1 | -1;
  isRepeat?: boolean;
  currentScrollTop: number;
  maxScrollTop: number;
}): number {
  const { targetRect, viewportHeight, direction, isRepeat, currentScrollTop, maxScrollTop } =
    params;
  if (viewportHeight <= 0 || maxScrollTop <= 0) return 0;

  const minStride = Math.round(viewportHeight * (isRepeat ? 0.62 : 0.45));

  if (!targetRect) {
    const raw = direction * minStride;
    const clampedNext = Math.max(0, Math.min(maxScrollTop, currentScrollTop + raw));
    return clampedNext - currentScrollTop;
  }

  let desiredDelta = 0;
  if (direction === 1) {
    // Frame newly focused row comfortably in the upper-third (~22% from top)
    const desiredTop = Math.round(viewportHeight * 0.22);
    if (targetRect.top > desiredTop + 12 || targetRect.bottom > viewportHeight * 0.78) {
      desiredDelta = Math.max(targetRect.top - desiredTop, Math.round(viewportHeight * 0.34));
    }
    if (isRepeat && desiredDelta > 0) {
      desiredDelta = Math.max(desiredDelta, minStride);
    }
    // Keep target cleanly visible inside the viewport
    const maxAllowedDelta = Math.max(0, targetRect.top - 24);
    desiredDelta = Math.min(desiredDelta, maxAllowedDelta);
  } else {
    const desiredBottom = Math.round(viewportHeight * 0.78);
    if (targetRect.bottom < desiredBottom - 12 || targetRect.top < viewportHeight * 0.22) {
      desiredDelta = Math.min(targetRect.bottom - desiredBottom, -Math.round(viewportHeight * 0.34));
    }
    if (isRepeat && desiredDelta < 0) {
      desiredDelta = Math.min(desiredDelta, -minStride);
    }
    const minAllowedDelta = Math.min(0, targetRect.bottom - (viewportHeight - 24));
    desiredDelta = Math.max(desiredDelta, minAllowedDelta);
  }

  const nextTop = Math.max(0, Math.min(maxScrollTop, currentScrollTop + desiredDelta));
  return nextTop - currentScrollTop;
}

function isEditableOrRangeElement(el: Element | null): boolean {
  if (!el) return false;
  const tag = el.tagName;
  if (tag === 'TEXTAREA' || tag === 'SELECT') return true;
  if (tag === 'INPUT') {
    const type = ((el as HTMLInputElement).type || 'text').toLowerCase();
    // Allow vertical remote scrolling if focus is on a non-slider button/checkbox, block on text/range
    return type !== 'button' && type !== 'submit' && type !== 'reset';
  }
  if ((el as HTMLElement).isContentEditable) return true;
  if (el.getAttribute('role') === 'slider') return true;
  return false;
}

function isVisibleFocusable(el: HTMLElement): boolean {
  if ((el as HTMLButtonElement).disabled) return false;
  if (el.getAttribute('aria-disabled') === 'true') return false;
  if (el.getAttribute('aria-hidden') === 'true') return false;
  if (el.dataset.tvCardAction === 'true') return false;
  const style = window.getComputedStyle(el);
  if (style.display === 'none' || style.visibility === 'hidden' || style.pointerEvents === 'none') {
    return false;
  }
  const rect = el.getBoundingClientRect();
  if (rect.width <= 0 || rect.height <= 0) return false;
  // Skip tiny corner overlay action buttons inside TV/poster cards during vertical D-pad navigation
  if (
    rect.width <= 42 &&
    rect.height <= 42 &&
    Boolean(el.closest('.playon-tv-card, .group\\/card'))
  ) {
    return false;
  }
  return true;
}

function findVerticalScrollContainer(el: Element | null): HTMLElement | null {
  let cur: Element | null = el;
  while (cur && cur !== document.body && cur !== document.documentElement) {
    const style = window.getComputedStyle(cur);
    const overflowY = style.overflowY;
    if (
      (overflowY === 'auto' || overflowY === 'scroll') &&
      cur instanceof HTMLElement &&
      cur.scrollHeight > cur.clientHeight + 24
    ) {
      return cur;
    }
    cur = cur.parentElement;
  }
  return null;
}

export function handleTvVerticalKeyDown(e: KeyboardEvent): boolean {
  if (e.defaultPrevented || e.altKey || e.ctrlKey || e.metaKey) return false;
  const key = e.key;
  const direction: 1 | -1 | 0 =
    key === 'ArrowDown' || key === 'PageDown'
      ? 1
      : key === 'ArrowUp' || key === 'PageUp'
        ? -1
        : 0;
  if (direction === 0) return false;

  const activeEl = document.activeElement instanceof HTMLElement ? document.activeElement : null;
  if (isEditableOrRangeElement(activeEl)) return false;

  const isPageKey = key === 'PageDown' || key === 'PageUp';
  const scopeRoot: ParentNode =
    activeEl?.closest('[role="dialog"], [aria-modal="true"]') ?? document;

  const scrollContainer = findVerticalScrollContainer(activeEl);
  const viewportHeight = scrollContainer
    ? scrollContainer.clientHeight
    : window.innerHeight || document.documentElement.clientHeight || 720;
  const currentScrollTop = scrollContainer
    ? scrollContainer.scrollTop
    : window.scrollY || window.pageYOffset || document.documentElement.scrollTop || 0;
  const maxScrollTop = scrollContainer
    ? Math.max(0, scrollContainer.scrollHeight - scrollContainer.clientHeight)
    : Math.max(0, (document.documentElement.scrollHeight || document.body.scrollHeight) - viewportHeight);

  if (isPageKey) {
    e.preventDefault();
    const pageDelta = direction * Math.round(viewportHeight * 0.75);
    if (scrollContainer) {
      scrollContainer.scrollBy({ top: pageDelta, behavior: 'auto' });
    } else {
      window.scrollBy({ top: pageDelta, behavior: 'auto' });
    }
    return true;
  }

  const rawList = Array.from(
    scopeRoot.querySelectorAll<HTMLElement>(
      'button, a[href], input:not([type="hidden"]), select, textarea, [tabindex]:not([tabindex="-1"])'
    )
  );
  const candidates: Array<VerticalNavCandidate<HTMLElement>> = [];
  for (const el of rawList) {
    if (!isVisibleFocusable(el)) continue;
    const r = el.getBoundingClientRect();
    candidates.push({
      item: el,
      rect: {
        top: r.top,
        bottom: r.bottom,
        left: r.left,
        right: r.right,
        width: r.width,
        height: r.height,
      },
    });
  }

  const currentCandidate =
    activeEl && activeEl !== document.body && candidates.some((c) => c.item === activeEl)
      ? candidates.find((c) => c.item === activeEl) || null
      : null;

  // When focus starts on document.body (e.g. Amazon Silk initial load), jump fast down/up or pick visible item
  if (!currentCandidate) {
    if (maxScrollTop > 0 && ((direction === 1 && currentScrollTop < maxScrollTop) || (direction === -1 && currentScrollTop > 0))) {
      e.preventDefault();
      const jumpDelta = direction * Math.round(viewportHeight * 0.55);
      if (scrollContainer) {
        scrollContainer.scrollBy({ top: jumpDelta, behavior: 'auto' });
      } else {
        window.scrollBy({ top: jumpDelta, behavior: 'auto' });
      }
      const inViewTarget = candidates.find((c) => {
        const rect = c.item.getBoundingClientRect();
        return rect.top >= 40 && rect.bottom <= viewportHeight - 20;
      });
      inViewTarget?.item.focus({ preventScroll: true });
      return true;
    }
    const first = findBestVerticalNavigationTarget(null, candidates, direction, {
      isRepeat: e.repeat,
    });
    if (first) {
      e.preventDefault();
      first.item.focus({ preventScroll: true });
      return true;
    }
    return false;
  }

  const target = findBestVerticalNavigationTarget(
    currentCandidate.rect,
    candidates,
    direction,
    { isRepeat: e.repeat }
  );

  // If the next focusable element is far off-screen (> 0.85 * viewport away), scroll fast first
  if (
    target &&
    ((direction === 1 && target.rect.top > viewportHeight * 0.95) ||
      (direction === -1 && target.rect.bottom < viewportHeight * 0.05))
  ) {
    e.preventDefault();
    const fastJump = direction * Math.round(viewportHeight * (e.repeat ? 0.65 : 0.55));
    if (scrollContainer) {
      scrollContainer.scrollBy({ top: fastJump, behavior: 'auto' });
    } else {
      window.scrollBy({ top: fastJump, behavior: 'auto' });
    }
    const updatedRect = target.item.getBoundingClientRect();
    if (updatedRect.top >= -40 && updatedRect.bottom <= viewportHeight + 40) {
      target.item.focus({ preventScroll: true });
    }
    return true;
  }

  if (target) {
    e.preventDefault();
    target.item.focus({ preventScroll: true });
    const scrollDelta = computeFastVerticalScrollDelta({
      targetRect: target.rect,
      viewportHeight,
      direction,
      isRepeat: e.repeat,
      currentScrollTop,
      maxScrollTop,
    });
    if (scrollDelta !== 0) {
      if (scrollContainer) {
        scrollContainer.scrollBy({ top: scrollDelta, behavior: 'auto' });
      } else {
        window.scrollBy({ top: scrollDelta, behavior: 'auto' });
      }
    }
    return true;
  }

  // Reached bottom/top focusable element, still allow fast page scrolling if more scrollHeight remains
  if (
    maxScrollTop > 0 &&
    ((direction === 1 && currentScrollTop < maxScrollTop - 4) ||
      (direction === -1 && currentScrollTop > 4))
  ) {
    e.preventDefault();
    const tailDelta = direction * Math.round(viewportHeight * 0.58);
    if (scrollContainer) {
      scrollContainer.scrollBy({ top: tailDelta, behavior: 'auto' });
    } else {
      window.scrollBy({ top: tailDelta, behavior: 'auto' });
    }
    return true;
  }

  return false;
}

export function findBestHorizontalNavigationTarget<T>(
  currentRect: VerticalNavRect | null,
  candidates: Array<VerticalNavCandidate<T>>,
  direction: 1 | -1
): VerticalNavCandidate<T> | null {
  if (candidates.length === 0) return null;
  if (!currentRect) {
    const sorted = [...candidates].sort((a, b) =>
      direction === 1 ? a.rect.left - b.rect.left : b.rect.right - a.rect.right
    );
    return sorted[0] ?? null;
  }

  const curCenterX = rectCenterX(currentRect);
  const curCenterY = rectCenterY(currentRect);

  const directional = candidates.filter((cand) => {
    const candCenterX = rectCenterX(cand.rect);
    if (direction === 1) {
      return candCenterX > curCenterX + 12;
    }
    return candCenterX < curCenterX - 12;
  });

  if (directional.length === 0) return null;

  const sameRowBand = directional.filter((cand) => {
    const overlapTop = Math.max(cand.rect.top, currentRect.top);
    const overlapBottom = Math.min(cand.rect.bottom, currentRect.bottom);
    const overlapHeight = Math.max(0, overlapBottom - overlapTop);
    const minHeight = Math.max(1, Math.min(cand.rect.height, currentRect.height));
    return (
      overlapHeight >= minHeight * 0.25 ||
      Math.abs(rectCenterY(cand.rect) - curCenterY) <= Math.max(48, currentRect.height * 0.65)
    );
  });

  const pool = sameRowBand.length > 0 ? sameRowBand : directional;
  let best = pool[0];
  let bestScore =
    Math.abs(rectCenterX(best.rect) - curCenterX) +
    Math.abs(rectCenterY(best.rect) - curCenterY) * 2.5;

  for (let i = 1; i < pool.length; i++) {
    const cand = pool[i];
    const score =
      Math.abs(rectCenterX(cand.rect) - curCenterX) +
      Math.abs(rectCenterY(cand.rect) - curCenterY) * 2.5;
    if (score < bestScore) {
      best = cand;
      bestScore = score;
    }
  }
  return best;
}

export function moveTvFocusDirection(
  direction: 'up' | 'down' | 'left' | 'right',
  options?: { isRepeat?: boolean }
): boolean {
  if (typeof document === 'undefined') return false;

  const isVertical = direction === 'up' || direction === 'down';
  if (isVertical) {
    const syntheticKey = direction === 'down' ? 'ArrowDown' : 'ArrowUp';
    const fakeEvent = {
      key: syntheticKey,
      repeat: Boolean(options?.isRepeat),
      defaultPrevented: false,
      altKey: false,
      ctrlKey: false,
      metaKey: false,
      preventDefault: () => {},
    } as unknown as KeyboardEvent;
    return handleTvVerticalKeyDown(fakeEvent);
  }

  const activeEl = document.activeElement instanceof HTMLElement ? document.activeElement : null;
  if (isEditableOrRangeElement(activeEl)) return false;

  const scopeRoot: ParentNode =
    activeEl?.closest('[role="dialog"], [aria-modal="true"]') ?? document;
  const rawList = Array.from(
    scopeRoot.querySelectorAll<HTMLElement>(
      'button, a[href], input:not([type="hidden"]), select, textarea, [tabindex]:not([tabindex="-1"])'
    )
  );
  const candidates: Array<VerticalNavCandidate<HTMLElement>> = [];
  for (const el of rawList) {
    if (!isVisibleFocusable(el)) continue;
    const r = el.getBoundingClientRect();
    candidates.push({
      item: el,
      rect: {
        top: r.top,
        bottom: r.bottom,
        left: r.left,
        right: r.right,
        width: r.width,
        height: r.height,
      },
    });
  }

  const currentCandidate =
    activeEl && activeEl !== document.body
      ? candidates.find((c) => c.item === activeEl) || null
      : null;
  const dir: 1 | -1 = direction === 'right' ? 1 : -1;
  const target = findBestHorizontalNavigationTarget(
    currentCandidate?.rect ?? null,
    candidates,
    dir
  );
  if (!target) return false;

  target.item.focus({ preventScroll: true });
  try {
    target.item.scrollIntoView({ behavior: 'auto', block: 'nearest', inline: 'center' });
  } catch {
    // Ignore unsupported scrollIntoView options
  }
  return true;
}

