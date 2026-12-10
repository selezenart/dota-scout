// Shared setup: fake every external host, and record CSP violations and page errors.
import {test as base, expect} from '@playwright/test';

const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==', 'base64');

export const test = base.extend({
  page: async ({page}, use) => {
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
      // OpenDota down: the app falls back to its bundled hero list, so tests do not depend on live data.
      return route.fulfill({status: 503, contentType: 'application/json', body: '{}'});
    });
    await use(page);
  },
});

export async function cspViolations(page) {
  return page.evaluate(() => window.__csp || []);
}
export {expect};
