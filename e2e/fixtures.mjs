// Shared setup: fake every external host, and record CSP violations and page errors.
import {test as base, expect} from '@playwright/test';

const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==', 'base64');

/** Records CSP violations and page errors, and fakes every non-local host (503, hero images as 1px PNG). */
export async function prepare(page) {
  const problems = [];
  page.problems = problems;
  await page.addInitScript(() => {
    window.__csp = [];
    document.addEventListener('securitypolicyviolation', e => window.__csp.push(e.violatedDirective + ' ' + e.blockedURI));
  });
  page.on('pageerror', error => problems.push('pageerror: ' + error.message));
  await page.route(url => !/^http:\/\/127\.0\.0\.1:4400\//.test(url.href), route => {
    const url = new URL(route.request().url());
    if (url.host === 'cdn.cloudflare.steamstatic.com') return route.fulfill({status: 200, contentType: 'image/png', body: PNG});
    // OpenDota (and anything else) down: the app falls back to its bundled hero list.
    return route.fulfill({status: 503, contentType: 'application/json', body: '{}'});
  });
  return page;
}

export const test = base.extend({
  page: async ({page}, use) => { await use(await prepare(page)); },
});

export async function cspViolations(page) {
  return page.evaluate(() => window.__csp || []);
}
export {expect};
