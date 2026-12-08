import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import {boardCode} from './build-board.js';
import {BACKEND_STUB,dataStub,flush,openBoard} from './board-harness.js';
import {HELPER_GUIDE_URL,LOCAL_HELPER_ORIGIN} from '../web/constants.js';

const code=await boardCode({'/web/backend.js':BACKEND_STUB,'/web/data.js':dataStub()});

// Open the setup dialog and start live detection while the helper is unreachable.
async function detect(statusReply,{statusFetch,script}={}){
 const requests=[],signals=[],retries=[];
 let rosterCalls=0;
 const fetch=async(url,options)=>{
  requests.push(String(url));
  if(String(url)===LOCAL_HELPER_ORIGIN+'/status'){
   signals.push(options?.signal);
   if(statusFetch)return statusFetch(options);
   if(statusReply===undefined)throw new TypeError('offline');
   return {ok:true,json:async()=>statusReply};
  }
  if(script&&String(url)===LOCAL_HELPER_ORIGIN+'/live-roster'){ // script: 'ok' answers, anything else (and past the end) is unreachable
   if(script[rosterCalls++]==='ok')return {ok:true,json:async()=>({status:'waiting',message:'Waiting for a live match.'})};
   throw new TypeError('offline');
  }
  if(String(url).startsWith(LOCAL_HELPER_ORIGIN))throw new TypeError('offline');
  return {ok:true,json:async()=>({})};
 };
 const h=await openBoard(code,{query:'?practice',fetch,beforeRun:w=>{
  const real=w.setTimeout.bind(w);
  w.setTimeout=(fn,ms,...rest)=>ms===5000?retries.push(fn):real(fn,ms,...rest); // hold the 5 s retry so tests fire it by hand
 }});
 h.q('setup-button').click();await flush();
 const control=h.button('Detect live lineup');
 assert.ok(control,'detect control exists');
 control.click();await flush(10);
 const status=control.parentElement.querySelector('[role=status]');
 const retryNow=async()=>{retries.shift()();await flush(10);};
 return {...h,requests,signals,retries,retryNow,status,control};
}
const rosterCalls=requests=>requests.filter(url=>url===LOCAL_HELPER_ORIGIN+'/live-roster').length;
const statusEl=h=>h.control.parentElement.querySelector('[role=status]');
const statusCalls=requests=>requests.filter(url=>url===LOCAL_HELPER_ORIGIN+'/status').length;

test('an unreachable helper shows Helper not running with safe setup links',async()=>{
 const h=await detect();try{
  assert.match(h.status.textContent,/Helper not running\./);
  const [guide,setup]=[...h.status.querySelectorAll('a')];
  assert.equal(h.status.querySelectorAll('a').length,2);
  assert.equal(guide.textContent,'Get the helper');assert.equal(guide.getAttribute('href'),HELPER_GUIDE_URL);
  assert.equal(setup.textContent,'Open helper setup');assert.equal(setup.getAttribute('href'),LOCAL_HELPER_ORIGIN+'/');
  for(const a of [guide,setup]){assert.equal(a.getAttribute('target'),'_blank');assert.equal(a.getAttribute('rel'),'noopener noreferrer');}
 }finally{h.dom.window.close();}
});

test('a helper update reported by /status is announced',async()=>{
 const h=await detect({update:'0.3.0'});try{
  assert.match(h.status.textContent,/Helper update available \(version 0\.3\.0\)\./);
 }finally{h.dom.window.close();}
});

test('/status is requested once per watch and a non-version update is ignored',async()=>{
 const h=await detect({update:'<img src=x>'},{script:['ok']});try{
  h.control.click();await flush();h.control.click();await flush(10); // stop, then start a second watch
  assert.equal(statusCalls(h.requests),2,'one /status per watch start');
  assert.doesNotMatch(h.status.textContent,/update available/);
  assert.equal(h.status.querySelector('img'),null);
 }finally{h.dom.window.close();}
});

