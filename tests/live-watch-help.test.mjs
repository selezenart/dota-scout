import test from 'node:test';
import assert from 'node:assert/strict';
import {boardCode} from './build-board.js';
import {BACKEND_STUB,dataStub,flush,openBoard} from './board-harness.js';
import {HELPER_GUIDE_URL,LOCAL_HELPER_ORIGIN} from '../web/constants.js';

const code=await boardCode({'/web/backend.js':BACKEND_STUB,'/web/data.js':dataStub()});

// Open the setup dialog and start live detection while the helper is unreachable.
async function detect(statusReply,{statusFetch}={}){
 const requests=[],signals=[],retries=[];
 const fetch=async(url,options)=>{
  requests.push(String(url));
  if(String(url)===LOCAL_HELPER_ORIGIN+'/status'){
   signals.push(options?.signal);
   if(statusFetch)return statusFetch(options);
   if(statusReply===undefined)throw new TypeError('offline');
   return {ok:true,json:async()=>statusReply};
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
 const h=await detect({update:'<img src=x>'});try{
  h.control.click();await flush();h.control.click();await flush(10); // stop, then start a second watch
  assert.equal(statusCalls(h.requests),2,'one /status per watch start');
  assert.doesNotMatch(h.status.textContent,/update available/);
  assert.equal(h.status.querySelector('img'),null);
 }finally{h.dom.window.close();}
});

test('retries do not request /status again',async()=>{
 const h=await detect({update:'0.3.0'});try{
  await h.retryNow();await h.retryNow();
  assert.equal(h.requests.filter(url=>url===LOCAL_HELPER_ORIGIN+'/live-roster').length,3,'the roster check retried');
  assert.equal(statusCalls(h.requests),1);
 }finally{h.dom.window.close();}
});

test('stopping the watch aborts the pending /status request',async()=>{
 const h=await detect(undefined,{statusFetch:()=>new Promise(()=>{})});try{
  assert.equal(h.signals[0].aborted,false);
  h.control.click();await flush();
  assert.equal(h.signals[0].aborted,true);
 }finally{h.dom.window.close();}
});

test('a failed retry leaves the links and focus untouched',async()=>{
 const h=await detect({update:'0.3.0'});try{
  const before=[...h.status.querySelectorAll('a')];
  before[0].focus();
  await h.retryNow();await h.retryNow();
  const after=[...h.status.querySelectorAll('a')];
  assert.equal(after.length,2);
  assert.ok(after.every((a,i)=>a===before[i]),'same anchor elements');
  assert.equal(h.w.document.activeElement,before[0]);
 }finally{h.dom.window.close();}
});

test('a /status answer after the first failure adds the update line',async()=>{
 let release;
 const h=await detect(undefined,{statusFetch:()=>new Promise(resolve=>{release=()=>resolve({ok:true,json:async()=>({update:'1.2.3'})});})});try{
  assert.doesNotMatch(h.status.textContent,/update available/);
  release();await flush(10);
  assert.match(h.status.textContent,/Helper update available \(version 1\.2\.3\)\./);
  assert.equal(h.status.querySelectorAll('a').length,2);
 }finally{h.dom.window.close();}
});

test('a non-OK /status is ignored',async()=>{
 const h=await detect(undefined,{statusFetch:async()=>({ok:false,json:async()=>({update:'9.9.9'})})});try{
  assert.match(h.status.textContent,/Helper not running\./);
  assert.doesNotMatch(h.status.textContent,/update available/);
 }finally{h.dom.window.close();}
});

test('reopening the setup dialog keeps the helper links',async()=>{
 const h=await detect({update:'0.3.0'});try{
  h.q('session-dialog').close();h.q('setup-button').click();await flush(10);
  const status=h.button('Stop live detection').parentElement.querySelector('[role=status]');
  assert.notEqual(status,h.status,'the dialog was rebuilt');
  const links=[...status.querySelectorAll('a')];
  assert.equal(links.length,2);
  assert.deepEqual(links.map(a=>[a.getAttribute('href'),a.getAttribute('target'),a.getAttribute('rel')]),[[HELPER_GUIDE_URL,'_blank','noopener noreferrer'],[LOCAL_HELPER_ORIGIN+'/','_blank','noopener noreferrer']]);
  assert.match(status.textContent,/Helper update available \(version 0\.3\.0\)\./);
 }finally{h.dom.window.close();}
});
