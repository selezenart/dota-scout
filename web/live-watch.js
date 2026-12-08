// Live lobby roster read from the local helper app.
import {liveLineup} from './live-roster.js';
import {LOCAL_HELPER_ORIGIN,HELPER_GUIDE_URL} from './constants.js';
import {store} from './store.js';
import {$,el,notice} from './dom.js';
import {accountOf,memberId,canWrite} from './draft-data.js';
import {mutate,loadTeam} from './draft-sync.js';
const LIVE_WATCH_RETRY_MS=5000;
const LIVE_WATCH_TIMEOUT_MS=14000; // local live-roster helper
const VERSION=/^\d+\.\d+\.\d+$/;
function helperLink(text,href){
 const a=el('a',text);a.href=href;a.target='_blank';a.rel='noopener noreferrer';return a;
}
const HELPER_MISSES_BEFORE_STOP=3; // consecutive misses after the helper has answered once
function showHelperMissing(watch){
 const key=String(watch.update||'');
 if(watch.shownMissing===key&&watch.status.querySelector('.helper-alert'))return; // unchanged: keep focus and avoid a re-announcement
 watch.shownMissing=key;
 const alert=el('span',null,'helper-alert');
 const links=el('span',null,'helper-alert-links');
 links.append(helperLink('Get the helper',HELPER_GUIDE_URL),document.createTextNode(' · '),helperLink('Open helper setup',LOCAL_HELPER_ORIGIN+'/'));
 alert.append(el('strong','Helper not running.','helper-alert-title'),el('span','Start the helper on this computer, then try again.'),links);
 if(watch.update)alert.append(el('span','Helper update available (version '+watch.update+').'));
 watch.status.replaceChildren(alert);
}
// Stop polling and show the alert; the pending /status read may still add the update line.
function stopHelperMissing(watch){
 watch.missing=true;
 clearTimeout(watch.timer);
 watch.abort?.abort();
 if(store.liveWatch===watch)store.liveWatch=null;
 store.helperAlertWatch=watch; // only this watch's late /status may add the update line
 watch.control.textContent='Detect live lineup';
 showHelperMissing(watch);
}
// One /status read per watch; the version is shown only when it looks like x.y.z.
async function readHelperUpdate(watch){
 const controller=new AbortController();
 watch.statusAbort=controller;
 const timeout=setTimeout(()=>controller.abort(),LIVE_WATCH_TIMEOUT_MS);
 try{
  const response=await fetch(LOCAL_HELPER_ORIGIN+'/status',{signal:controller.signal,credentials:'omit',cache:'no-store'});
  if(!response.ok)return;
  const update=(await response.json())?.update;
  if(typeof update==='string'&&VERSION.test(update)){watch.update=update;if(watch.missing&&!store.liveWatch&&store.helperAlertWatch===watch&&watch.status.querySelector('.helper-alert'))showHelperMissing(watch);}
 }catch{/* /status is optional */}finally{clearTimeout(timeout);}
}
export function stopLiveWatch() {
 if(!store.liveWatch)return;
 clearTimeout(store.liveWatch.timer);
 store.liveWatch.abort?.abort();
 store.liveWatch.statusAbort?.abort();
 store.liveWatch=null;
}

export async function checkLiveWatch(watch) {
 if(store.liveWatch!==watch)return;
 if(!watch.statusRequested){watch.statusRequested=true;void readHelperUpdate(watch);}
 if(watch.generation!==store.generation||document.body.dataset.view!=='board'){stopLiveWatch();return;}
 const retry=()=>{if(store.liveWatch===watch)watch.timer=setTimeout(()=>void checkLiveWatch(watch),LIVE_WATCH_RETRY_MS);};
 const controller=new AbortController();
 watch.abort=controller;
 const timeout=setTimeout(()=>controller.abort(),LIVE_WATCH_TIMEOUT_MS);
 try {
  const response=await fetch(LOCAL_HELPER_ORIGIN+'/live-roster',{signal:controller.signal,credentials:'omit',cache:'no-store'});
  if(!response.ok)throw Error('The helper did not accept the connection.');
  watch.connected=true;watch.misses=0;
  const data=await response.json();
  if(store.liveWatch!==watch||watch.generation!==store.generation)return;
  const lineup=data.status==='ready'&&liveLineup(data);
  if(!lineup){
   watch.status.textContent=data.status==='ready'?'Waiting for both complete teams and your Dota account.':data.message||'Waiting for a live match.';
   retry();return;
  }
  if(!canWrite()){
   watch.status.textContent='Waiting for the drafter seat before importing the lineup.';
   retry();return;
  }
  if(store.shared&&store.team?.id===store.shared.team_id&&store.teamRoster.length===0)await loadTeam(store.shared.team_id,{preserveSelection:true});
  if(store.liveWatch!==watch||watch.generation!==store.generation)return;
  const profiles=[...(store.state.roster||[]),...store.teamRoster];
  const roster=lineup.ours.map(id=>{
   const profile=profiles.find(player=>String(accountOf(player))===id);
   return profile?{...profile,id:memberId(profile)}:{id,steamAccountId:id};
  });
  if(store.state.actions.some(action=>action.playerId&&!roster.some(player=>player.id===action.playerId))){
   stopLiveWatch();
   watch.control.textContent='Detect live lineup';
   watch.status.textContent='Live lineup differs from the assigned players. Open a new draft to import it.';
   return;
  }
  if(!canWrite()){retry();return;}
  try {
   await mutate('set_state',{roster,enemyIds:lineup.enemies});
  }catch(error){
   if(store.liveWatch===watch){
    stopLiveWatch();
    watch.control.textContent='Detect live lineup';
    watch.status.textContent=error.message;
   }
   return;
  }
  if(store.liveWatch!==watch||watch.generation!==store.generation)return;
  const input=$('enemy-account-input');
  if(input)input.value=lineup.enemies.join(' ');
  stopLiveWatch();
  watch.control.textContent='Detect live lineup';
  watch.status.textContent='Imported both teams from match '+data.matchId+'. Loading public match history.';
  notice(watch.status.textContent);
 }catch{
  if(store.liveWatch!==watch)return;
  watch.misses=(watch.misses||0)+1;
  if(!watch.connected||watch.misses>=HELPER_MISSES_BEFORE_STOP){stopHelperMissing(watch);return;}
  const lost='Lost contact with the helper. Retrying…';
  if(watch.status.textContent!==lost)watch.status.textContent=lost; // unchanged: no re-announcement
  retry();
 }finally{clearTimeout(timeout);}
}
