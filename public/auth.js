(function () {
  'use strict';
  let current = null;
  const ready = fetch('/api/me', { cache: 'no-store' }).then(async r => {
    if (!r.ok) {
      location.replace('/?next=' + encodeURIComponent(location.pathname));
      throw new Error('请先登录');
    }
    current = await r.json();
    const nav = document.getElementById('ep-nav');
    if (nav) {
      nav.innerHTML = '<a href="/" class="ep-brand">English Practice</a><div class="ep-nav-links"><a href="/vocabulary/">旅游词汇</a><a href="/sentences/">句子跟读</a></div><span id="ep-student"></span><button type="button" id="ep-logout" class="ep-text-button">退出登录</button>';
      document.getElementById('ep-student').textContent = '学号 ' + current.studentCode;
      document.getElementById('ep-logout').onclick = async () => {
        if (window.SpeechPractice) window.SpeechPractice.disposeAll();
        try {
          if (window.PracticeTelemetry) await PracticeTelemetry.flush(true);
          const response = await fetch('/api/logout', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}' });
          if (!response.ok) throw new Error('退出失败');
          location.replace('/');
        } catch { window.alert('退出暂未完成，请检查服务器或数据库连接后重试。'); }
      };
    }
    document.body.classList.remove('auth-pending');
    if (window.PracticeTelemetry) PracticeTelemetry.start();
    return current;
  });
  // The server derives identity from the HttpOnly cookie, never from this payload.
  window.recordEvent = async (eventType, details = {}) => {
    try {
      await ready;
      const res = await fetch('/api/events', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ eventId: crypto.randomUUID(), eventType, pageId: location.pathname, clientTimestamp: new Date().toISOString(), details }) });
      if (res.status === 401) location.replace('/');
      else if (!res.ok) throw new Error('保存失败');
    } catch (err) {
      let notice = document.getElementById('ep-save-notice');
      if (!notice) { notice = document.createElement('p'); notice.id = 'ep-save-notice'; notice.className = 'ep-save-notice'; document.body.appendChild(notice); }
      notice.textContent = '练习记录暂未保存到服务器，请检查连接。';
    }
  };
  ready.catch(() => {});
  window.PracticeAuth = { ready, get current() { return current; } };
})();
