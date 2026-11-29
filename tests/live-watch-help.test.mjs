import test from 'node:test';
import assert from 'node:assert/strict';
import {boardCode} from './build-board.js';
import {BACKEND_STUB,dataStub,flush,openBoard} from './board-harness.js';
import {HELPER_GUIDE_URL,LOCAL_HELPER_ORIGIN} from '../web/constants.js';

const code=await boardCode({'/web/backend.js':BACKEND_STUB,'/web/data.js':dataStub()});

// Open the setup dialog and start live detection while the helper is unreachable.
async function detect(statusReply){
 const requests=[];
 const fetch=async(url)=>{
  requests.push(String(url));
  if(String(url)===LOCAL_HELPER_ORIGIN+'/status'){
   if(statusReply===undefined)throw new TypeError('offline');
   return {ok:true,json:async()=>statusReply};
  }
  if(String(url).startsWith(LOCAL_HELPER_ORIGIN))throw new TypeError('offline');
  return {ok:true,json:async()=>({})};
 };
 const h=await openBoard(code,{query:'?practice',fetch});
 h.q('setup-button').click();await flush();
 const control=h.button('Detect live lineup');
 assert.ok(control,'detect control exists');
 control.click();await flush(10);
 const status=control.parentElement.querySelector('[role=status]');
 return {...h,requests,status,control};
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
  const before=statusCalls(h.requests);
  await new Promise(resolve=>setTimeout(resolve,5300));
  assert.ok(h.requests.filter(url=>url===LOCAL_HELPER_ORIGIN+'/live-roster').length>=2,'the roster check retried');
  assert.equal(statusCalls(h.requests),before);
 }finally{h.dom.window.close();}
});
