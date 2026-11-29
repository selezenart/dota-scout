// Asks GitHub once a day whether a newer helper was released. Anonymous; silent on failure.
export const RELEASES_API = 'https://api.github.com/repos/selezenart/dota-scout/releases/latest';
export const RELEASES_PAGE = 'https://github.com/selezenart/dota-scout/releases/';

export function parseVersion(text) {
  const match = /^(?:helper-v)?(\d{1,4})\.(\d{1,4})\.(\d{1,4})$/.exec(String(text ?? '').trim());
  return match ? match.slice(1).map(Number) : null;
}

export function isNewer(candidate, current) {
  const a = parseVersion(candidate), b = parseVersion(current);
  if (!a || !b) return false;
  for (let i = 0; i < 3; i++) if (a[i] !== b[i]) return a[i] > b[i];
  return false;
}

export function createUpdateCheck({currentVersion, fetchImpl = fetch, now = Date.now, intervalMs = 86400000, retryMs = 3600000}) {
  let latest = null, url = null, nextAt = 0, pending = null;
  async function ask() {
    try {
      const response = await fetchImpl(RELEASES_API, {headers: {Accept: 'application/vnd.github+json', 'User-Agent': 'captains-draft-helper'}, signal: AbortSignal.timeout(10000)});
      if (!response.ok) throw new Error(`HTTP ${response.status}`);
      const body = await response.json();
      const tag = typeof body?.tag_name === 'string' ? body.tag_name : '';
      const version = tag.startsWith('helper-v') ? parseVersion(tag) : null;
      const link = typeof body?.html_url === 'string' && body.html_url.startsWith(RELEASES_PAGE) ? body.html_url : null;
      if (!version || !link) throw new Error('not a helper release');
      latest = version.join('.'); url = link; nextAt = now() + intervalMs;
    } catch {
      nextAt = now() + retryMs;
    }
  }
  return {
    async check() {
      if (pending) return pending;
      if (now() < nextAt) return;
      pending = ask().finally(() => { pending = null; });
      return pending;
    },
    available: () => (latest && isNewer(latest, currentVersion) ? {version: latest, url} : null),
  };
}
