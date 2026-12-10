// Wording and Battle Cup time fixes from the 2026-12-09 team review.
import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {nextBattleCup,cupLocalLabel} from '../web/bcup.js';
import {boardCode} from './build-board.js';
import {flush,boardWindow,stubDialogs} from './board-harness.js';

test('copy: Battle Cup start is shown in the viewer\'s own time, nothing extra for Kyiv', () => {
  const event=nextBattleCup(new Date('2026-12-10T00:00:00Z')); // Saturday 12 Dec, 20:00 Kyiv (UTC+2)
  assert.equal(event,'2026-12-12T18:00:00.000Z');
  assert.equal(cupLocalLabel(event,'Europe/Kyiv'),'');
  assert.equal(cupLocalLabel(event,'Europe/Berlin'),'Saturday 19:00 your time');
  assert.equal(cupLocalLabel(event,'America/New_York'),'Saturday 13:00 your time');
  assert.equal(cupLocalLabel(event,'Asia/Tokyo'),'Sunday 03:00 your time');
  assert.equal(cupLocalLabel(event,'Not/AZone'),'','an unknown zone falls back to Kyiv time only');
});

test('copy: the welcome Battle Cup link adds the viewer\'s local start time', async () => {
  const js=await boardCode();
  const dom=boardWindow('');const w=dom.window;
  w.fetch=async()=>{throw Error('Offline test');};w.setInterval=()=>0;stubDialogs(w);
  w.eval(js);await flush();
  const link=w.document.querySelector('.welcome-cup-link');
  assert.match(link.textContent,/Saturday 20:00 Kyiv/);
  const local=cupLocalLabel(nextBattleCup());
  if(local)assert.ok(link.textContent.includes(local),`expected "${local}" in "${link.textContent}"`);
});

test('copy: no developer jargon in user-facing text', async () => {
  const files=['web/index.html','web/setup-dialog.js','web/board-recommendations.js'];
  const text=(await Promise.all(files.map(f=>readFile(f,'utf8')))).join('\n');
  for(const phrase of ['Source &amp; connection','legacy live','Invented demonstration','Public configuration unavailable','Heuristic rankings','Matchup evidence','friend onboarding demo','Captain’s mode'])
    assert.ok(!text.includes(phrase),`still says "${phrase}"`);
});
