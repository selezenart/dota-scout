// A hero portrait that fails to load is retried before the tile falls back to the hero's name.
// Pages request 100+ portraits from the Steam CDN at once; a few transient failures were
// leaving tiles as text for the whole session.
import test from 'node:test';
import assert from 'node:assert/strict';
import {JSDOM} from 'jsdom';

import {readFile} from 'node:fs/promises';
import {retryImage} from '../web/hero-image.js';

const dom=new JSDOM('');
const URL_='https://cdn.cloudflare.steamstatic.com/apps/dota2/images/dota_react/heroes/antimage.png';
const portrait=(id,{onGiveUp}={})=>{const img=dom.window.document.createElement('img');img.src=URL_;retryImage(img,onGiveUp);return img;};

test('hero image: retried twice with backoff, then gives up once', t => {
 t.mock.timers.enable({apis:['setTimeout']});
 let gaveUp=0;
 const img=portrait(1,{onGiveUp:()=>gaveUp++});
 const first=img.getAttribute('src');
 assert.match(first,/antimage\.png$/);
 img.onerror();
 assert.equal(img.getAttribute('src'),first,'waits before retrying');
 t.mock.timers.tick(1000);
 assert.match(img.getAttribute('src'),/antimage\.png\?retry=1$/);
 img.onerror();t.mock.timers.tick(3000);
 assert.match(img.getAttribute('src'),/antimage\.png\?retry=2$/);
 assert.equal(gaveUp,0);
 img.onerror();
 assert.equal(gaveUp,1,'falls back after the last retry');
 img.onerror?.();
 assert.equal(gaveUp,1,'gives up only once');
});

test('hero image: a successful retry never falls back', t => {
 t.mock.timers.enable({apis:['setTimeout']});
 let gaveUp=0;
 const img=portrait(1,{onGiveUp:()=>gaveUp++});
 img.onerror();t.mock.timers.tick(1000);
 img.onload?.();
 assert.equal(gaveUp,0);
 assert.match(img.getAttribute('src'),/retry=1$/);
});

test('hero image: portraits without a fallback handler still retry', t => {
 t.mock.timers.enable({apis:['setTimeout']});
 const img=portrait(1);
 img.onerror();t.mock.timers.tick(1000);
 assert.match(img.getAttribute('src'),/retry=1$/);
});

test('hero image: board portraits use the retry, and tiles fall back only when it gives up', async () => {
 const data=await readFile('web/draft-data.js','utf8'),board=await readFile('web/board-heroes.js','utf8');
 assert.match(data,/retryImage\(img,onGiveUp\)/);
 assert.match(board,/portrait\(hero\.id,\{onGiveUp:\(\)=>tile\.classList\.add\('is-image-missing'\)\}\)/);
 assert.doesNotMatch(board,/image\.onerror=/);
});

test('hero tile: the portrait fills the whole tile, no empty strip underneath', async () => {
 const war=await readFile('web/war-room.css','utf8');
 // Older styles.css rules (#draft-view .hero-grid > .hero-tile img {height:auto; aspect-ratio:3/2})
 // are more specific than a plain "#draft-view .hero-tile img", so the fill rule must match them.
 const rule=war.match(/#draft-view \.hero-grid>\.hero-tile img\{([^}]*)\}/);
 assert.ok(rule,'fill rule uses the same specificity as the older rules');
 assert.match(rule[1],/height:100%/);
 assert.match(rule[1],/aspect-ratio:auto/);
});

