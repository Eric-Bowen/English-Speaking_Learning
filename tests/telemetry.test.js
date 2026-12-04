'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const vm=require('node:vm');
const crypto=require('node:crypto');
function harness(failFirst=false){
  let now=0,tick;const events=new Map(),calls=[];
  class FakeDate extends Date{constructor(...args){super(...(args.length?args:[now]));}static now(){return now;}}
  const document={visibilityState:'visible',addEventListener:(name,fn)=>events.set(name,fn),getElementById:()=>null,createElement:()=>({}),body:{appendChild(){}}};
  const context={crypto,Date:FakeDate,document,location:{pathname:'/sentences/'},setInterval:fn=>{tick=fn;return 1;},clearInterval(){},addEventListener:(name,fn)=>events.set(name,fn),fetch:async(_,options)=>{calls.push(JSON.parse(options.body));return{ok:!(failFirst && calls.length===1),status:failFirst && calls.length===1?503:200};}};
  context.window=context;vm.runInNewContext(fs.readFileSync(path.join(__dirname,'../public/telemetry.js'),'utf8'),context);
  return{api:context.PracticeTelemetry,calls,document,events,step(seconds){for(let i=0;i<seconds;i++){now+=1000;tick();}}};
}
test('usage tracking records entry and foreground seconds but stops in hidden tabs',async()=>{
  const h=harness();h.api.start();await h.api.flush();h.step(15);await h.api.flush();
  assert.equal(h.calls[0].eventType,'page_view');assert.equal(h.calls[1].details.durationSeconds,15);
  h.document.visibilityState='hidden';h.events.get('visibilitychange')();h.step(20);await h.api.flush();
  assert.equal(h.calls.filter(c=>c.eventType==='page_usage').reduce((n,c)=>n+c.details.durationSeconds,0),15);
});
test('inactive foreground pages stop accumulating after one minute',async()=>{
  const h=harness();h.api.start();await h.api.flush();h.step(90);await h.api.flush();
  const seconds=h.calls.filter(c=>c.eventType==='page_usage').reduce((n,c)=>n+c.details.durationSeconds,0);
  assert.ok(seconds>=58 && seconds<=60);
});
test('failed telemetry requests retry the same event ID',async()=>{
  const h=harness(true);h.api.start();await h.api.flush();await h.api.flush();
  assert.equal(h.calls.length,2);assert.equal(h.calls[0].eventId,h.calls[1].eventId);
});
