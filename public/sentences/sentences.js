(async function () {
  try {
    await PracticeAuth.ready;
    const response=await fetch('/sentences/data.json');
    if(!response.ok) throw new Error('练习内容加载失败');
    const data=await response.json();
    const host=document.getElementById('sentences-container');
    const states=data.map(()=>({parts:new Set(),full:false,scores:{}}));
    const cards=[]; let current=0;
    function progress() {
      const completed=states.filter((s,i)=>s.full || (data[i].parts && s.parts.size===data[i].parts.length)).length;
      document.getElementById('overall-progress').textContent=`已完成 ${completed} / ${data.length} 组`;
      document.getElementById('progress-fill').style.width=completed/data.length*100+'%';
      const values=states.flatMap(s=>Object.values(s.scores));
      document.getElementById('reference-score').textContent=values.length ? '平均文本匹配 '+Math.round(values.reduce((a,b)=>a+b,0)/values.length)+'%' : '暂无文本匹配参考值';
    }
    for(const [i,s] of data.entries()) {
      const card=document.createElement('section'); host.appendChild(card); cards.push(card);
      const heading=document.createElement('div'); heading.className='sentence-heading'; card.appendChild(heading);
      const title=document.createElement('h2'); title.textContent=`第 ${i+1} 组 · ${['预付房费与会员服务','宾客登记与地址确认','收据开具'][i] || '情境对话'}`; heading.appendChild(title);
      const original=document.createElement('p'); original.className='sentence-original'; original.textContent=s.text; heading.appendChild(original);
      const chinese=document.createElement('p'); chinese.className='sentence-chinese'; chinese.textContent=s.chinese; heading.appendChild(chinese);
      const parts=document.createElement('div'), full=document.createElement('div'); card.append(parts,full);
      const base=`sentence_${String(s.id).padStart(2,'0')}`;
      function complete(part, report) {
        if(part==='full') states[i].full=true; else states[i].parts.add(part);
        if(report.score!==null) states[i].scores[part]=Math.max(states[i].scores[part] || 0,report.score);
        progress();
      }
      (s.parts || []).forEach((p,j)=>SpeechPractice.mount(parts,{id:`sentence-${s.id}-part-${j+1}`,title:p.label,text:p.text,audioUrl:`/sentences/${base}_part${j+1}.wav`,filename:`${base}_part${j+1}.wav`,onComplete:r=>complete(j,r)}));
      SpeechPractice.mount(full,{id:`sentence-${s.id}-full`,title:'整句朗读',text:s.text,audioUrl:`/sentences/${base}.wav`,filename:`${base}.wav`,onComplete:r=>complete('full',r)});
      if(s.parts) {
        const modes=document.createElement('div'); modes.className='sentence-modes'; heading.appendChild(modes);
        const partButton=document.createElement('button'),fullButton=document.createElement('button');
        for(const b of [partButton,fullButton]) {b.type='button'; b.className='ep-button'; modes.appendChild(b);}
        partButton.textContent='分段练习';fullButton.textContent='整句练习';
        function select(isFull) { if(SpeechPractice.recording) SpeechPractice.stopRecording(); SpeechPractice.stopPlayback(); parts.hidden=isFull;full.hidden=!isFull;partButton.setAttribute('aria-pressed',String(!isFull));fullButton.setAttribute('aria-pressed',String(isFull)); }
        partButton.onclick=()=>select(false);fullButton.onclick=()=>select(true);select(false);
      }
    }
    function navigate(index) {
      if(SpeechPractice.recording) SpeechPractice.stopRecording();
      SpeechPractice.stopPlayback(); current=index;
      cards.forEach((c,i)=>c.hidden=i!==current);
      document.getElementById('current-sentence').textContent=`第 ${current+1} / ${data.length} 组`;
      document.getElementById('prev-sentence').disabled=current===0;
      document.getElementById('next-sentence').disabled=current===data.length-1;
    }
    document.getElementById('prev-sentence').onclick=()=>navigate(Math.max(0,current-1));
    document.getElementById('next-sentence').onclick=()=>navigate(Math.min(data.length-1,current+1));
    navigate(0);progress();
  } catch(e) { document.getElementById('sentences-container').textContent=e.message || '页面加载失败，请刷新。'; }
})();
