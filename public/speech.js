(function () {
  'use strict';
  const panels = new Set();
  let activeAudio = null, activeRecording = null, speechVersion = 0;
  const synth = window.speechSynthesis;
  function stopPlayback() {
    speechVersion++;
    if (synth) synth.cancel();
    if (activeAudio) activeAudio.pause();
    activeAudio = null;
    document.querySelectorAll('audio').forEach(a => a.pause());
  }
  document.addEventListener('play', e => {
    if (!(e.target instanceof HTMLAudioElement)) return;
    if (activeRecording) { e.target.pause(); return; }
    if (activeAudio && activeAudio !== e.target) activeAudio.pause();
    if (synth) synth.cancel();
    activeAudio = e.target;
  }, true);
  function browserSpeak(text, slow, status, onStart) {
    stopPlayback();
    if (!synth || !window.SpeechSynthesisUtterance) throw new Error('当前浏览器没有语音合成，请播放已有音频或更换浏览器。');
    const utterance = new SpeechSynthesisUtterance(text);
    const voices = synth.getVoices();
    const voice = voices.find(v => /^en[-_]US/i.test(v.lang)) || voices.find(v => /^en/i.test(v.lang));
    if (voice) utterance.voice = voice;
    utterance.lang = 'en-US'; utterance.rate = slow ? 0.65 : 0.9;
    const version = speechVersion;
    utterance.onstart = () => { status('正在使用免费浏览器朗读。'); if (onStart) onStart(); };
    utterance.onend = () => { if (version === speechVersion) status('朗读完成。'); };
    utterance.onerror = e => { if (version === speechVersion && e.error !== 'interrupted' && e.error !== 'canceled') status('浏览器朗读失败，请检查是否安装英语语音，或使用已有音频。', true); };
    // Retain the utterance for browsers that otherwise garbage-collect callbacks.
    window.SpeechPractice.currentUtterance = utterance;
    synth.speak(utterance);
  }
  function create(parent, tag, className, text) {
    const el = document.createElement(tag);
    if (className) el.className = className;
    if (text !== undefined) el.textContent = text;
    parent.appendChild(el);
    return el;
  }
  function recognitionMessage(code) {
    return ({ network: '浏览器识别服务连接失败，请检查网络后重试。', 'not-allowed': '语音识别未获授权，请在浏览器允许麦克风。', 'service-not-allowed': '当前浏览器的语音识别服务不可用，请尝试 Chrome。', 'audio-capture': '语音识别无法使用麦克风。', 'no-speech': '未识别到英文，请在安静环境中重新朗读。' })[code] || '没有得到识别结果。请检查浏览器支持与网络，然后重试。';
  }
  function blobToBase64(blob) {
    return new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => resolve(typeof reader.result === 'string' ? reader.result.split(',')[1] || '' : '');
      reader.onerror = () => reject(new Error('读取录音失败'));
      reader.readAsDataURL(blob);
    });
  }
  async function blobToPcm16k(blob) {
    // 将浏览器录音（webm/opus 等）解码并重采样为 16kHz 单声道 16bit PCM，供讯飞评测使用。
    const AC = window.AudioContext || window.webkitAudioContext;
    if (!AC) return null;
    const arrayBuffer = await blob.arrayBuffer();
    const ctx = new AC();
    let decoded;
    try { decoded = await ctx.decodeAudioData(arrayBuffer); }
    catch { return null; }
    finally { try { ctx.close(); } catch {} }
    if (!decoded) return null;
    const targetRate = 16000;
    const length = Math.max(1, Math.ceil(decoded.duration * targetRate));
    const offline = new OfflineAudioContext(1, length, targetRate);
    const src = offline.createBufferSource();
    src.buffer = decoded;
    src.connect(offline.destination);
    src.start(0);
    const rendered = await offline.startRendering();
    const samples = rendered.getChannelData(0);
    const pcm = new Int16Array(samples.length);
    for (let i = 0; i < samples.length; i++) {
      const v = Math.max(-1, Math.min(1, samples[i]));
      pcm[i] = v < 0 ? v * 0x8000 : v * 0x7fff;
    }
    return pcm;
  }
  function int16ToBase64(pcm) {
    return blobToBase64(new Blob([pcm.buffer], { type: 'application/octet-stream' }));
  }
  async function assessPronunciation(blob, text) {
    // 服务未配置或不可用时返回 null，由调用方回退到浏览器识别。
    try {
      const pcm = await blobToPcm16k(blob);
      if (!pcm || !pcm.length) return null;
      const audioBase64 = await int16ToBase64(pcm);
      if (!audioBase64) return null;
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), 60000);
      const res = await fetch('/api/pronounce', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ audioBase64, expectedText: text }), signal: controller.signal });
      clearTimeout(timer);
      if (res.status === 401) { location.replace('/'); return null; }
      if (!res.ok) return null;
      const data = await res.json();
      return data && Array.isArray(data.words) ? data : null;
    } catch { return null; }
  }
  function mapPronunciation(result) {
    const words = (result.words || []).map(w => {
      const content = String(w.content || '').trim();
      const score = typeof w.score === 'number' ? w.score : null;
      const dp = typeof w.dpMessage === 'number' ? w.dpMessage : 0;
      if (dp === 1) return { word: content, status: 'red', reason: '未读出该词', matched: null };
      if (score == null) return { word: content, status: 'black', reason: '发音可能有偏差，建议回听', matched: null };
      if (score >= 80) return { word: content, status: 'green', reason: '发音正确', matched: null };
      if (score >= 60) return { word: content, status: 'black', reason: '发音一般，建议回听', matched: null };
      return { word: content, status: 'red', reason: '发音错误', matched: null };
    }).filter(w => w.word);
    const score = typeof result.score === 'number' ? Math.round(result.score) : null;
    const transcript = typeof result.transcript === 'string' && result.transcript ? result.transcript : words.map(w => w.word).join(' ');
    return { words, score, transcript, extraWords: [], reliable: true, reasons: [] };
  }
  function renderPronunciation(assessment, mapped) {
    assessment.replaceChildren();
    const scoreRow = create(assessment, 'div', 'ep-score');
    create(scoreRow, 'strong', '', mapped.score == null ? '—' : mapped.score + '%');
    create(scoreRow, 'span', '', '发音评分（讯飞语音评测）');
    if (!mapped.reliable) create(assessment, 'p', 'ep-note', '提示：' + (mapped.reasons.length ? mapped.reasons.join('；') : '录音与句子可能不匹配，建议重读。'));
    create(assessment, 'p', 'ep-note', '根据音素级发音评估，仅供练习参考，不能作为正式成绩。');
    const legend = create(assessment, 'div', 'ep-legend');
    create(legend, 'span', 'ep-green', '绿色：发音正确'); create(legend, 'span', 'ep-black', '黑色：发音一般'); create(legend, 'span', 'ep-red', '红色：发音错误或漏读');
    const wordBox = create(assessment, 'div');
    for (const w of mapped.words) { const el = create(wordBox, 'span', 'ep-word ep-' + w.status, w.word); el.title = w.reason; }
    if (mapped.transcript) { create(assessment, 'p', 'ep-note', '识别文字：'); create(assessment, 'div', 'ep-transcript', mapped.transcript); }
    if (mapped.extraWords.length) create(assessment, 'p', 'ep-red', '额外识别的词：' + mapped.extraWords.join(' '));
  }
  async function attachAiFeedback(container, payload) {
    const note = create(container, 'p', 'ep-ai');
    create(note, 'strong', '', 'AI 点评');
    const text = create(note, 'span', '', '：生成中…');
    let feedback = null;
    try {
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), 15000);
      const res = await fetch('/api/feedback', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(payload), signal: controller.signal });
      clearTimeout(timer);
      if (res.status === 401) { location.replace('/'); return; }
      if (!res.ok) { feedback = null; }
      else { const data = await res.json(); feedback = data && data.feedback ? data.feedback : null; }
    } catch { feedback = null; }
    if (!note.isConnected) return;
    if (!feedback) { note.remove(); return; }
    text.textContent = '：' + feedback;
  }
  function mount(host, config) {
    const panel = create(host, 'section', 'ep-practice');
    create(panel, 'h3', '', config.title || '朗读练习');
    create(panel, 'p', 'ep-reference', config.text);
    const actions = create(panel, 'div', 'ep-actions');
    const button = label => { const b = create(actions, 'button', 'ep-button', label); b.type = 'button'; return b; };
    const play = button('▶ 播放示范'), slow = button('慢速播放'), prepare = button('获取音频'), record = button('● 开始朗读');
    record.classList.add('ep-record');
    create(panel, 'p', 'ep-note', '开始后请等到“可以朗读了”再读，读完点击停止。录音只在当前页面用于回放；免费识别可能由浏览器发送到其语音服务，需联网。');
    const statusEl = create(panel, 'p', 'ep-status'); statusEl.setAttribute('role', 'status');
    const modelBox = create(panel, 'div', 'ep-model');
    const modelLabel = create(modelBox, 'span', 'ep-note', config.audioUrl ? '已生成的示范音频 · 可播放或下载' : '示范音频 · 可使用免费浏览器朗读');
    const modelAudio = create(modelBox, 'audio'); modelAudio.controls = true; modelAudio.preload = 'none';
    const download = create(modelBox, 'a', 'ep-download', '下载示范音频');
    const fileInputLabel = create(modelBox, 'label', 'ep-upload', '替换本段示范音频（可选）：');
    const fileInput = create(fileInputLabel, 'input'); fileInput.type = 'file'; fileInput.accept = 'audio/*';
    const feedback = create(panel, 'div', 'ep-feedback'); feedback.hidden = true; feedback.setAttribute('aria-live','polite');
    let source = config.audioUrl || '', sourceBlob = null, recordingUrl = null, disposed = false, session = null, fetching = false;
    const status = (msg, error = false) => { if (disposed) return; statusEl.textContent = msg; statusEl.classList.toggle('error', error); };
    const logPlay = (slow, sourceType) => { if (window.recordEvent) window.recordEvent('audio_play', { unit: config.id, reference: config.text, slow, source: sourceType }); };
    modelAudio.onplay = () => { if (!modelAudio.paused) logPlay(modelAudio.playbackRate < 1, source.startsWith('blob:') ? 'prepared-or-uploaded' : 'generated-wav'); };
    function setSource(url, label, extension = 'wav') {
      source = url; modelAudio.src = url; modelAudio.hidden = false;
      download.href = url; download.download = (config.filename || 'model-audio').replace(/\.[^.]+$/, '') + '.' + extension;
      download.hidden = false; modelLabel.textContent = label;
    }
    if (source) setSource(source, '已生成的示范音频 · 可播放或下载');
    else { modelAudio.hidden = true; download.hidden = true; }
    async function playModel(isSlow) {
      if (activeRecording) return status('请先结束当前朗读，再播放示范。', true);
      stopPlayback();
      if (source) {
        modelAudio.playbackRate = isSlow ? 0.75 : 1;
        try { await modelAudio.play(); status(isSlow ? '正在慢速播放示范音频。' : '正在播放示范音频。'); return; }
        catch { status('音频暂时无法播放，尝试浏览器朗读。'); }
      }
      try { browserSpeak(config.text, isSlow, status, () => logPlay(isSlow, 'browser')); }
      catch (e) { status(e.message, true); }
    }
    play.onclick = () => playModel(false); slow.onclick = () => playModel(true);
    modelAudio.onerror = () => status('示范音频无法加载，请检查网络或点击播放示范使用浏览器朗读。', true);
    prepare.onclick = async () => {
      if (activeRecording) return status('请先结束当前朗读。',true);
      if (fetching) return;
      fetching = true; prepare.disabled = true; status('正在获取音频…');
      try {
        const res = await fetch('/api/tts', { method:'POST', headers:{'Content-Type':'application/json'}, body:JSON.stringify({ text:config.text }) });
        if (res.status === 401) { location.replace('/'); return; }
        if (res.status === 422) { browserSpeak(config.text, false, status, () => logPlay(false, 'browser')); modelLabel.textContent = '免费浏览器朗读 · 不生成可下载文件'; return; }
        if (!res.ok || !/^audio\//i.test(res.headers.get('Content-Type') || '')) throw new Error('服务器未返回有效音频，请重试或直接点击播放示范。');
        const blob = await res.blob();
        if (!blob.size) throw new Error('音频为空，请重试。');
        if (disposed) return;
        if (sourceBlob) URL.revokeObjectURL(sourceBlob);
        sourceBlob = URL.createObjectURL(blob);
        setSource(sourceBlob, '音频已就绪 · 可回放或下载', /mpeg/.test(blob.type) ? 'mp3' : 'wav');
        await playModel(false);
      } catch (e) { status(e.message || '无法获取音频。', true); }
      finally { fetching = false; prepare.disabled = false; }
    };
    fileInput.onchange = () => {
      const f = fileInput.files[0];
      if (!f) return;
      if (activeRecording) return status('请先结束朗读，再替换示范音频。',true);
      if (f.size > 20 * 1024 * 1024 || !f.type.startsWith('audio/')) return status('请选择 20 MB 以下的音频文件。',true);
      stopPlayback();
      if (sourceBlob) URL.revokeObjectURL(sourceBlob);
      sourceBlob = URL.createObjectURL(f);
      setSource(sourceBlob, '本段上传的示范音频 · 仅在当前页面使用', f.name.split('.').pop());
      status('示范音频已替换。');
    };
    function release(s) {
      clearTimeout(s.timer); clearInterval(s.countdown); clearTimeout(s.recognitionWait);
      if (s.stream) s.stream.getTracks().forEach(t=>t.stop());
      if (s.recognition) { try { s.recognition.abort(); } catch {} }
      if (activeRecording === widget) activeRecording = null;
      record.disabled = false; record.textContent = '● 开始朗读'; record.classList.remove('is-recording');
    }
    function stop() {
      const s = session;
      if (!s || s.finishing || s.cancelled) return;
      s.finishing = true; clearTimeout(s.timer); clearInterval(s.countdown);
      record.disabled = true; record.textContent = '正在处理…';
      status('已停止，正在准备录音回放和识别反馈…');
      if (s.recognition) { try { s.recognition.stop(); } catch {} }
      if (s.recorder && s.recorder.state !== 'inactive') s.recorder.stop();
      else if (!s.recorder) { s.cancelled = true; release(s); }
      if (s.stream) s.stream.getTracks().forEach(t=>t.stop());
    }
    function beginRecognition(s) {
      const Recognition = window.SpeechRecognition || window.webkitSpeechRecognition;
      if (!Recognition) { s.sttError = 'unsupported'; s.sttDone = Promise.resolve(''); status('可以朗读了。当前浏览器不支持识别，结束后可回听录音。'); return; }
      const rec = new Recognition(); s.recognition = rec;
      rec.lang='en-US'; rec.continuous=true; rec.interimResults=true; rec.maxAlternatives=1;
      s.sttDone = new Promise(resolve => { s.resolveRecognition=resolve; });
      rec.onstart = () => { if (!s.finishing && !s.cancelled) status('可以朗读了。读完点击“停止朗读”。'); };
      rec.onresult = e => {
        const finals = [], interims = [];
        for (let i=0; i<e.results.length; i++) (e.results[i].isFinal ? finals : interims).push(e.results[i][0].transcript);
        s.transcript = finals.join(' ').trim();
        if (!s.finishing) status('识别中：' + [...finals,...interims].join(' '));
      };
      rec.onerror = e => { s.sttError=e.error; s.resolveRecognition(s.transcript || ''); if (!s.finishing && !s.cancelled) status('录音继续中；' + recognitionMessage(e.error), true); };
      rec.onend = () => { s.resolveRecognition(s.transcript || ''); if (!s.finishing && !s.cancelled) status('识别已结束；可点击停止查看反馈，也可继续完成录音。'); };
      try { rec.start(); }
      catch { s.sttError='unsupported'; s.resolveRecognition(''); status('可以朗读了。识别未启动，结束后仍可回听录音。'); }
    }
    async function finished(s) {
      if (s.cancelled || disposed) return release(s);
      s.finishing = true;
      clearTimeout(s.timer); clearInterval(s.countdown);
      if (s.recognition) { try { s.recognition.stop(); } catch {} }
      if (s.stream) s.stream.getTracks().forEach(t=>t.stop());
      const blob = new Blob(s.chunks, {type:s.recorder.mimeType || 'audio/webm'});
      if (!blob.size) { release(s); return status('录音过短或为空，请重新朗读。',true); }
      if (recordingUrl) URL.revokeObjectURL(recordingUrl);
      recordingUrl = URL.createObjectURL(blob);
      // The microphone is already closed. Allow replay while recognition finishes.
      if (activeRecording === widget) activeRecording = null;
      feedback.replaceChildren(); feedback.hidden=false;
      create(feedback,'h4','','朗读反馈');
      create(feedback,'p','ep-note','你的录音（刷新或退出后清除）');
      const replay=create(feedback,'audio'); replay.controls=true; replay.src=recordingUrl;
      const assessment=create(feedback,'div');
      create(assessment,'p','ep-note','正在评估发音…');
      const opResult = await assessPronunciation(blob, config.text);
      if (s.cancelled || disposed) return release(s);
      if (opResult) {
        const mapped = mapPronunciation(opResult);
        renderPronunciation(assessment, mapped);
        attachAiFeedback(assessment, { reference: config.text, transcript: mapped.transcript, score: mapped.score, words: mapped.words });
        release(s);
        status('录音已完成。可以回听并重新朗读。');
        feedback.scrollIntoView({behavior:'smooth',block:'nearest'});
        const report={ unit:config.id, reference:config.text, transcript:mapped.transcript, score:mapped.score, words:mapped.words, extraWords:mapped.extraWords, provider:'xfyun', recognitionError:null, reliable:mapped.reliable, reasons:mapped.reasons };
        if (window.recordEvent) window.recordEvent('reading_complete',report);
        if (config.onComplete) config.onComplete(report);
        return;
      }
      assessment.replaceChildren();
      create(assessment,'p','ep-note','正在等待英文识别结果…');
      const transcript = await Promise.race([s.sttDone || Promise.resolve(''), new Promise(resolve => { s.recognitionWait=setTimeout(()=>resolve(s.transcript || ''),8000); })]);
      if (s.cancelled || disposed) return release(s);
      const result = transcript.trim() ? ReadingAlignment.compare(config.text,transcript) : null;
      assessment.replaceChildren();
      if (result && result.score !== null) {
        const scoreRow=create(assessment,'div','ep-score');
        create(scoreRow,'strong','',result.score + '%');
        create(scoreRow,'span','','文本匹配参考值');
        create(assessment,'p','ep-note','根据语音识别文字与原句比较；不能测量音素准确度、重音或语调，也不能作为正式发音成绩。');
        const legend=create(assessment,'div','ep-legend');
        create(legend,'span','ep-green','绿色：识别一致'); create(legend,'span','ep-black','黑色：近似，需确认'); create(legend,'span','ep-red','红色：不同词或未识别到');
        const wordBox=create(assessment,'div');
        for (const w of result.words) { const el=create(wordBox,'span','ep-word ep-'+w.status,w.word); el.title=w.reason+(w.matched ? '；识别到：'+w.matched : ''); }
        create(assessment,'p','ep-note','识别文字：'); create(assessment,'div','ep-transcript',transcript);
        if (result.extraWords.length) create(assessment,'p','ep-red','额外识别的词：'+result.extraWords.join(' '));
        create(assessment,'p','', result.score>=85 ? '原句与识别文字匹配较好，继续保持练习。' : '建议先听示范，再练习标红或标黑的部分。');
        attachAiFeedback(assessment, { reference: config.text, transcript, score: result.score, words: result.words });
      } else {
        create(assessment,'p','','本次没有可用识别结果，暂不评分。');
        create(assessment,'p','ep-note',s.sttError==='unsupported' ? '当前浏览器不支持免费英文识别，请尝试 Chrome；服务可用性还取决于网络。' : recognitionMessage(s.sttError));
      }
      release(s);
      status('录音已完成。可以回听并重新朗读。');
      feedback.scrollIntoView({behavior:'smooth',block:'nearest'});
      const report={ unit:config.id, reference:config.text, transcript:transcript || '', score:result ? result.score : null, words:result ? result.words : [], extraWords:result ? result.extraWords : [], provider:'browser-text-alignment', recognitionError:s.sttError || null };
      if (window.recordEvent) window.recordEvent('reading_complete',report);
      if (config.onComplete) config.onComplete(report);
    }
    record.onclick = async () => {
      if (session && !session.finishing && !session.cancelled) return stop();
      if (activeRecording) return status('请先结束其他段落的朗读。',true);
      if (!window.isSecureContext || !navigator.mediaDevices || !window.MediaRecorder) return status('录音需要 HTTPS 或 localhost，请用启动脚本打开，并允许麦克风。',true);
      activeRecording=widget; stopPlayback(); record.disabled=true; status('正在请求麦克风权限…');
      const s={chunks:[], transcript:'', cancelled:false, finishing:false}; session=s;
      try {
        s.stream=await navigator.mediaDevices.getUserMedia({audio:true});
        if (s.cancelled || disposed) return release(s);
        const mime=['audio/webm;codecs=opus','audio/mp4','audio/ogg;codecs=opus'].find(t=>MediaRecorder.isTypeSupported(t));
        s.recorder=new MediaRecorder(s.stream,mime ? {mimeType:mime} : undefined);
        s.recorder.ondataavailable=e=>{if(e.data.size) s.chunks.push(e.data);};
        s.recorder.onstop=()=>finished(s).catch(()=>{ release(s); status('反馈处理失败，请重试。',true); });
        s.recorder.onerror=()=>{ s.cancelled=true; release(s); status('录音出现错误，请重试。',true); };
        s.recorder.start(250);
        record.disabled=false; record.textContent='■ 停止朗读'; record.classList.add('is-recording');
        status('录音已开始，正在连接英文识别…'); beginRecognition(s);
        s.timer=setTimeout(stop,60000);
      } catch (e) {
        s.cancelled=true; release(s);
        status(e.name==='NotAllowedError' ? '麦克风未获授权。请在浏览器地址栏允许麦克风后重试。' : e.name==='NotFoundError' ? '没有找到麦克风，请连接设备。' : '录音无法启动，请检查设备与浏览器。',true);
      }
    };
    const widget={panel, stop, dispose() {
      disposed=true;
      if (session) { session.cancelled=true; if(session.recorder && session.recorder.state!=='inactive') { try { session.recorder.stop(); } catch {} } release(session); }
      modelAudio.pause(); if (sourceBlob) URL.revokeObjectURL(sourceBlob); if(recordingUrl) URL.revokeObjectURL(recordingUrl);
      panels.delete(widget);
    }};
    panels.add(widget);
    return widget;
  }
  window.SpeechPractice={ mount, stopPlayback, get recording(){return !!activeRecording;}, stopRecording(){if(activeRecording) activeRecording.stop();}, disposeAll(){stopPlayback(); [...panels].forEach(p=>p.dispose());} };
  window.addEventListener('pagehide',()=>window.SpeechPractice.disposeAll());
})();
