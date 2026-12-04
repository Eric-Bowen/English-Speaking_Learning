(function () {
  const login = document.getElementById('login-view'), dashboard = document.getElementById('dashboard');
  const error = document.getElementById('login-error'), button = document.getElementById('login-button');
  function showDashboard(student) {
    login.hidden=true; dashboard.hidden=false;
    document.getElementById('student-greeting').textContent='当前学号：'+student.studentCode;
    if(window.PracticeTelemetry)PracticeTelemetry.start();
  }
  function destination() {
    const next = new URLSearchParams(location.search).get('next');
    return ['/vocabulary/','/vocabulary/index.html','/sentences/','/sentences/index.html'].includes(next) ? next : null;
  }
  fetch('/api/me',{cache:'no-store'}).then(async r=>{ if(r.ok) { const s=await r.json(); if(destination()) location.replace(destination()); else showDashboard(s); } }).catch(()=>{error.textContent='无法连接服务器，请用启动脚本打开应用。';});
  document.getElementById('login-form').onsubmit=async e=>{
    e.preventDefault(); button.disabled=true; error.textContent='';
    try {
      const res=await fetch('/api/login',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({studentCode:document.getElementById('student-code').value.trim(),password:document.getElementById('student-password').value})});
      const data=await res.json();
      if(!res.ok) throw new Error(data.message || '登录失败');
      document.getElementById('student-password').value='';
      if(destination()) location.replace(destination()); else showDashboard(data);
    } catch(err) { error.textContent=err.message || '登录失败，请重试。'; }
    finally { button.disabled=false; }
  };
  document.getElementById('logout').onclick=async()=>{
    try { if(window.PracticeTelemetry)await PracticeTelemetry.flush(true);const res=await fetch('/api/logout',{method:'POST',headers:{'Content-Type':'application/json'},body:'{}'});if(!res.ok)throw new Error('退出失败'); location.replace('/'); }
    catch { error.textContent='退出失败，请检查服务器连接。'; login.hidden=false; dashboard.hidden=true; }
  };
})();
