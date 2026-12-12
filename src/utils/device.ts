export function isIOSDevice(
  userAgent: string,
  platform: string,
  maxTouchPoints: number,
  nativePlatform?: string | null
): boolean {
  const isIPadOS = platform === 'MacIntel' && maxTouchPoints > 1;
  return nativePlatform === 'ios' || /iPhone|iPad|iPod/i.test(userAgent) || isIPadOS;
}

export function isMacDesktopDevice(
  userAgent: string,
  platform: string,
  maxTouchPoints: number
): boolean {
  return (
    /Macintosh|Mac OS X/i.test(userAgent) &&
    !isIOSDevice(userAgent, platform, maxTouchPoints)
  );
}

export function getAndroidDeviceName(userAgent: string): string {
  const model = /\bSM-[A-Z0-9]+\b/i.exec(userAgent)?.[0].toUpperCase();
  if (!model) return 'Android Mobile / APK';
  if (/^SM-S928[A-Z0-9]*$/.test(model)) return `Samsung Galaxy S24 Ultra (${model})`;
  return `Samsung · ${model}`;
}
