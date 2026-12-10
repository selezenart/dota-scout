// Accessibility fixes from the 2026-12-09 team review.
import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {JSDOM} from 'jsdom';
import {createWelcome} from '../web/welcome.js';
import {boardCode} from './build-board.js';
import {flush,boardWindow,stubDialogs} from './board-harness.js';

test('a11y: a failed sign-in marks the fields invalid, links the message and focuses the password', async () => {
 const dom=new JSDOM('<div id="welcome-auth"></div>',{url:'https://board.example/'});
 for(const key of ['document','location','history','sessionStorage'])globalThis[key]=dom.window[key];
 try{
  const welcome=createWelcome({getBackend:()=>({signIn:async()=>{throw Error('Invalid login credentials');}}),googleEnabled:()=>false});
  welcome.form('signin');
  const form=document.querySelector('#welcome-auth form'),email=form.querySelector('[type=email]'),password=form.querySelector('[type=password]');
  email.value='friend@example.com';password.value='password123';
  await form.onsubmit({preventDefault(){}});
  const message=form.querySelector('.auth-message');
  assert.match(message.textContent,/Invalid login/);
  for(const input of [email,password]){
   assert.equal(input.getAttribute('aria-invalid'),'true');
   assert.ok(message.id&&input.getAttribute('aria-describedby')?.split(' ').includes(message.id),'error is linked to the field');
   assert.equal(input.disabled,false);
  }
  assert.equal(document.activeElement,password,'focus returns to the password field');
 }finally{for(const key of ['document','location','history','sessionStorage'])delete globalThis[key];}
});

test('a11y: hero search announces the highlighted hero and skips hidden heroes with Tab; Mac shows ⌘', async () => {
 const js=await boardCode();
 const dom=boardWindow('?demo');const w=dom.window;
 Object.defineProperty(w.navigator,'platform',{value:'MacIntel',configurable:true});
 w.fetch=async()=>{throw Error('Offline test');};w.setInterval=()=>0;w.confirm=()=>true;stubDialogs(w);
 w.eval(js);await flush();
 const q=id=>w.document.getElementById(id);
 const search=q('hero-search');search.value='axe';search.dispatchEvent(new w.Event('input'));await flush();
 const misses=[...q('hero-groups').querySelectorAll('.hero-tile.is-search-miss')];
 assert.ok(misses.length>50);
 assert.ok(misses.every(tile=>tile.tabIndex===-1),'search misses are out of the Tab order');
 assert.ok([...q('hero-groups').querySelectorAll('.hero-tile:not(.is-search-miss)')].every(tile=>tile.tabIndex===0));
 assert.equal(search.hasAttribute('aria-activedescendant'),false,'no activedescendant on a plain text input');
 const live=q('hero-search-status');
 assert.ok(live&&live.getAttribute('aria-live')==='polite');
 assert.match(live.textContent,/Axe/);
 search.value='';search.dispatchEvent(new w.Event('input'));await flush();
 assert.ok([...q('hero-groups').querySelectorAll('.hero-tile')].every(tile=>tile.tabIndex===0));
 assert.equal(q('undo').querySelector('kbd').textContent.replace(/\s/g,''),'⌘Z');
});

test('a11y: readable badges, visible off-pool heroes, touch-size rows, no keyboard hints on touch', async () => {
 const styles=await readFile('web/styles.css','utf8'),war=await readFile('web/war-room.css','utf8');
 const badge=+styles.match(/--text-badge:\s*([\d.]+)rem/)[1];
 assert.ok(badge>=0.6875,'badge text at least 11px');
 const dim=+war.match(/#draft-view \.hero-tile\.is-player-dim\{opacity:([\d.]+)\}/)[1];
 assert.ok(dim>=0.4,'off-pool heroes stay visible');
 const coarse=[...(styles+war).matchAll(/@media\s*\(pointer:\s*coarse\)\s*\{([\s\S]*?)\n\}/g)].map(m=>m[1]).join('\n');
 assert.match(coarse,/\.search-help[^{]*\{[^}]*display:\s*none/);
 assert.match(coarse,/kbd[^{]*\{[^}]*display:\s*none/);
 assert.match(coarse,/\.tree-row[^{]*\{[^}]*min-height:\s*(3[2-9]|4\d)px/);
 assert.match(coarse,/\.position-auto[^{]*\{[^}]*min-height:\s*(3[2-9]|4\d)px/);
});

test('a11y: profile extras put space between each label and its field, so the focus ring never covers the label', async () => {
 const styles=await readFile('web/styles.css','utf8');
 // "#profile-content label {display:block}" outranks class-only rules, so the fix must use the same id.
 const rule=styles.match(/#profile-content \.profile-extras label\s*\{([^}]*)\}/);
 assert.ok(rule,'rule with #profile-content specificity');
 assert.match(rule[1],/display:\s*grid/);
 const gap=+(rule[1].match(/gap:\s*(\d+)px/)||[])[1];
 assert.ok(gap>=8,'at least 8px: 2px ring + 3px offset + clear space');
});

test('header: nav labels stay on one line, and draft-only controls show on the Draft page only', async () => {
 const styles=await readFile('web/styles.css','utf8');
 assert.match(styles,/#app-shell \.primary-nav button\s*\{[^}]*white-space:\s*nowrap/,'Draft / Team / Battle Cup never wrap');
 assert.match(styles,/#app-shell \.primary-nav\s*\{[^}]*flex-shrink:\s*0/,'the nav does not get squeezed');
 // Copy link, the session code and Drafter seat belong to a draft: hidden on Team and Battle Cup.
 assert.match(styles,/#app-shell:is\(\[data-workspace=cup\],\s*\[data-workspace=team\]\) :is\(#drafter-seat, \.session-code-wrap\)\s*\{\s*display:\s*none/);
 const html=await readFile('web/index.html','utf8');
 assert.equal((html.match(/aria-controls="session-dialog"/g)||[]).length,2,'only Setup and the connection badge open the Setup dialog');
});

test('setup dialog: one divider, under the tabs', async () => {
 const styles=await readFile('web/styles.css','utf8');
 assert.match(styles,/#session-dialog \.dialog-heading\s*\{[^}]*border-bottom:\s*0/);
 assert.match(styles,/\.setup-tabs\s*\{[^}]*border-bottom:\s*1px solid var\(--line\)/);
});

