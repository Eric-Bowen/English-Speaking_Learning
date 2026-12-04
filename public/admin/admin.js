(function () {
  'use strict';
  const loginView=document.getElementById('admin-login-view'),dashboard=document.getElementById('admin-dashboard');
  const error=document.getElementById('admin-error'),loginError=document.getElementById('admin-login-error');
  const labels={login:'学生登录',logout:'学生退出',page_view:'进入页面',page_usage:'有效使用时间',audio_play:'播放示范',question_answer:'提交词汇答案',quiz_complete:'完成词汇练习',reading_complete:'完成朗读'};
  let activeQuery='';
  function time(value){if(!value)return '';return new Intl.DateTimeFormat('zh-CN',{timeZone:'Asia/Shanghai',year:'numeric',month:'2-digit',day:'2-digit',hour:'2-digit',minute:'2-digit',second:'2-digit',hour12:false}).format(new Date(value));}
  async function api(route,options){const res=await fetch(route,{cache:'no-store',...options});if(res.status===401){loginView.hidden=false;dashboard.hidden=true;throw new Error('管理员登录已失效，请重新登录');}if(!res.ok){const data=await res.json();throw new Error(data.message || '数据请求失败');}return res;}
  function cell(row,value){const td=document.createElement('td');td.textContent=value==null?'—':String(value);row.appendChild(td);return td;}
  function clearTables(){document.getElementById('students-body').replaceChildren();document.getElementById('records-body').replaceChildren();document.getElementById('admin-stats').replaceChildren();}
  async function load(query=activeQuery){
    error.textContent='正在读取数据…';
    document.getElementById('export-xlsx').disabled=true;document.getElementById('export-csv').disabled=true;
    try {
      const [students,events]=await Promise.all([api('/api/admin/students?'+query).then(r=>r.json()),api('/api/admin/records?limit=100&'+query).then(r=>r.json())]);
      activeQuery=query;clearTables();
      const s=students.summary;
      document.getElementById('storage-status').textContent=s.storage==='supabase'?'数据存储：Supabase 云数据库':'数据存储：当前服务器本地文件';
      const stats=document.getElementById('admin-stats');
      for(const [label,value] of [['学生人数',s.studentCount],['登录次数',s.loginCount],['有效使用分钟',s.activeMinutes],['朗读次数',s.readingCount],['记录总数',s.totalRecords]]){const box=document.createElement('div');box.className='admin-stat';const number=document.createElement('strong');number.textContent=value;const text=document.createElement('span');text.textContent=label;box.append(number,text);stats.appendChild(box);}
      const body=document.getElementById('students-body');
      for(const student of students.students){const row=document.createElement('tr');for(const value of [student.studentCode,student.loginCount,student.activeMinutes,student.audioPlays,student.answerCount,student.answerAccuracy===null?'—':student.answerAccuracy+'%',student.quizCount,student.readingCount,student.averageReadingScore===null?'—':student.averageReadingScore+'%',time(student.lastActivity)])cell(row,value);body.appendChild(row);}
      if(!students.students.length){const row=document.createElement('tr');cell(row,'当前筛选范围暂无学生记录').colSpan=10;body.appendChild(row);}
      const recordBody=document.getElementById('records-body');
      for(const r of events.records){const row=document.createElement('tr');[r.studentCode,time(r.serverTimestamp),labels[r.eventType] || r.eventType,r.pageId].forEach(v=>cell(row,v));const td=cell(row,'');const details=document.createElement('details'),summary=document.createElement('summary'),pre=document.createElement('pre');summary.textContent='查看详情';pre.textContent=JSON.stringify(r.details,null,2);details.append(summary,pre);td.appendChild(details);recordBody.appendChild(row);}
      document.getElementById('record-count').textContent=`显示最近 ${events.records.length} 条，共 ${events.total} 条。全部筛选结果可通过 Excel 导出。`;
      error.textContent='';document.getElementById('export-xlsx').disabled=false;document.getElementById('export-csv').disabled=false;
    }catch(e){error.textContent=e.message;}
  }
  document.getElementById('admin-form').onsubmit=async e=>{
    e.preventDefault();loginError.textContent='';const button=document.getElementById('admin-login-button');button.disabled=true;
    try{const res=await fetch('/api/admin/login',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({password:document.getElementById('admin-password').value})});const data=await res.json();if(!res.ok)throw new Error(data.message || '登录失败');document.getElementById('admin-password').value='';loginView.hidden=true;dashboard.hidden=false;await load();}catch(e){loginError.textContent=e.message;}finally{button.disabled=false;}
  };
  document.getElementById('admin-logout').onclick=async()=>{
    try{await api('/api/admin/logout',{method:'POST',headers:{'Content-Type':'application/json'},body:'{}'});clearTables();dashboard.hidden=true;loginView.hidden=false;}catch(e){error.textContent=e.message;}
  };
  document.getElementById('filter-form').onsubmit=e=>{e.preventDefault();const params=new URLSearchParams();for(const [key,value]of new FormData(e.currentTarget))if(value)params.set(key,value);load(params.toString());};
  document.getElementById('reset-filter').onclick=()=>{document.getElementById('filter-form').reset();load('');};
  document.getElementById('refresh-data').onclick=()=>load();
  async function download(extension){
    error.textContent='正在准备导出…';
    try{const response=await api('/api/admin/export.'+extension+'?'+activeQuery);const blob=await response.blob(),url=URL.createObjectURL(blob),link=document.createElement('a');link.href=url;link.download='student-usage.'+extension;document.body.appendChild(link);link.click();link.remove();setTimeout(()=>URL.revokeObjectURL(url),60000);error.textContent='导出完成，请查看浏览器下载目录。';}catch(e){error.textContent=e.message;}
  }
  document.getElementById('export-xlsx').onclick=()=>download('xlsx');document.getElementById('export-csv').onclick=()=>download('csv');
  fetch('/api/admin/me',{cache:'no-store'}).then(async r=>{if(r.ok){loginView.hidden=true;dashboard.hidden=false;await load();}}).catch(()=>{loginError.textContent='服务器暂不可用，请检查启动状态。';});
})();
