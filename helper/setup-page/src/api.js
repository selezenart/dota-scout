// Talks to the helper that served this page. The per-run token comes from the page itself.
export const readSetupToken = doc => doc.querySelector('meta[name="captains-setup-token"]')?.getAttribute('content') || '';

export function createApi({token, fetchImpl = (...args) => globalThis.fetch(...args)}) {
  const headers = {'X-Setup-Token': token};
  async function read(response) {
    let body = null;
    try { body = await response.json(); } catch { /* not JSON */ }
    if (!response.ok) throw Object.assign(new Error(body?.error || `The helper answered ${response.status}.`), {status: response.status});
    return body;
  }
  return {
    state: () => fetchImpl('/setup/state', {headers, cache: 'no-store'}).then(read),
    post: (name, body = {}) => fetchImpl(`/setup/${name}`, {
      method: 'POST',
      headers: {...headers, 'Content-Type': 'application/json'},
      body: JSON.stringify(body),
    }).then(read),
  };
}
