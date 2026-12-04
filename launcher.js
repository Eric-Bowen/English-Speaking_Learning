// 一键启动：运行英语练习网站。发音评估使用讯飞云端语音评测（ISE），无需本地 Python 模型。
// 关闭本窗口（或按 Ctrl+C）时，网站会一起退出。
const { spawn } = require('child_process');
const http = require('http');

const dir = __dirname;
const WEB_URL = 'http://127.0.0.1:3000';
// 密钥统一从环境变量读取；本地开发可放在 secrets.local.js（已被 .gitignore 忽略，切勿提交）。
// 云端 Render 请通过环境变量注入，不要写进代码。
let local = {};
try { local = require('./secrets.local.js'); } catch {}
const ADMIN_PASSWORD = process.env.ADMIN_PASSWORD || local.ADMIN_PASSWORD || 'admin1234';
const DEEPSEEK_API_KEY = process.env.DEEPSEEK_API_KEY || local.DEEPSEEK_API_KEY || '';
const XFYUN_APPID = process.env.XFYUN_APPID || local.XFYUN_APPID || '';
const XFYUN_APIKEY = process.env.XFYUN_APIKEY || local.XFYUN_APIKEY || '';
const XFYUN_APISECRET = process.env.XFYUN_APISECRET || local.XFYUN_APISECRET || '';

function checkUrl(url, timeout = 1500) {
  return new Promise(resolve => {
    const req = http.get(url, res => { res.resume(); resolve(res.statusCode === 200); });
    req.on('error', () => resolve(false));
    req.setTimeout(timeout, () => { req.destroy(); resolve(false); });
  });
}

let web = null;
let closing = false;

function shutdown(code) {
  if (closing) return;
  closing = true;
  try { if (web) web.kill(); } catch {}
  process.exit(code);
}

async function startWeb() {
  if (await checkUrl(WEB_URL + '/')) {
    console.log('[启动] 检测到英语网站已在运行，直接复用。');
    return;
  }
  console.log('[启动] 正在启动英语网站 http://localhost:3000/ ...');
  web = spawn(process.execPath, ['server.js'], {
    cwd: dir,
    env: { ...process.env, ADMIN_PASSWORD, DEEPSEEK_API_KEY, XFYUN_APPID, XFYUN_APIKEY, XFYUN_APISECRET },
    stdio: 'inherit',
  });
  web.on('error', err => {
    console.error('[启动] 无法启动网站：' + err.message);
  });
  web.on('exit', code => shutdown(code == null ? 0 : code));
}

async function main() {
  await startWeb();
  console.log('[启动] 完成。请用 Chrome 打开 http://localhost:3000/ ，保持本窗口开启。按 Ctrl+C 退出。');
}

process.on('SIGINT', () => shutdown(0));
process.on('SIGTERM', () => shutdown(0));

main().catch(err => {
  console.error('[启动] 失败：', err.message);
  shutdown(1);
});
