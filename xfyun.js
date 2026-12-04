'use strict';
// 讯飞语音评测（ISE 流式版）客户端。仅使用 Node 内置模块 + 全局 WebSocket，无第三方依赖。
// 协议参考：https://www.xfyun.cn/doc/voiceservice/ise/ise_protocol.html
const crypto = require('node:crypto');

const HOST = 'ise-api.xfyun.cn';
const PATH = '/v2/open-ise';

function authUrl(apiKey, apiSecret) {
  const date = new Date().toUTCString();
  const signatureOrigin = `host: ${HOST}\ndate: ${date}\nGET ${PATH} HTTP/1.1`;
  const signature = crypto.createHmac('sha256', apiSecret).update(signatureOrigin).digest('base64');
  const authorizationOrigin = `api_key="${apiKey}", algorithm="hmac-sha256", headers="host date request-line", signature="${signature}"`;
  const authorization = Buffer.from(authorizationOrigin, 'utf8').toString('base64');
  return `wss://${HOST}${PATH}?authorization=${encodeURIComponent(authorization)}&date=${encodeURIComponent(date)}&host=${HOST}`;
}

function businessFor(text) {
  return {
    sub: 'ise',
    ent: 'en_vip',
    category: 'read_sentence',
    cmd: 'ssb',
    text: '\uFEFF' + text,
    tte: 'utf-8',
    ttp_skip: true,
    aue: 'raw',
    auf: 'audio/L16;rate=16000',
    rstcd: 'utf8',
    result_level: 'entirety',
    extra_ability: 'multi_dimension',
    ise_unite: '1',
    plev: '0',
    check_type: 'common',
    grade: 'middle',
    group: 'pupil'
  };
}

// 静音/噪音占位词：讯飞在检测到静音或噪音时会在词间插入 sil / silv / fil 等标记，需过滤。
const SILENCE = /^(sil|silv|fil)$/i;

// 解析讯飞返回的 XML 评测结果（base64 解码后为 XML，非 JSON）。
function parseIseXml(xml) {
  const out = { totalScore: null, words: [], transcript: '', category: null, raw: xml };
  if (typeof xml !== 'string') return out;
  const cat = /<read_(syllable|word|sentence|chapter)\b/.exec(xml);
  if (cat) out.category = 'read_' + cat[1];
  // 总分：文档顺序中第一个 total_score 属性（read_chapter / read_word 层级）。
  const score = /total_score="([\d.]+)"/.exec(xml);
  if (score) out.totalScore = Math.round(parseFloat(score[1]));
  // 识别文字：<sentence content="..."> 为引擎实际识别内容。
  const sentences = [];
  const sentRe = /<sentence\b[^>]*\bcontent="([^"]*)"/g;
  let s;
  while ((s = sentRe.exec(xml)) !== null) if (s[1].trim()) sentences.push(s[1].trim());
  out.transcript = sentences.join(' ').split(/\s+/).filter(w => w && !SILENCE.test(w)).join(' ');
  // 逐词结果：content / total_score / dp_message。
  const wordRe = /<word\b([^>]*)\/?>/g;
  let m;
  while ((m = wordRe.exec(xml)) !== null) {
    const attrs = {};
    const attrRe = /(\w+)="([^"]*)"/g;
    let a;
    while ((a = attrRe.exec(m[1])) !== null) attrs[a[1]] = a[2];
    const content = (attrs.content || '').trim();
    if (!content || SILENCE.test(content)) continue;
    out.words.push({
      content,
      score: attrs.total_score != null && attrs.total_score !== '' ? Math.round(parseFloat(attrs.total_score)) : null,
      dpMessage: attrs.dp_message != null && attrs.dp_message !== '' ? parseInt(attrs.dp_message, 10) : 0
    });
  }
  return out;
}

function decodeResult(payloadData) {
  // payloadData 为 base64 字符串（讯飞实际返回 XML）或对象（兜底 JSON）。
  if (typeof payloadData === 'string' && payloadData) {
    const text = Buffer.from(payloadData, 'base64').toString('utf8');
    if (text.trim().startsWith('<')) return parseIseXml(text);
    try { return parseJsonResult(JSON.parse(text)); } catch { return null; }
  }
  if (payloadData && typeof payloadData === 'object') return parseJsonResult(payloadData);
  return null;
}

