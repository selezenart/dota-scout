// Turns helper state into short, plain sentences for the setup page.
export const RELEASES_PAGE = 'https://github.com/selezenart/dota-scout/releases/';
const DAY = 86400000;
const dateFormat = new Intl.DateTimeFormat('en-GB', {day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC'});

export const releaseLink = url => (typeof url === 'string' && url.startsWith(RELEASES_PAGE) ? url : RELEASES_PAGE);

export function formatDate(iso) {
  const time = typeof iso === 'string' ? Date.parse(iso) : NaN;
  return Number.isFinite(time) ? dateFormat.format(time) : null;
}

const STATES = {
  'not-set-up': {tone: 'bad', text: 'Not set up', detail: 'Sign in the separate bot account below.'},
  'missing-dependency': {tone: 'bad', text: 'Missing a helper file', detail: 'Reinstall the helper, or run npm ci --ignore-scripts in the helper folder.'},
  'waiting-for-dota': {tone: 'ok', text: 'Signed out, waiting for Dota', detail: null},
  'signing-in': {tone: 'wait', text: 'Signing in…', detail: null},
  connecting: {tone: 'wait', text: 'Connecting to Dota…', detail: null},
  ready: {tone: 'ok', text: 'Ready', detail: null},
  reconnecting: {tone: 'wait', text: 'Reconnecting…', detail: null},
  'playing-elsewhere': {tone: 'warn', text: 'Bot account is playing on another device', detail: 'The lineup lookup waits until that stops.'},
};
const TOKEN_REASONS = new Set(['AccessDenied', 'Expired', 'Revoked', 'InvalidPassword', 'InvalidSignature', 'AccountLogonDenied']);

function rejected(reason) {
  if (TOKEN_REASONS.has(reason)) return {tone: 'bad', text: 'Sign-in expired or revoked', detail: 'Sign the bot in again below.'};
  if (reason === 'LoggedInElsewhere') return {tone: 'bad', text: 'Signed in somewhere else', detail: 'The bot account was used on another device. Sign in again below.'};
  return {tone: 'bad', text: 'Steam refused the sign-in', detail: `Steam said: ${String(reason || 'unknown')}. Try Check now, or sign in again below.`};
}

export function botSummary(bot, now = Date.now()) {
  if (bot?.state === 'rejected') return rejected(bot.reason);
  const base = bot && Object.hasOwn(STATES, bot.state) ? STATES[bot.state] : null;
  if (!base) return {tone: 'bad', text: 'Unknown', detail: null};
  const expires = Date.parse(bot.tokenExpiresAt ?? '');
  if (!Number.isFinite(expires) || ['not-set-up', 'missing-dependency'].includes(bot.state)) return {...base};
  if (expires - now <= 14 * DAY) return {tone: 'warn', text: base.text, detail: `Sign-in expires on ${formatDate(bot.tokenExpiresAt)}. Sign in again before then.`};
  return {...base, detail: base.detail ?? `Sign-in valid until ${formatDate(bot.tokenExpiresAt)}.`};
}

export const logSummary = log => (log?.found
  ? {tone: 'ok', text: 'Found', detail: null}
  : {tone: 'bad', text: 'Not found', detail: 'In Steam: Dota 2 → Properties → Launch options, add -condebug, then restart Dota.'});

export function dotaSummary(running) {
  if (running === true) return {tone: 'ok', text: 'Running', detail: null};
  if (running === false) return {tone: 'wait', text: 'Not running', detail: 'The bot signs in when Dota starts.'};
  return {tone: 'wait', text: 'Unknown', detail: null};
}

export function boardSummary(boardSeenAt, now = Date.now()) {
  const seen = Date.parse(boardSeenAt ?? '');
  return Number.isFinite(seen) && now - seen <= 60000
    ? {tone: 'ok', text: 'Connected', detail: null}
    : {tone: 'wait', text: 'Not connected', detail: 'On the board, choose Setup → Enemy scouting → Detect live lineup.'};
}
