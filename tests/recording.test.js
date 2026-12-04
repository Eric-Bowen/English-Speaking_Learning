'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const alignment = require('../public/alignment');
function harness(options={}) {
  const elements=[], reports=[], streams=[], recognitions=[];
  class Element {
    constructor(tag='div'){this.tagName=tag;this.children=[];this._text='';this.hidden=false;this.classes=new Set();this.classList={add:s=>this.classes.add(s),remove:s=>this.classes.delete(s),toggle:(s,on)=>on?this.classes.add(s):this.classes.delete(s)};elements.push(this);}
    appendChild(el){this.children.push(el);return el;}
    replaceChildren(){this.children=[];this._text='';}
    setAttribute(k,v){this[k]=v;}
    set textContent(t){this._text=String(t);}
    get textContent(){return this._text+this.children.map(c=>c.textContent).join(' ');}
    pause(){this.paused=true;}
    async play(){this.paused=false;}
    scrollIntoView(){}
  }
  class Recorder {
    static isTypeSupported(){return true;}
    constructor(stream){this.stream=stream;this.state='inactive';this.mimeType='audio/webm';}
    start(){if(options.startError) throw new Error('recording failed');this.state='recording';}
    stop(){this.state='inactive';this.ondataavailable({data:new Blob(['test recording'])});queueMicrotask(()=>this.onstop());}
  }
  class Recognition {
    constructor(){recognitions.push(this);}
    start(){if(this.onstart)this.onstart();}
    stop(){setTimeout(()=>{
      if(options.recognitionError) this.onerror({error:options.recognitionError});
      if(options.transcript) {const results=options.transcript.map(t=>{const r=[{transcript:t}];r.isFinal=true;return r;});this.onresult({results});}
      if(this.onend)this.onend();
    },options.recognitionDelay || 0);}
    abort(){if(this.onend)this.onend();}
  }
  const document={createElement:tag=>new Element(tag),querySelectorAll:()=>elements.filter(e=>e.tagName==='audio'),addEventListener(){}};
  const stream=()=>{const s={stopped:false,getTracks(){return[{stop(){s.stopped=true;}}];}};streams.push(s);return s;};
  const context={document,HTMLAudioElement:Element,MediaRecorder:Recorder,SpeechRecognition:options.unsupported?undefined:Recognition,ReadingAlignment:alignment,isSecureContext:true,Blob,URL:{createObjectURL:()=>`blob:mock-${Math.random()}`,revokeObjectURL(){}},setTimeout,clearTimeout,setInterval,clearInterval,queueMicrotask,location:{replace(){}},navigator:{mediaDevices:{getUserMedia:options.pending ? ()=>options.pending : options.denied ? ()=>Promise.reject(Object.assign(new Error(),{name:'NotAllowedError'})) : async()=>stream()}},addEventListener(){},recordEvent:(type,r)=>reports.push(r)};
  context.window=context;
  vm.runInNewContext(fs.readFileSync(path.join(__dirname,'../public/speech.js'),'utf8'),context);
  const host=new Element();
  const widget=context.SpeechPractice.mount(host,{id:'test',text:'The room is already prepaid.',onComplete:r=>{}});
  const button=elements.find(e=>e.tagName==='button' && e._text==='● 开始朗读');
  return{context,widget,button,reports,streams,recognitions,host,Element};
}
const wait=ms=>new Promise(resolve=>setTimeout(resolve,ms));
test('long recognition result arrives after recorder stop, with every final segment',async()=>{
  const h=harness({transcript:['The room is','already prepaid.'],recognitionDelay:850});
  try {
    await h.button.onclick(); await h.button.onclick(); await wait(950);
    assert.equal(h.reports.length,1);assert.equal(h.reports[0].transcript,'The room is already prepaid.');assert.equal(h.reports[0].score,100);
    assert.ok(h.streams[0].stopped);assert.equal(h.context.SpeechPractice.recording,false);
    assert.match(h.host.textContent,/朗读反馈/);assert.match(h.host.textContent,/文本匹配参考值/);
  } finally {h.context.SpeechPractice.disposeAll();}
});
test('network recognition error keeps the recording and does not invent a score',async()=>{
  const h=harness({recognitionError:'network'});
  try {await h.button.onclick();await h.button.onclick();await wait(40);assert.equal(h.reports[0].score,null);assert.equal(h.reports[0].recognitionError,'network');assert.match(h.host.textContent,/暂不评分/);assert.ok(h.streams[0].stopped);}
  finally {h.context.SpeechPractice.disposeAll();}
});
test('unsupported recognition still produces a recording replay',async()=>{
  const h=harness({unsupported:true});
  try {await h.button.onclick();await h.button.onclick();await wait(30);assert.equal(h.reports[0].score,null);assert.match(h.host.textContent,/你的录音/);assert.ok(h.streams[0].stopped);}
  finally {h.context.SpeechPractice.disposeAll();}
});
test('denied microphone and recorder startup errors release busy state',async()=>{
  for(const options of [{denied:true},{startError:true}]) {
    const h=harness(options);
    try {await h.button.onclick();assert.equal(h.context.SpeechPractice.recording,false);assert.equal(h.button.disabled,false);assert.equal(h.reports.length,0);if(h.streams.length)assert.ok(h.streams[0].stopped);}
    finally {h.context.SpeechPractice.disposeAll();}
  }
});
test('dispose while permission is pending stops a late microphone stream',async()=>{
  let resolve;
  const pending=new Promise(r=>{resolve=r;});
  const h=harness({pending});
  const start=h.button.onclick();h.context.SpeechPractice.disposeAll();
  let stopped=false;resolve({getTracks:()=>[{stop(){stopped=true;}}]});
  await start;assert.ok(stopped);assert.equal(h.reports.length,0);assert.equal(h.context.SpeechPractice.recording,false);
});
