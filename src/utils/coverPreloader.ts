const MAX_TRACKED_URLS = 400;

interface NetworkInfoLike {
  saveData?: boolean;
  effectiveType?: string;
}

function getPreloadBudget(): { maxConcurrent: number; maxBackground: number } {
  if (typeof navigator === 'undefined') {
    return { maxConcurrent: 3, maxBackground: 4 };
  }
  const conn = (navigator as Navigator & { connection?: NetworkInfoLike }).connection;
  if (conn?.saveData) {
    return { maxConcurrent: 2, maxBackground: 0 };
  }
  const ua = navigator.userAgent || '';
  const slowConn = conn?.effectiveType === '2g' || conn?.effectiveType === 'slow-2g';
  const lowMem = ((navigator as Navigator & { deviceMemory?: number }).deviceMemory ?? 4) <= 2;
  const isFireTv = /PlayOnFireTV|AFT[A-Z0-9]+|FireTV|Silk/i.test(ua);
  const isMobileUa = /Android|iPhone|iPad|iPod|Mobile/i.test(ua);
  if (slowConn || lowMem || isFireTv) {
    return { maxConcurrent: 2, maxBackground: 0 };
  }
  if (isMobileUa) {
    return { maxConcurrent: 2, maxBackground: 2 };
  }
  return { maxConcurrent: 3, maxBackground: 4 };
}

const MAX_HIGH_PRIORITY_QUEUE = 12;
const decodedCoverUrls = new Set<string>();
const attemptedCoverUrls = new Set<string>();
const inFlightPreloads = new Map<string, Promise<void>>();

let activePreloads = 0;
const highPriorityQueue: string[] = [];
const backgroundQueue: string[] = [];
const queuedSet = new Set<string>();
let idlePumpScheduled = false;

function addBounded(set: Set<string>, value: string): void {
  if (set.has(value)) return;
  if (set.size >= MAX_TRACKED_URLS) {
    const first = set.values().next().value;
    if (first) set.delete(first);
  }
  set.add(value);
}

export function isCoverDecoded(url?: string | null): boolean {
  if (!url) return false;
  return decodedCoverUrls.has(url);
}

export function markCoverDecoded(url?: string | null): void {
  if (!url) return;
  addBounded(decodedCoverUrls, url);
  addBounded(attemptedCoverUrls, url);
}

function loadAndDecodeImage(url: string): Promise<void> {
  if (typeof window === 'undefined' || typeof Image === 'undefined') {
    return Promise.resolve();
  }
  if (decodedCoverUrls.has(url) || attemptedCoverUrls.has(url)) {
    return Promise.resolve();
  }
  const existing = inFlightPreloads.get(url);
  if (existing) return existing;

  const job = new Promise<void>((resolve) => {
    const img = new Image();
    img.decoding = 'async';
    img.referrerPolicy = 'no-referrer';
    let settled = false;

    const finish = (success: boolean) => {
      if (settled) return;
      settled = true;
      addBounded(attemptedCoverUrls, url);
      if (success) {
        addBounded(decodedCoverUrls, url);
      }
      resolve();
    };

    const timeout = window.setTimeout(() => finish(false), 8000);

    img.onload = () => {
      window.clearTimeout(timeout);
      if (typeof img.decode === 'function') {
        img
          .decode()
          .then(() => finish(true))
          .catch(() => finish(true));
      } else {
        finish(true);
      }
    };

    img.onerror = () => {
      window.clearTimeout(timeout);
      finish(false);
    };

    img.src = url;
  }).finally(() => {
    inFlightPreloads.delete(url);
  });

  inFlightPreloads.set(url, job);
  return job;
}

function scheduleBackgroundPump(): void {
  if (idlePumpScheduled || typeof window === 'undefined') return;
  if (backgroundQueue.length === 0) return;
  idlePumpScheduled = true;

  const run = () => {
    idlePumpScheduled = false;
    pumpPreloadQueues();
  };

  const ric = (window as unknown as {
    requestIdleCallback?: (cb: () => void, opts?: { timeout: number }) => number;
  }).requestIdleCallback;

  if (typeof ric === 'function') {
    ric(run, { timeout: 900 });
  } else {
    window.setTimeout(run, 350);
  }
}

function pumpPreloadQueues(): void {
  if (typeof window === 'undefined') return;
  const { maxConcurrent } = getPreloadBudget();

  while (activePreloads < maxConcurrent) {
    let nextUrl: string | undefined;
    if (highPriorityQueue.length > 0) {
      nextUrl = highPriorityQueue.shift();
    } else if (backgroundQueue.length > 0) {
      // Keep 1 slot free for urgent visible / high-priority requests
      if (activePreloads >= Math.max(1, maxConcurrent - 1)) break;
      nextUrl = backgroundQueue.shift();
    }

    if (!nextUrl) break;
    queuedSet.delete(nextUrl);

    if (decodedCoverUrls.has(nextUrl) || attemptedCoverUrls.has(nextUrl)) {
      continue;
    }

    activePreloads += 1;
    void loadAndDecodeImage(nextUrl).finally(() => {
      activePreloads = Math.max(0, activePreloads - 1);
      if (highPriorityQueue.length > 0) {
        window.setTimeout(pumpPreloadQueues, 0);
      } else if (backgroundQueue.length > 0) {
        scheduleBackgroundPump();
      }
    });
  }

  if (backgroundQueue.length > 0 && activePreloads < Math.max(1, maxConcurrent - 1)) {
    scheduleBackgroundPump();
  }
}

export function warmImmediateCoverUrls(urls: string[]): void {
  if (typeof window === 'undefined' || urls.length === 0) return;
  const batch = urls.slice(0, 8);
  for (let i = batch.length - 1; i >= 0; i--) {
    const url = (batch[i] || '').trim();
    if (!url || decodedCoverUrls.has(url) || attemptedCoverUrls.has(url) || queuedSet.has(url)) {
      continue;
    }
    if (highPriorityQueue.length >= MAX_HIGH_PRIORITY_QUEUE) {
      const dropped = highPriorityQueue.pop();
      if (dropped) queuedSet.delete(dropped);
    }
    queuedSet.add(url);
    highPriorityQueue.unshift(url);
  }
  pumpPreloadQueues();
}

export function warmCoverUrls(urls: string[], priorityBatch = 8): void {
  if (typeof window === 'undefined' || urls.length === 0) return;
  const { maxBackground } = getPreloadBudget();
  const cappedPriority = maxBackground === 0 ? Math.min(priorityBatch, 4) : Math.min(priorityBatch, 8);

  let addedHigh = 0;
  let addedBg = 0;

  for (const raw of urls) {
    const url = (raw || '').trim();
    if (!url || decodedCoverUrls.has(url) || attemptedCoverUrls.has(url) || queuedSet.has(url)) {
      continue;
    }
    if (addedHigh < cappedPriority && highPriorityQueue.length < MAX_HIGH_PRIORITY_QUEUE) {
      queuedSet.add(url);
      highPriorityQueue.push(url);
      addedHigh += 1;
    } else if (backgroundQueue.length + addedBg < maxBackground) {
      queuedSet.add(url);
      backgroundQueue.push(url);
      addedBg += 1;
    } else {
      break;
    }
  }

  pumpPreloadQueues();
}
