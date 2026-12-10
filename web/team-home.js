// Team page: team identity and the team home panel.
import {mountTeamIdentity,demoIdentityBackend} from './team-identity.js';
import {demoState} from './demo.js';
import {demo,captainDemo} from './url-state.js';
import {store} from './store.js';
import {$,el,button,field,notice,focusDraftView} from './dom.js';
import {ui} from './ui.js';
import {portrait} from './draft-data.js';
import {renderRoster} from './board-view.js';
import {profileDialog} from './profile-dialog.js';
import {inviteControls} from './team-invite.js';
import {createTeam,joinTeam} from './team-actions.js';

export const teamIdentity=mountTeamIdentity($('team-identity'),()=>demo?{user:{id:captainDemo?'demo-2':'demo-you'},teams:[sampleTeam],backend:demoIdentityBackend,demo:true}:{user:store.user,teams:store.teams,teamId:store.homeTeamId||store.team?.id,backend:store.backend},(id,name,imageId)=>{
 if(demo)Object.assign(sampleTeam,{name,identity_image_id:imageId});
 store.teams=store.teams.map(item=>item.id===id?{...item,name,identity_image_id:imageId}:item);
 if(store.homeTeamId===id)renderTeamHome();
});
export const sampleTeam={id:'demo-team',name:'Night Shift',owner_user_id:'demo-2'};
export function renderTeamHome(message=''){
 const root=$('team-home');
 const active=demo?sampleTeam:store.teams.find(item=>item.id===store.homeTeamId);
 const me=demo?(captainDemo?'demo-2':'demo-0'):store.user?.id||'local-player';
 const current={...store.profile,userId:me,displayName:store.profile.displayName||'You'};
 const source=demo?demoState().roster.map(item=>({...item.selfReport,userId:item.id,displayName:item.name})):store.homeRoster;
 const players=active?source.map(item=>item.userId===me?{...item,...current}:item):[current];
 if(active&&!players.some(item=>item.userId===me)&&me)players.push(current);
 const title=el('h1',active?.name||'Your player home');title.id='team-title';title.tabIndex=-1;
 root.replaceChildren(title);
 if(active?.identity_image_id&&(demo||store.backend)){
  const request=store.homeRequest;
  void (demo?demoIdentityBackend:store.backend).getTeamIdentityImage(active.identity_image_id).then(image=>{
   if(request!==store.homeRequest||!title.isConnected||!['image/png','image/jpeg','image/webp'].includes(image?.mime))return;
   const logo=el('img',null,'team-home-emblem');logo.alt='Team emblem';logo.src='data:'+image.mime+';base64,'+image.data;title.before(logo);
  }).catch(()=>{});
 }
 if(!demo&&store.teams.length>1){
  const switcher=el('select');switcher.setAttribute('aria-label','Choose team');
  for(const item of store.teams)switcher.append(new Option(item.name,item.id));
  switcher.value=store.homeTeamId;switcher.onchange=()=>ui.navigateTeam(switcher.value);root.append(switcher);
 }
 if(message){const status=el('p',message);status.setAttribute('role','status');root.append(status);}
 const stage=el('div',null,'team-home-stage');
 const captain=players.find(item=>item.userId===active?.owner_user_id);
 const others=players.filter(item=>item!==captain);
 const starters=others.slice(0,captain?4:5);
 if(captain)starters.splice(Math.floor(starters.length/2),0,captain);
 stage.dataset.count=String(starters.length);
 function card(player){
  const captainCard=player===captain;
  const node=el('article',null,'team-home-card');
  node.dataset.captain=String(captainCard);
  const choices=(player.signatureHeroes||[]).filter(id=>store.heroes[id]);
  const seed=Array.from(String(player.userId||'solo')).reduce((sum,ch)=>(sum*31+ch.charCodeAt(0))>>>0,0);
  const hero=store.heroes[player.avatarHeroId]?player.avatarHeroId:choices[seed%choices.length];
  if(hero)node.append(portrait(hero));else node.append(el('div',(player.displayName||'Player').slice(0,1).toUpperCase(),'team-home-placeholder'));
  node.append(el('h2',player.displayName||'Teammate'));
  const label=[captainCard?'Captain':null,player.userId===me?'You':null,...(player.preferredRoles||[]).map(role=>'P'+role)].filter(Boolean);
  if(label.length)node.append(el('p',label.join(' · ')));
  return node;
 }
 stage.append(...starters.map(card));root.append(stage);
 if(others.length>starters.filter(item=>item!==captain).length){
  const extra=el('details',null,'team-home-extra');
  extra.append(el('summary','More teammates'),...others.slice(captain?4:5).map(player=>el('p',player.displayName||'Teammate')));
  root.append(extra);
 }
 if(!demo&&active?.owner_user_id===me&&store.homeRoster.length>1){
  const manage=el('details',null,'team-roster-details');
  manage.append(el('summary','Manage teammates'));
  const status=el('p');status.setAttribute('role','status');
  const account=store.user.id, request=store.homeRequest;
  let removing=false;
  for(const member of store.homeRoster.filter(item=>item.userId!==account)){
   const row=el('div',null,'team-member-management');
   const label=member.displayName||'Teammate';
   row.append(el('strong',label));
   const remove=button('Remove '+label,async()=>{
    if(removing||request!==store.homeRequest||store.user?.id!==account)return;
    if(!confirm('Remove '+label+' from '+active.name+'? This also releases their team Battle Cup spot and draft control, and resets the team invite link.'))return;
    removing=true;remove.disabled=true;
    try{
     await store.backend.removeTeamMember(active.id,member.userId,account);
     if(request!==store.homeRequest||store.user?.id!==account)return;
     if(store.team?.id===active.id){
      ++store.teamLoad;
      store.teamRoster=store.teamRoster.filter(item=>item.userId!==member.userId);
      store.selectedTeamIds=store.selectedTeamIds.filter(id=>id!==member.userId);
     }
     store.homeRoster=store.homeRoster.filter(item=>item.userId!==member.userId);
     // Removal resets the invite code server-side; reload teams so Copy invite link uses the new one.
     let reloaded=true;
     try{const fresh=await store.backend.listTeams();if(request===store.homeRequest&&store.user?.id===account){store.teams=fresh;if(store.team)store.team=store.teams.find(t=>t.id===store.team.id)||store.team;}}
     catch{reloaded=false;store.teams=store.teams.map(t=>t.id===active.id?{...t,invite_code:undefined}:t);if(store.team?.id===active.id)store.team={...store.team,invite_code:undefined};}
     if(request!==store.homeRequest||store.user?.id!==account)return;
     renderTeamHome(label+' was removed from the team. The team invite link was reset'+(reloaded?': share the new one with players who have not joined yet.':'. Reload the page to get the new link.'));
     renderRoster();
     root.querySelector('summary')?.focus();
    }catch(error){status.textContent=error.code==='PGRST202'?'Team removal is not available yet.':'Could not remove this player. Try again.';}
    finally{removing=false;remove.disabled=false;}
   },row);
   manage.append(row);
  }
  manage.append(status);root.append(manage);
 }
 // Owners invite teammates right here, without digging through Setup.
 if(!demo&&active&&active.owner_user_id===me){
  const invite=el('section',null,'team-home-invite');invite.setAttribute('aria-labelledby','team-invite-title');
  const heading=el('h2','Invite players');heading.id='team-invite-title';
  invite.append(heading,el('p','Send this link only to the players you want on the team.'));
  inviteControls(invite,active,{isCurrent:team=>store.homeTeamId===team.id,onRenewed:()=>renderTeamHome()});
  root.append(invite);
 }
 // Create or join a team right here: shown openly without a team, tucked away with one.
 if(!demo&&store.user)root.append(teamStart(!active));
 const actions=el('div',null,'team-home-actions');
 button('Edit my profile',()=>profileDialog(),actions);
 button('Battle Cup',ui.navigateCup,actions);
 button('Open draft board',focusDraftView,actions,'primary');
 root.append(actions);
}

