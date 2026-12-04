// Cloudflare Turnstile verification for public survey submissions.
// Enabled when TURNSTILE_SECRET_KEY is set. TURNSTILE_VERIFY_URL can override the
// endpoint, which the integration tests use.

const DEFAULT_VERIFY_URL = 'https://challenges.cloudflare.com/turnstile/v0/siteverify';

export function turnstileEnabled() {
  return Boolean(process.env.TURNSTILE_SECRET_KEY);
}

// Returns true only if Cloudflare confirms the token. Any network error counts as a failure.
export async function verifyTurnstile(token, ip) {
  if (!token || typeof token !== 'string') return false;
  const url = process.env.TURNSTILE_VERIFY_URL || DEFAULT_VERIFY_URL;
  const body = new URLSearchParams({
    secret: process.env.TURNSTILE_SECRET_KEY,
    response: token,
    ...(ip ? { remoteip: ip } : {}),
  });
  try {
    const res = await fetch(url, { method: 'POST', body });
    if (!res.ok) return false;
    const data = await res.json();
    return data.success === true;
  } catch {
    return false;
  }
}
