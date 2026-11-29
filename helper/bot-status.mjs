// What the bot account is doing, as shown on the setup page.
export const BOT_STATES = Object.freeze(['not-set-up', 'missing-dependency', 'waiting-for-dota', 'signing-in', 'connecting', 'ready', 'reconnecting', 'playing-elsewhere', 'rejected']);

// Steam sign-in tokens are JWTs; "exp" says until when this one works. No network needed.
export function tokenExpiry(token) {
  try {
    const payload = JSON.parse(Buffer.from(String(token).trim().split('.')[1], 'base64url').toString('utf8'));
    return Number.isFinite(payload?.exp) ? new Date(payload.exp * 1000) : null;
  } catch {
    return null;
  }
}
