// backend.deleteAccount(): sends the chosen account's own token to /api/delete-account.
import test from 'node:test';
import assert from 'node:assert/strict';
import {createBackend} from '../web/backend.js';

test('deleteAccount posts the active account token with an explicit confirmation, then forgets the session', async t => {
  const requests=[];
  const session={access_token:'access-for-guest',refresh_token:'refresh',expires_in:3600,token_type:'bearer',user:{id:'guest'}};
  let reply={status:200,body:{deleted:true,teamsTransferred:1,teamsDeleted:0}};
  t.mock.method(globalThis,'fetch',async(input,options={})=>{
    const url=new URL(input,'https://board.example');
    requests.push({path:url.pathname,method:options.method,headers:new Headers(options.headers),body:options.body?JSON.parse(options.body):null});
    if(url.pathname.endsWith('/token'))return new Response(JSON.stringify(session),{headers:{'Content-Type':'application/json'}});
    return new Response(JSON.stringify(reply.body),{status:reply.status,headers:{'Content-Type':'application/json'}});
  });
  globalThis.location=new URL('https://board.example/');
  t.after(()=>{delete globalThis.location;});
  const backend=createBackend({supabaseUrl:'https://project.supabase.test',supabaseAnonKey:'fixture-publishable-key'});
  await backend.signIn('guest@example.com','fixture-password');

  await assert.rejects(backend.deleteAccount('someone-else'),/active account changed/);
  assert.equal(requests.filter(r=>r.path==='/api/delete-account').length,0);

  assert.deepEqual(await backend.deleteAccount('guest'),{deleted:true,teamsTransferred:1,teamsDeleted:0});
  const del=requests.find(r=>r.path==='/api/delete-account');
  assert.equal(del.method,'POST');
  assert.equal(del.headers.get('Authorization'),'Bearer access-for-guest');
  assert.deepEqual(del.body,{confirm:true});
  assert.equal(await backend.getSession(),null,'the deleted account is signed out locally');
});

test('deleteAccount surfaces the server message when deletion fails', async t => {
  const session={access_token:'access',refresh_token:'r',expires_in:3600,token_type:'bearer',user:{id:'guest'}};
  t.mock.method(globalThis,'fetch',async(input)=>{
    const url=new URL(input,'https://board.example');
    if(url.pathname.endsWith('/token'))return new Response(JSON.stringify(session),{headers:{'Content-Type':'application/json'}});
    return new Response(JSON.stringify({error:'Your account could not be deleted. Try again.'}),{status:500,headers:{'Content-Type':'application/json'}});
  });
  globalThis.location=new URL('https://board.example/');
  t.after(()=>{delete globalThis.location;});
  const backend=createBackend({supabaseUrl:'https://project.supabase.test',supabaseAnonKey:'fixture-publishable-key'});
  await backend.signIn('guest@example.com','pw');
  await assert.rejects(backend.deleteAccount('guest'),/could not be deleted/);
  assert.ok(await backend.getSession(),'still signed in after a failed deletion');
});
