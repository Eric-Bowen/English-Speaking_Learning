'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const {createStore}=require('../store');
const env={SUPABASE_URL:'https://classroom-test.supabase.co',SUPABASE_SECRET_KEY:'sb_secret_TEST_ONLY'};
const record={eventId:'11111111-1111-4111-8111-111111111111',studentCode:'0001',sessionId:'s',eventType:'login',pageId:'/',clientTimestamp:'',serverTimestamp:'2026-11-21T00:00:00Z',details:{}};
test('cloud adapter sends secret only in server headers, with an idempotent insert',async()=>{
  let captured;
  const store=createStore({env,fetchImpl:async(url,options)=>{captured={url:String(url),options};return{ok:true};}});
  await store.add(record);
  assert.equal(store.kind,'supabase');assert.ok(!captured.url.includes(env.SUPABASE_SECRET_KEY));assert.equal(captured.options.headers.apikey,env.SUPABASE_SECRET_KEY);assert.equal(captured.options.headers.Authorization,undefined);assert.match(captured.options.headers.Prefer,/ignore-duplicates/);assert.equal(JSON.parse(captured.options.body).student_code,'0001');
});
test('cloud reads paginate and include exact student/date filters',async()=>{
  const urls=[];
  const store=createStore({env,fetchImpl:async url=>{urls.push(String(url));return{ok:true,json:async()=>urls.length===1?Array.from({length:1000},(_,i)=>({event_id:String(i),student_code:'0001',session_id:'s',event_type:'login',server_timestamp:record.serverTimestamp,details:{}})):[]};}});
  const rows=await store.list({studentCode:'0001',start:'2026-11-20T16:00:00Z',end:'2026-11-21T16:00:00Z'});
  assert.equal(rows.length,1000);assert.equal(urls.length,2);assert.equal(new URL(urls[1]).searchParams.get('offset'),'1000');assert.equal(new URL(urls[0]).searchParams.get('student_code'),'eq.0001');assert.equal(new URL(urls[0]).searchParams.getAll('server_timestamp').length,2);
});
test('cloud failures are surfaced instead of silently writing ephemeral local data',async()=>{
  const store=createStore({env,fetchImpl:async()=>({ok:false,status:500})});
  await assert.rejects(()=>store.add(record),e=>e.status===503);
  assert.throws(()=>createStore({env:{SUPABASE_URL:env.SUPABASE_URL}}));
  assert.throws(()=>createStore({env:{...env,SUPABASE_SECRET_KEY:'sb_publishable_NOT_SECRET'}}));
});