test('the first failed roster check stops the watch with a red alert and no retry',async()=>{
 const h=await detect({update:'0.3.0'});try{
  assert.equal(h.retries.length,0,'no 5 s retry scheduled');
  assert.equal(h.control.textContent,'Detect live lineup');
  const alert=h.status.querySelector('.helper-alert');
  assert.ok(alert,'alert element inside the status');
  assert.match(alert.textContent,/Helper not running/);
  assert.match(h.status.textContent,/Start the helper on this computer, then try again\./);
  assert.doesNotMatch(h.status.textContent,/Retrying/);
  assert.match(h.status.textContent,/Helper update available \(version 0\.3\.0\)\./);
  assert.equal(statusCalls(h.requests),1);
  assert.equal(rosterCalls(h.requests),1);
 }finally{h.dom.window.close();}
});

test('a non-OK roster answer on the first check also stops with the alert',async()=>{
 const requests=[],retries=[];
 const fetch=async url=>{requests.push(String(url));if(String(url).endsWith('/live-roster'))return {ok:false,json:async()=>({})};if(String(url).startsWith(LOCAL_HELPER_ORIGIN))throw new TypeError('offline');return {ok:true,json:async()=>({})};};
 const h=await openBoard(code,{query:'?practice',fetch,beforeRun:w=>{const real=w.setTimeout.bind(w);w.setTimeout=(fn,ms,...r)=>ms===5000?retries.push(fn):real(fn,ms,...r);}});
 try{
  h.q('setup-button').click();await flush();
  const control=h.button('Detect live lineup');control.click();await flush(10);
  const status=control.parentElement.querySelector('[role=status]');
  assert.equal(retries.length,0);
  assert.ok(status.querySelector('.helper-alert'));
  assert.equal(control.textContent,'Detect live lineup');
 }finally{h.dom.window.close();}
});

test('clicking Detect live lineup again runs one fresh check and alerts again',async()=>{
 const h=await detect();try{
  assert.equal(rosterCalls(h.requests),1);
  h.control.click();await flush(10);
  assert.equal(rosterCalls(h.requests),2,'exactly one new roster request');
  assert.equal(h.retries.length,0);
  assert.ok(statusEl(h).querySelector('.helper-alert'));
  assert.equal(h.control.textContent,'Detect live lineup');
 }finally{h.dom.window.close();}
});

test('losing a helper that answered retries twice, then stops on the third miss',async()=>{
 const h=await detect(undefined,{script:['ok']});try{
  assert.match(statusEl(h).textContent,/Waiting for a live match\./);
  await h.retryNow();
  assert.match(statusEl(h).textContent,/Lost contact with the helper\. Retrying…/);
  assert.equal(statusEl(h).querySelector('.helper-alert'),null);
  await h.retryNow();
  assert.match(statusEl(h).textContent,/Lost contact with the helper\. Retrying…/);
  assert.equal(statusEl(h).querySelector('.helper-alert'),null);
  assert.equal(h.retries.length,1,'still retrying');
  await h.retryNow();
  assert.ok(statusEl(h).querySelector('.helper-alert'),'third consecutive miss alerts');
  assert.doesNotMatch(statusEl(h).textContent,/Retrying/);
  assert.equal(h.retries.length,0);
  assert.equal(h.control.textContent,'Detect live lineup');
  assert.equal(statusCalls(h.requests),1,'/status stays once per watch');
 }finally{h.dom.window.close();}
});

test('a successful answer resets the consecutive miss count',async()=>{
 const h=await detect(undefined,{script:['ok','x','x','ok','x','x']});try{
  await h.retryNow();await h.retryNow(); // two misses
  await h.retryNow(); // answer resets
  assert.match(statusEl(h).textContent,/Waiting for a live match\./);
  await h.retryNow();await h.retryNow(); // two misses again
  assert.equal(statusEl(h).querySelector('.helper-alert'),null);
  assert.match(statusEl(h).textContent,/Lost contact/);
  assert.equal(h.retries.length,1);
  await h.retryNow(); // third consecutive
  assert.ok(statusEl(h).querySelector('.helper-alert'));
  assert.equal(h.retries.length,0);
 }finally{h.dom.window.close();}
});

