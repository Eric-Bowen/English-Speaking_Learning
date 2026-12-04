(function () {
  'use strict';
  let started=false,timer=null,lastTick=Date.now(),lastAction=Date.now(),seconds=0,ticks=0;
  const pageInstance=crypto.randomUUID();
  const pending=[];
  let sending=null;
  function notice() {
    let el=document.getElementById('ep-save-notice');
    if(!el){el=document.createElement('p');el.id='ep-save-notice';el.className='ep-save-notice';document.body.appendChild(el);}
    el.textContent='部分使用记录暂未保存，请检查网络。页面保持打开时会继续尝试。';
  }
  async function sendQueued(keepalive=false) {
    if(sending)return sending;
    sending=(async()=>{
      while(pending.length){
        const event=pending[0];
        try {
          const res=await fetch('/api/events',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(event),keepalive});
          if(!res.ok){if(res.status===401){clearInterval(timer);started=false;}throw new Error('not saved');}
          pending.shift();
        } catch {notice();break;}
      }
    })();
    try {await sending;} finally {sending=null;}
  }
  function enqueue(type,details) {
    pending.push({eventId:crypto.randomUUID(),eventType:type,pageId:location.pathname,clientTimestamp:new Date().toISOString(),details});
  }
  function flush(keepalive=false) {
    if(started && seconds>0){enqueue('page_usage',{durationSeconds:Math.round(seconds*100)/100,pageInstance});seconds=0;}
    return sendQueued(keepalive);
  }
  function start() {
    if(started)return;
    started=true;lastTick=lastAction=Date.now();
    enqueue('page_view',{pageInstance});sendQueued();
    timer=setInterval(()=>{
      const now=Date.now(),delta=Math.min(2,Math.max(0,(now-lastTick)/1000));lastTick=now;
      if(document.visibilityState==='visible' && now-lastAction<60000)seconds+=delta;
      ticks++;if(ticks%15===0)flush();
    },1000);
  }
  for(const event of ['pointerdown','keydown','scroll'])document.addEventListener(event,()=>{lastAction=Date.now();},{passive:true,capture:true});
  document.addEventListener('visibilitychange',()=>{lastTick=Date.now();if(document.visibilityState==='hidden')flush(true);else lastAction=Date.now();});
  window.addEventListener('pagehide',()=>{flush(true);clearInterval(timer);});
  window.PracticeTelemetry={start,flush};
})();
