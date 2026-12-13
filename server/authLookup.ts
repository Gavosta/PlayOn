export function deriveUsernameFromDisplayName(
  displayName: string,
  existingUsernames: Iterable<string> = []
): string {
  const existingSet = new Set(
    Array.from(existingUsernames, (u) => String(u || '').trim().toLowerCase())
  );

  const normalized = displayName
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9_.-]+/g, '.')
    .replace(/^[._-]+|[._-]+$/g, '');

  let base = normalized || 'membre';
  if (base.length < 3) {
    base = `${base}_usr`.slice(0, 32);
  }
  base = base.slice(0, 26).replace(/[._-]+$/g, '') || 'membre';
  if (base.length < 3) base = 'membre';

  if (!existingSet.has(base)) {
    return base;
  }

  for (let i = 2; i < 1000; i++) {
    const suffix = `.${i}`;
    const candidate = `${base.slice(0, Math.max(3, 32 - suffix.length))}${suffix}`;
    if (!existingSet.has(candidate)) {
      return candidate;
    }
  }

  return `${base.slice(0, 20)}.${Date.now().toString(36).slice(-6)}`;
}

export function normalizeLoginText(value: string): string {
  return value
    .trim()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase();
}

export function findAuthenticatedLoginUser<
  T extends { username: string; displayName: string; salt: string; passwordHash: string },
>(
  users: T[],
  identifier: string,
  password: string,
  verifySecretFn: (password: string, salt: string, hash: string) => boolean
): T | null {
  const rawLower = identifier.trim().toLowerCase();
  if (!rawLower || !password) return null;

  const exactUsernameMatch = users.find((u) => u.username.toLowerCase() === rawLower);
  if (exactUsernameMatch) {
    return verifySecretFn(password, exactUsernameMatch.salt, exactUsernameMatch.passwordHash)
      ? exactUsernameMatch
      : null;
  }

  const displayMatches = users.filter(
    (u) => u.displayName.trim().toLowerCase() === rawLower
  );
  for (const candidate of displayMatches) {
    if (verifySecretFn(password, candidate.salt, candidate.passwordHash)) {
      return candidate;
    }
  }

  const normalizedNeedle = normalizeLoginText(identifier);
  if (normalizedNeedle) {
    const normalizedMatches = users.filter(
      (u) => normalizeLoginText(u.displayName) === normalizedNeedle
    );
    for (const candidate of normalizedMatches) {
      if (verifySecretFn(password, candidate.salt, candidate.passwordHash)) {
        return candidate;
      }
    }
  }

  return null;
}
