'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { createApp } = require('../server');
async function fixture(fn, extra={}) {
  const dataDir=fs.mkdtempSync(path.join(os.tmpdir(),'english-practice-test-'));
  const {server}=createApp({dataDir,adminPassword:'teacher-test-password',...extra});
  await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
  const base='http://127.0.0.1:'+server.address().port;
  const request=(route,body,cookie,headers={})=>fetch(base+route,{method:body===undefined?'GET':'POST',headers:{...(body===undefined?{}:{'Content-Type':'application/json'}),...(cookie?{Cookie:cookie}:{}),...headers},body:body===undefined?undefined:JSON.stringify(body),redirect:'manual'});
  try { await fn({request,dataDir}); }
  finally {
    server.closeAllConnections(); await new Promise(resolve=>server.close(resolve));
    const tempRoot=path.resolve(os.tmpdir());
    const target=path.resolve(dataDir);
    if(path.dirname(target)!==tempRoot || !path.basename(target).startsWith('english-practice-test-')) throw new Error('Invalid cleanup path');
    fs.rmSync(target,{recursive:true,force:true});
  }
}
async function login(request) {
  const response=await request('/api/login',{studentCode:'0020260001',password:'sl123456'});
  assert.equal(response.status,200);
  const cookie=response.headers.get('set-cookie');
  assert.match(cookie,/HttpOnly/); assert.match(cookie,/SameSite=Lax/);
  return cookie.split(';')[0];
}
test('password check, session identity, protected pages and logout',()=>fixture(async({request})=>{
  assert.equal((await request('/api/me')).status,401);
  assert.equal((await request('/sentences/')).status,302);
  assert.equal((await request('/api/login',{studentCode:'20260001',password:'wrong'})).status,401);
  assert.equal((await request('/api/login',{studentCode:'not-a-number',password:'sl123456'})).status,401);
  const cookie=await login(request);
  assert.equal((await (await request('/api/me',undefined,cookie)).json()).studentCode,'0020260001');
  assert.equal((await request('/sentences/',undefined,cookie)).status,200);
  assert.equal((await request('/api/logout',{},cookie)).status,200);
  assert.equal((await request('/api/me',undefined,cookie)).status,401);
}));
test('login-only students, active usage and admin-only Excel export',()=>fixture(async({request,dataDir})=>{
  const cookie=await login(request);
  const saved=JSON.parse(fs.readFileSync(path.join(dataDir,'records.json'),'utf8'));
  assert.equal(saved[0].eventType,'login');
  assert.equal((await request('/api/admin/students',undefined,cookie)).status,401);
  assert.equal((await request('/api/admin/export.xlsx',undefined,cookie)).status,401);
  const event={eventId:'22222222-2222-4222-8222-222222222222',eventType:'page_usage',studentCode:'forged',details:{durationSeconds:15}};
  assert.equal((await request('/api/events',event,cookie)).status,200);
  assert.equal((await request('/api/events',event,cookie)).status,200);
  const admin=await request('/api/admin/login',{password:'teacher-test-password'});
  const adminCookie=admin.headers.get('set-cookie').split(';')[0];
  const students=await (await request('/api/admin/students',undefined,adminCookie)).json();
  assert.equal(students.students[0].loginCount,1);assert.equal(students.students[0].activeSeconds,15);
  const xlsx=await request('/api/admin/export.xlsx',undefined,adminCookie);
  assert.equal(xlsx.status,200);assert.equal(xlsx.headers.get('content-type'),'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');assert.equal(Buffer.from(await xlsx.arrayBuffer()).readUInt32LE(0),0x04034b50);
  assert.equal((await request('/api/admin/students?studentCode=999',undefined,adminCookie)).status,200);
  assert.equal((await (await request('/api/admin/students?studentCode=999',undefined,adminCookie)).json()).students.length,0);
  await request('/api/admin/logout',{},adminCookie);
  assert.equal((await request('/api/admin/export.xlsx',undefined,adminCookie)).status,401);
}));
test('a failed cloud login write cannot create an unrecorded student session',()=>fixture(async({request})=>{
  const res=await request('/api/login',{studentCode:'1',password:'sl123456'});
  assert.equal(res.status,503);assert.equal(res.headers.get('set-cookie'),null);
},{store:{kind:'supabase',add:async()=>{throw Object.assign(new Error('unavailable'),{status:503});},list:async()=>[]}}));
test('expired sessions require another login',()=>fixture(async({request})=>{
  const cookie=await login(request); await new Promise(resolve=>setTimeout(resolve,30));
  assert.equal((await request('/api/me',undefined,cookie)).status,401);
},{sessionTtl:10}));
test('generated WAV bytes, ranges, MIME and browser fallback',()=>fixture(async({request})=>{
  const cookie=await login(request);
  const response=await request('/api/tts',{text:'The room is already prepaid.'},cookie);
  assert.equal(response.status,200); assert.equal(response.headers.get('content-type'),'audio/wav');
  const bytes=Buffer.from(await response.arrayBuffer());
  assert.equal(bytes.toString('ascii',0,4),'RIFF'); assert.equal(bytes.toString('ascii',8,12),'WAVE');
  assert.ok(bytes.length>1000);
  const partial=await request('/sentences/sentence_01_part1.wav',undefined,cookie,{Range:'bytes=0-43'});
  assert.equal(partial.status,206); assert.equal((await partial.arrayBuffer()).byteLength,44);
  assert.equal((await request('/sentences/sentence_01_part1.wav',undefined,cookie,{Range:'bytes=999999999-'})).status,416);
  assert.equal((await request('/api/tts',{text:'A new sentence.'},cookie)).status,422);
  assert.equal((await request('/api/tts',{text:'The room is already prepaid.'})).status,401);
}));
test('record identity is bound to login and admin export is protected',()=>fixture(async({request,dataDir})=>{
  const cookie=await login(request);
  assert.equal((await request('/api/events',{eventType:'reading_complete',studentCode:'forged',details:{score:80,transcript:'the room prepaid'}},cookie)).status,200);
  const record=JSON.parse(fs.readFileSync(path.join(dataDir,'records.json'),'utf8')).find(r=>r.eventType==='reading_complete');
  assert.equal(record.studentCode,'0020260001'); assert.ok(record.serverTimestamp);
  assert.equal((await request('/api/admin/records',undefined,cookie)).status,401);
  const admin=await request('/api/admin/login',{password:'teacher-test-password'});
  const adminCookie=admin.headers.get('set-cookie').split(';')[0];
  assert.equal((await (await request('/api/admin/summary',undefined,adminCookie)).json()).readingCount,1);
  assert.match(await (await request('/api/admin/export.csv',undefined,adminCookie)).text(),/reading_complete/);
  assert.equal((await request('/data/records.json',undefined,cookie)).status,404);
  assert.equal((await request('/server.js',undefined,cookie)).status,404);
  assert.equal((await request('/.env',undefined,cookie)).status,404);
}));
test('cross-origin writes are rejected and failed logins are limited',()=>fixture(async({request})=>{
  assert.equal((await request('/api/login',{studentCode:'1',password:'sl123456'},null,{Origin:'https://unrelated.example'})).status,403);
  for(let i=0;i<10;i++) assert.equal((await request('/api/login',{studentCode:'1',password:'wrong'})).status,401);
  assert.equal((await request('/api/login',{studentCode:'1',password:'wrong'})).status,429);
}));