function teamStart(open){
 const start=el('div',null,'team-home-start');
 const create=el('section',null,'team-home-start-card'),join=el('section',null,'team-home-start-card');
 create.append(el('h3','Create a team'),el('p','You become its captain and can invite players.'));
 const name=field(create,'Team name');name.maxLength=80;name.autocomplete='off';
 const createButton=button('Create team',()=>once(createButton,async()=>{
  const teamName=name.value.trim();
  if(!teamName)throw Error('Enter a team name.');
  const team=await createTeam(teamName);if(!team)return;
  showTeam(team);notice('Created team '+team.name+'.');
 }),create,'primary');
 join.append(el('h3','Join a team'),el('p','Paste the invite link your captain sent you.'));
 const code=field(join,'Invite link or code');code.autocomplete='off';code.spellcheck=false;
 const joinButton=button('Join team',()=>once(joinButton,async()=>{
  if(!code.value.trim())throw Error('Paste the invite link or code.');
  const team=await joinTeam(code.value.trim());if(!team)return;
  showTeam(team);notice('Joined '+team.name+'.');
 }),join);
 start.append(create,join);
 if(open)return start;
 const panel=el('details',null,'team-home-start-panel');
 panel.append(el('summary','Create or join another team'),start);
 return panel;
}

// Runs work once at a time for a button: it stays disabled until the request settles.
async function once(control,work){
 if(control.disabled)return;
 control.disabled=true;
 try{await work();}finally{control.disabled=false;}
}
// Switches to the new team only if the player is still on the Team page.
function showTeam(team){if(!$('team-view').hidden)ui.navigateTeam(team.id);}