function parseJsonResult(decoded) {
  // 兜底：若个别版本返回 JSON，沿用 rec_paper 结构解析。
  const frame = (decoded && decoded.frame) || decoded || {};
  const recPaper = frame.rec_paper || {};
  const category = Object.keys(recPaper).find(k => /^read_/.test(k)) || null;
  const paper = category ? recPaper[category] : null;
  if (!paper || typeof paper !== 'object') return { totalScore: null, words: [], transcript: '', category, raw: decoded };
  const totalScore = typeof paper.total_score === 'number' ? Math.round(paper.total_score) : null;
  const words = [];
  (function walk(node) {
    if (!node || typeof node !== 'object') return;
    if (Array.isArray(node)) { for (const n of node) walk(n); return; }
    if (typeof node.content === 'string' && typeof node.total_score === 'number') {
      words.push({ content: node.content.trim(), score: Math.round(node.total_score), dpMessage: typeof node.dp_message === 'number' ? node.dp_message : 0 });
    }
    for (const k of Object.keys(node)) walk(node[k]);
  })(paper.rec_paper || paper);
  return { totalScore, words, transcript: '', category, raw: decoded };
}

function assess({ appId, apiKey, apiSecret, pcm, text, WebSocketImpl, timeoutMs = 60000 }) {
  const WS = WebSocketImpl || globalThis.WebSocket;
  if (!WS) return Promise.reject(new Error('当前 Node 版本不支持 WebSocket，请升级到 Node 22 以上'));
  return new Promise((resolve, reject) => {
    const ws = new WS(authUrl(apiKey, apiSecret));
    let result = null;
    let settled = false;
    const timer = setTimeout(() => finish(new Error('评测超时，请稍后重试')), timeoutMs);
    function finish(err) {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      try { ws.close(); } catch {}
      if (err) reject(err);
      else if (result) resolve(result);
      else reject(new Error('未获得评测结果，请稍后重试'));
    }
    ws.onopen = () => {
      try {
        ws.send(JSON.stringify({
          common: { app_id: String(appId) },
          business: businessFor(text),
          data: { status: 0, data: '' }
        }));
        const FRAME = 1280;
        const parts = [];
        for (let i = 0; i < pcm.length; i += FRAME) parts.push(pcm.subarray(i, Math.min(i + FRAME, pcm.length)));
        if (!parts.length) parts.push(Buffer.alloc(0));
        for (let i = 0; i < parts.length; i++) {
          const isFirst = i === 0;
          const isLast = i === parts.length - 1;
          const chunk = parts[i];
          if (isFirst && isLast) {
            ws.send(JSON.stringify({ business: { cmd: 'auw', aus: 1 }, data: { status: 1, data: chunk.toString('base64') } }));
            ws.send(JSON.stringify({ business: { cmd: 'auw', aus: 4 }, data: { status: 2, data: '' } }));
          } else {
            ws.send(JSON.stringify({ business: { cmd: 'auw', aus: isFirst ? 1 : (isLast ? 4 : 2) }, data: { status: isLast ? 2 : 1, data: chunk.toString('base64') } }));
          }
        }
      } catch (e) { finish(e); }
    };
    ws.onmessage = (event) => {
      try {
        const msg = JSON.parse(typeof event.data === 'string' ? event.data : String(event.data));
        if (typeof msg.code === 'number' && msg.code !== 0) { finish(new Error('讯飞评测错误 ' + msg.code + '：' + (msg.message || '未知错误'))); return; }
        const payload = msg.data;
        if (!payload || payload.status !== 2) return;
        const parsed = decodeResult(payload.data);
        if (parsed && parsed.totalScore != null) result = parsed;
        finish(null);
      } catch (e) { finish(e); }
    };
    ws.onerror = () => finish(new Error('无法连接讯飞评测服务，请检查网络'));
    ws.onclose = () => { if (!settled) finish(new Error('讯飞评测连接已关闭，未获得结果')); };
  });
}

module.exports = { assess, parseIseXml, authUrl };
