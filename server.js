'use strict';
// No third-party packages. Only public/ is exposed to the browser.
const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const { createStore } = require('./store');
const analytics = require('./analytics');
const { workbook } = require('./xlsx');
const xfyun = require('./xfyun');
const PUBLIC = path.join(__dirname, 'public');
const MIME = { '.html': 'text/html; charset=utf-8', '.js': 'application/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.json': 'application/json; charset=utf-8', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.png': 'image/png', '.wav': 'audio/wav', '.mp3': 'audio/mpeg', '.svg': 'image/svg+xml' };
const sentences = JSON.parse(fs.readFileSync(path.join(PUBLIC, 'sentences/data.json'), 'utf8'));
const audioMap = new Map();
for (const s of sentences) {
  const base = `sentence_${String(s.id).padStart(2, '0')}`;
  audioMap.set(s.text.trim(), `${base}.wav`);
  (s.parts || []).forEach((p, i) => audioMap.set(p.text.trim(), `${base}_part${i + 1}.wav`));
}

function createApp(options = {}) {
  const dataDir = options.dataDir || path.join(__dirname, 'data');
  const env = options.env || process.env;
  const fetchImpl = options.fetchImpl || fetch;
  const store = options.store || createStore({ dataDir, env, fetchImpl });
  const sessions = new Map();
  const adminSessions = new Map();
  const attempts = new Map();
  const ttl = options.sessionTtl || 12 * 60 * 60 * 1000;
  const adminPassword = options.adminPassword || env.ADMIN_PASSWORD || crypto.randomBytes(12).toString('hex');
  const secure = options.secureCookies === undefined ? env.COOKIE_SECURE === '1' : options.secureCookies;
  function json(res, status, value, headers = {}) {
    const body = Buffer.from(JSON.stringify(value));
    res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', 'Content-Length': body.length, 'Cache-Control': 'no-store', ...headers });
    res.end(body);
  }
  function cookie(name, value, age = 43200) {
    return `${name}=${value}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${age}${secure ? '; Secure' : ''}`;
  }
  function token(req, name) {
    const part = (req.headers.cookie || '').split(';').find(p => p.trim().startsWith(name + '='));
    return part ? part.trim().slice(name.length + 1) : '';
  }
  function session(req, map, name) {
    const key = token(req, name);
    const s = map.get(key);
    if (s && s.expires > Date.now()) return s;
    map.delete(key);
    return null;
  }
  function record(s, eventType, pageId, details = {}, clientTimestamp = '', eventId = crypto.randomUUID()) {
    return store.add({ eventId, studentCode: s.studentCode, sessionId: s.sessionId, eventType, pageId, clientTimestamp, serverTimestamp: new Date().toISOString(), details });
  }
  async function readJson(req, maxSize = 128 * 1024) {
    let size = 0;
    const chunks = [];
    for await (const chunk of req) {
      size += chunk.length;
      if (size > maxSize) throw Object.assign(new Error('请求内容过大'), { status: 413 });
      chunks.push(chunk);
    }
    let data;
    try { data = JSON.parse(Buffer.concat(chunks).toString('utf8') || '{}'); }
    catch { throw Object.assign(new Error('无效的 JSON'), { status: 400 }); }
    if (!data || typeof data !== 'object' || Array.isArray(data)) throw Object.assign(new Error('无效的请求'), { status: 400 });
    return data;
  }
  function csvCell(value) {
    let text = value == null ? '' : typeof value === 'object' ? JSON.stringify(value) : String(value);
    if (/^[=+@\-\t\r]/.test(text)) text = "'" + text;
    return '"' + text.replace(/"/g, '""') + '"';
  }
  function sendFile(req, res, file, attachment) {
    const stat = fs.statSync(file);
    const extension = path.extname(file);
    const headers = { 'Content-Type': MIME[extension] || 'application/octet-stream', 'Accept-Ranges': 'bytes', 'Cache-Control': ['.html','.js','.css'].includes(extension) ? 'no-store' : 'private, max-age=3600' };
    if (attachment) headers['Content-Disposition'] = `inline; filename="${path.basename(file)}"`;
    let start = 0, end = stat.size - 1, status = 200;
    if (req.headers.range) {
      const m = /^bytes=(\d*)-(\d*)$/.exec(req.headers.range);
      if (!m || (!m[1] && !m[2])) { res.writeHead(416, { 'Content-Range': `bytes */${stat.size}` }); return res.end(); }
      if (!m[1]) start = Math.max(0, stat.size - Number(m[2]));
      else { start = Number(m[1]); if (m[2]) end = Math.min(end, Number(m[2])); }
      if (start > end || start >= stat.size) { res.writeHead(416, { 'Content-Range': `bytes */${stat.size}` }); return res.end(); }
      status = 206;
      headers['Content-Range'] = `bytes ${start}-${end}/${stat.size}`;
    }
    headers['Content-Length'] = Math.max(0, end - start + 1);
    res.writeHead(status, headers);
    if (req.method === 'HEAD') return res.end();
    const stream = fs.createReadStream(file, { start, end });
    stream.on('error', () => res.destroy());
    stream.pipe(res);
  }
  const server = http.createServer(async (req, res) => {
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Referrer-Policy', 'same-origin');
    try {
      const url = new URL(req.url, 'http://localhost');
      const route = decodeURIComponent(url.pathname);
      if (req.method === 'POST') {
        // Only same-origin browser writes; command-line clients may omit Origin.
        if (req.headers.origin && new URL(req.headers.origin).host !== req.headers.host) return json(res, 403, { message: '请求来源不允许' });
        const data = await readJson(req, route === '/api/pronounce' ? 8 * 1024 * 1024 : 128 * 1024);
        if (route === '/api/login' || route === '/api/admin/login') {
          const rateKey = req.socket.remoteAddress + route;
          const now = Date.now();
          const failed = (attempts.get(rateKey) || []).filter(t => now - t < 60000);
          if (failed.length >= 10) return json(res, 429, { message: '尝试过于频繁，请一分钟后重试' });
          const studentCode = typeof data.studentCode === 'string' ? data.studentCode.trim() : '';
          const isAdmin = route.includes('/admin/');
          const valid = isAdmin ? data.password === adminPassword : /^\d{1,32}$/.test(studentCode) && data.password === 'sl123456';
          if (!valid) { attempts.set(rateKey, [...failed, now]); return json(res, 401, { message: isAdmin ? '管理员密码错误' : '学号或密码错误，请输入数字学号及正确密码' }); }
          attempts.delete(rateKey);
          const key = crypto.randomBytes(32).toString('hex');
          const s = { studentCode, sessionId: crypto.randomUUID(), expires: now + ttl };
          if (!isAdmin) await record(s, 'login', '/', {});
          const oldKey = token(req, isAdmin ? 'admin_token' : 'student_token');
          (isAdmin ? adminSessions : sessions).delete(oldKey);
          (isAdmin ? adminSessions : sessions).set(key, s);
          json(res, 200, { ok: true, studentCode, sessionId: s.sessionId }, { 'Set-Cookie': cookie(isAdmin ? 'admin_token' : 'student_token', key) });
          return;
        }
        if (route === '/api/logout') {
          const student = session(req, sessions, 'student_token');
          if (student) await record(student, 'logout', '/');
          sessions.delete(token(req, 'student_token'));
          return json(res, 200, { ok: true }, { 'Set-Cookie': cookie('student_token', '', 0) });
        }
        if (route === '/api/admin/logout') {
          adminSessions.delete(token(req, 'admin_token'));
          return json(res, 200, { ok: true }, { 'Set-Cookie': cookie('admin_token', '', 0) });
        }
        const student = session(req, sessions, 'student_token');
        if (!student) return json(res, 401, { message: '请先登录' });
        if (route === '/api/events') {
          if (!['page_view','page_usage','audio_play','question_answer','quiz_complete','reading_complete'].includes(data.eventType)) return json(res, 400, { message: '事件类型无效' });
          const details = data.details && typeof data.details === 'object' && !Array.isArray(data.details) ? { ...data.details } : {};
          if (data.eventType === 'page_usage') details.durationSeconds = Math.max(0, Math.min(30, Number(details.durationSeconds) || 0));
          if (data.eventType === 'reading_complete' && (typeof details.score !== 'number' || !Number.isFinite(details.score))) details.score = null;
          else if (data.eventType === 'reading_complete') details.score = Math.max(0, Math.min(100, details.score));
          const eventId = typeof data.eventId === 'string' && /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(data.eventId) ? data.eventId : crypto.randomUUID();
          await record(student, data.eventType, String(data.pageId || '').slice(0,80), details, String(data.clientTimestamp || '').slice(0,80), eventId);
          return json(res, 200, { ok: true });
        }
        if (route === '/api/pronounce') {
          const appId = String(env.XFYUN_APPID || '').trim();
          const apiKey = String(env.XFYUN_APIKEY || '').trim();
          const apiSecret = String(env.XFYUN_APISECRET || '').trim();
          if (!appId || !apiKey || !apiSecret) return json(res, 503, { message: '发音评估服务未配置', notConfigured: true });
          const audioBase64 = typeof data.audioBase64 === 'string' ? data.audioBase64 : '';
          const expectedText = typeof data.expectedText === 'string' ? data.expectedText.trim().slice(0, 500) : '';
          if (!audioBase64 || !expectedText) return json(res, 400, { message: '缺少录音或句子文本' });
          let pcm;
          try { pcm = Buffer.from(audioBase64, 'base64'); } catch { return json(res, 400, { message: '录音数据无效' }); }
          if (!pcm.length || pcm.length > 8 * 1024 * 1024) return json(res, 413, { message: '录音为空或过大' });
          try {
            const result = await xfyun.assess({ appId, apiKey, apiSecret, pcm, text: expectedText, WebSocketImpl: WebSocket });
            return json(res, 200, { provider: 'xfyun', score: result.totalScore, words: result.words, transcript: result.transcript || '' });
          } catch (e) {
            return json(res, 503, { message: e && e.message ? e.message : '发音评估服务暂时不可用，请稍后重试' });
          }
        }
        if (route === '/api/feedback') {
          const key = String(env.DEEPSEEK_API_KEY || '').trim();
          if (!key) return json(res, 200, { feedback: null });
          const reference = typeof data.reference === 'string' ? data.reference.trim().slice(0, 500) : '';
          const transcript = typeof data.transcript === 'string' ? data.transcript.trim().slice(0, 500) : '';
          if (!reference) return json(res, 400, { message: '缺少句子文本' });
          const score = typeof data.score === 'number' && Number.isFinite(data.score) ? Math.round(data.score) : null;
          const wordList = (Array.isArray(data.words) ? data.words : []).slice(0, 60).map(w => {
            const word = String(w.word || '').slice(0, 60);
            const status = w.status === 'green' ? '发音正确' : w.status === 'red' ? '发音错误或漏读' : w.status === 'black' ? '发音一般' : '未知';
            const reason = String(w.reason || '').slice(0, 120);
            return '- ' + word + '：' + status + (reason ? '（' + reason + '）' : '');
          }).join('\n');
          const prompt = '你是一位耐心的英语发音教练。请根据下面这名学生的英语跟读评估结果，用中文给出简短、具体、有鼓励性的点评和练习建议。\n' +
            '要求：只针对发音问题最明显的一两个词给出具体纠正方向（如某个音素、重音或连读）；控制在 3 句以内、80 字以内；不要罗列所有词，也不要复述评分。\n\n' +
            '示范句：' + reference + '\n' +
            '学生识别文字：' + (transcript || '（无）') + '\n' +
            '发音评分：' + (score == null ? '未知' : score + '%') + '\n' +
            '逐词评估：\n' + (wordList || '（无）') + '\n\n' +
            '请直接输出点评内容，不要任何前缀或解释。';
          try {
            const controller = new AbortController();
            const timer = setTimeout(() => controller.abort(), 15000);
            const resp = await fetchImpl('https://api.deepseek.com/chat/completions', {
              method: 'POST',
              headers: { 'Content-Type': 'application/json', 'Authorization': 'Bearer ' + key },
              body: JSON.stringify({ model: 'deepseek-chat', messages: [{ role: 'user', content: prompt }], max_tokens: 220, temperature: 0.7, stream: false }),
              signal: controller.signal,
            });
            clearTimeout(timer);
            if (!resp.ok) return json(res, 200, { feedback: null });
            const out = await resp.json();
            const content = out && out.choices && out.choices[0] && out.choices[0].message ? out.choices[0].message.content : '';
            return json(res, 200, { feedback: typeof content === 'string' && content.trim() ? content.trim() : null });
          } catch { return json(res, 200, { feedback: null }); }
        }
        if (route === '/api/tts') {
          const text = typeof data.text === 'string' ? data.text.trim() : '';
          const filename = audioMap.get(text);
          if (!filename) return json(res, 422, { message: '这段文字没有预生成音频，请使用免费浏览器朗读。浏览器朗读不会产生可下载的音频文件。', browserFallback: true });
          return sendFile(req, res, path.join(PUBLIC, 'sentences', filename), true);
        }
        return json(res, 404, { message: '接口不存在' });
      }
      if (req.method !== 'GET' && req.method !== 'HEAD') return json(res, 405, { message: '请求方法不支持' });
      if (route === '/api/me') {
        const s = session(req, sessions, 'student_token');
        return s ? json(res, 200, { studentCode: s.studentCode, sessionId: s.sessionId }) : json(res, 401, { message: '请先登录' });
      }
      if (route === '/api/health') {
        const xfyunConfigured = !!(env.XFYUN_APPID && env.XFYUN_APIKEY && env.XFYUN_APISECRET);
        return json(res, 200, { ok: true, audioProvider: 'bundled-wav-and-browser', assessmentProvider: xfyunConfigured ? 'xfyun-ise' : 'browser-text-alignment', ttsConfigured: true });
      }
      if (route.startsWith('/api/admin/')) {
        if (!session(req, adminSessions, 'admin_token')) return json(res, 401, { message: '未登录或登录已过期' });
        if (route === '/api/admin/me') return json(res, 200, { ok: true, storage: store.kind });
        const filter = analytics.filters(url.searchParams);
        const records = await store.list(filter);
        if (route === '/api/admin/summary') return json(res, 200, analytics.summary(records, store.kind));
        if (route === '/api/admin/students') return json(res, 200, { students: analytics.studentRows(records), summary: analytics.summary(records, store.kind), filters: { studentCode: filter.studentCode, from: filter.from, to: filter.to } });
        if (route === '/api/admin/records') {
          const offset = Math.max(0, Number(url.searchParams.get('offset')) || 0);
          const limit = Math.max(1, Math.min(500, Number(url.searchParams.get('limit')) || 100));
          return json(res, 200, { total: records.length, records: records.slice().reverse().slice(offset, offset + limit) });
        }
        if (route === '/api/admin/export.xlsx') {
          const data = workbook(analytics.workbookSheets(records));
          res.writeHead(200, { 'Content-Type': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', 'Content-Disposition': 'attachment; filename="student-usage.xlsx"', 'Content-Length': data.length, 'Cache-Control': 'no-store' });
          return res.end(data);
        }
        if (route === '/api/admin/export.csv') {
          const fields = ['studentCode','sessionId','eventType','pageId','clientTimestamp','serverTimestamp','details'];
          const csv = '\ufeff' + [fields.map(csvCell).join(','), ...records.map(r=>fields.map(f=>csvCell(r[f])).join(','))].join('\r\n');
          res.writeHead(200, { 'Content-Type': 'text/csv; charset=utf-8', 'Content-Disposition': 'attachment; filename="records.csv"', 'Cache-Control': 'no-store' });
          return res.end(csv);
        }
      }
      if (route.startsWith('/api/')) return json(res, 404, { message: '接口不存在' });
      const isCourse = route.startsWith('/sentences/') || route.startsWith('/vocabulary/');
      if (isCourse && !session(req, sessions, 'student_token')) {
        if (route.endsWith('/') || route.endsWith('.html')) { res.writeHead(302, { Location: '/?next=' + encodeURIComponent(route) }); return res.end(); }
        return json(res, 401, { message: '请先登录' });
      }
      if (route.includes('\\') || route.includes('\0')) return json(res, 403, { message: '路径不允许' });
      const relative = route.endsWith('/') ? route + 'index.html' : route;
      const file = path.resolve(PUBLIC, '.' + relative);
      if (!file.startsWith(PUBLIC + path.sep) || !fs.existsSync(file) || !fs.statSync(file).isFile()) return json(res, 404, { message: '文件不存在' });
      sendFile(req, res, file);
    } catch (err) {
      if (!res.headersSent) json(res, err.status || 500, { message: err.status ? err.message : '服务器处理失败，请稍后重试' });
      else res.destroy();
      if (!err.status) console.error('[server]', err.message);
    }
  });
  // Sweep expired credentials and rate-limit entries rather than retaining them indefinitely.
  const sweep = setInterval(() => {
    const now = Date.now();
    for (const map of [sessions, adminSessions]) for (const [key, s] of map) if (s.expires <= now) map.delete(key);
    for (const [key, list] of attempts) if (list.every(t => now - t >= 60000)) attempts.delete(key);
  }, 60000);
  sweep.unref();
  server.on('close', () => clearInterval(sweep));
  return { server, adminPassword, storage: store.kind };
}
module.exports = { createApp };
if (require.main === module) {
  const { server, adminPassword } = createApp();
  const port = Number(process.env.PORT || 3000);
  server.listen(port, process.env.HOST || '127.0.0.1', () => {
    console.log(`English Practice: http://localhost:${port}/`);
    if (!process.env.ADMIN_PASSWORD) console.log(`Temporary admin password: ${adminPassword}`);
  });
}
