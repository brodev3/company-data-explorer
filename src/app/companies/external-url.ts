const ALLOWED_PROTOCOLS = new Set(['http:', 'https:']);

export function getSafeExternalUrl(value: string | null): string | null {
  if (value === null) {
    return null;
  }

  const candidate = value.trim();
  if (!/^https?:\/\//i.test(candidate)) {
    return null;
  }

  try {
    const url = new URL(candidate);

    if (
      !ALLOWED_PROTOCOLS.has(url.protocol) ||
      url.hostname === '' ||
      url.username !== '' ||
      url.password !== ''
    ) {
      return null;
    }

    return url.href;
  } catch {
    return null;
  }
}