test('a stale /status from an earlier watch does not touch the newer alert',async()=>{
 const releases=[];
 const h=await detect(undefined,{statusFetch:()=>new Promise(resolve=>releases.push(resolve))});try{
  assert.ok(statusEl(h).querySelector('.helper-alert'),'watch A alerted');
  h.control.click();await flush(10); // watch B
  assert.equal(releases.length,2,'both watches hold a /status');
  const alert=statusEl(h).querySelector('.helper-alert');
  assert.ok(alert,'watch B alerted');
  releases[0]({ok:true,json:async()=>({update:'1.2.3'})});await flush(10);
  assert.doesNotMatch(statusEl(h).textContent,/update available/);
  assert.equal(statusEl(h).querySelector('.helper-alert'),alert,'alert not re-rendered');
 }finally{h.dom.window.close();}
});

test('a late /status after a manual stop leaves the stopped text alone',async()=>{
 let release;
 const h=await detect(undefined,{script:['ok'],statusFetch:()=>new Promise(resolve=>{release=resolve;})});try{
  h.control.click();await flush(10);
  assert.equal(statusEl(h).textContent,'Live detection stopped.');
  release({ok:true,json:async()=>({update:'1.2.3'})});await flush(10);
  assert.equal(statusEl(h).textContent,'Live detection stopped.');
 }finally{h.dom.window.close();}
});

test('a repeated miss does not rewrite the status',async()=>{
 const h=await detect(undefined,{script:['ok','x','x']});try{
  await h.retryNow();
  const node=statusEl(h).firstChild;
  assert.match(statusEl(h).textContent,/Lost contact/);
  await h.retryNow();
  assert.equal(statusEl(h).firstChild,node,'same node, no re-announcement');
  assert.ok(node.isConnected);
 }finally{h.dom.window.close();}
});

test('styles define the helper-alert rule',()=>{
 assert.match(fs.readFileSync(new URL('../web/styles.css',import.meta.url),'utf8'),/\.helper-alert\s*\{/);
});

test('stopping the watch aborts the pending /status request',async()=>{
 const h=await detect(undefined,{statusFetch:()=>new Promise(()=>{}),script:['ok']});try{
  assert.equal(h.signals[0].aborted,false);
  h.control.click();await flush();
  assert.equal(h.signals[0].aborted,true);
 }finally{h.dom.window.close();}
});

test('a /status answer after the first failure adds the update line',async()=>{
 let release;
 const h=await detect(undefined,{statusFetch:()=>new Promise(resolve=>{release=()=>resolve({ok:true,json:async()=>({update:'1.2.3'})});})});try{
  assert.doesNotMatch(h.status.textContent,/update available/);
  release();await flush(10);
  assert.match(h.status.textContent,/Helper update available \(version 1\.2\.3\)\./);
  assert.equal(h.status.querySelectorAll('a').length,2);
  assert.ok(h.status.querySelector('.helper-alert'),'alert survives the update line');
  assert.equal(h.retries.length,0);
 }finally{h.dom.window.close();}
});

test('a non-OK /status is ignored',async()=>{
 const h=await detect(undefined,{statusFetch:async()=>({ok:false,json:async()=>({update:'9.9.9'})})});try{
  assert.match(h.status.textContent,/Helper not running\./);
  assert.doesNotMatch(h.status.textContent,/update available/);
 }finally{h.dom.window.close();}
});

test('reopening the setup dialog after the alert offers a fresh Detect live lineup',async()=>{
 const h=await detect({update:'0.3.0'});try{
  h.q('session-dialog').close();h.q('setup-button').click();await flush(10);
  assert.equal(h.button('Stop live detection'),undefined,'no watch is running');
  assert.ok(h.button('Detect live lineup'));
  assert.equal(h.retries.length,0);
 }finally{h.dom.window.close();}
});
