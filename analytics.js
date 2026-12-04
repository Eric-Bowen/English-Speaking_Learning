'use strict';
const LABELS = { login:'学生登录', logout:'学生退出', page_view:'进入页面', page_usage:'有效使用时间', audio_play:'播放示范', question_answer:'提交词汇答案', quiz_complete:'完成词汇练习', reading_complete:'完成朗读', session_start:'开始会话' };
function beijingTime(value) {
  const date=new Date(value);
  if(!Number.isFinite(date.getTime())) return '';
  return new Intl.DateTimeFormat('sv-SE',{timeZone:'Asia/Shanghai',year:'numeric',month:'2-digit',day:'2-digit',hour:'2-digit',minute:'2-digit',second:'2-digit',hour12:false}).format(date);
}
function filters(params) {
  const result={studentCode:params.get('studentCode') || '',from:params.get('from') || '',to:params.get('to') || ''};
  if(result.studentCode && !/^\d{1,32}$/.test(result.studentCode)) throw Object.assign(new Error('学号筛选必须为数字'),{status:400});
  for(const field of ['from','to']) if(result[field]) {
    const value=result[field];
    if(!/^\d{4}-\d{2}-\d{2}$/.test(value) || !Number.isFinite(Date.parse(value+'T00:00:00Z')) || new Date(value+'T00:00:00Z').toISOString().slice(0,10)!==value) throw Object.assign(new Error('日期格式无效'),{status:400});
  }
  if(result.from && result.to && result.from>result.to) throw Object.assign(new Error('开始日期不能晚于结束日期'),{status:400});
  result.start=result.from ? new Date(result.from+'T00:00:00+08:00').toISOString() : '';
  result.end=result.to ? new Date(Date.parse(result.to+'T00:00:00+08:00')+86400000).toISOString() : '';
  return result;
}
function select(records, filter={}) {
  return records.filter(r=>(!filter.studentCode || r.studentCode===filter.studentCode) && (!filter.start || r.serverTimestamp>=filter.start) && (!filter.end || r.serverTimestamp<filter.end));
}
function studentRows(records) {
  const map=new Map();
  for(const r of records) {
    if(!r.studentCode) continue;
    let s=map.get(r.studentCode);
    if(!s) {s={studentCode:r.studentCode,loginCount:0,sessions:new Set(),pageViews:0,activeSeconds:0,audioPlays:0,answerCount:0,correctCount:0,quizCount:0,readingCount:0,scores:[],firstLogin:'',lastActivity:''};map.set(r.studentCode,s);}
    const d=r.details || {};
    if(r.sessionId)s.sessions.add(r.sessionId);
    if(r.serverTimestamp>s.lastActivity)s.lastActivity=r.serverTimestamp;
    if(r.eventType==='login'){s.loginCount++;if(!s.firstLogin || r.serverTimestamp<s.firstLogin)s.firstLogin=r.serverTimestamp;}
    if(r.eventType==='page_view')s.pageViews++;
    if(r.eventType==='page_usage')s.activeSeconds+=Math.max(0,Math.min(30,Number(d.durationSeconds)||0));
    if(r.eventType==='audio_play')s.audioPlays++;
    if(r.eventType==='question_answer'){s.answerCount++;if(d.correct===true)s.correctCount++;}
    if(r.eventType==='quiz_complete')s.quizCount++;
    if(r.eventType==='reading_complete'){s.readingCount++;if(typeof d.score==='number' && Number.isFinite(d.score))s.scores.push(d.score);}
  }
  return [...map.values()].sort((a,b)=>a.studentCode.localeCompare(b.studentCode)).map(s=>({studentCode:s.studentCode,loginCount:s.loginCount,sessionCount:s.sessions.size,pageViews:s.pageViews,activeSeconds:s.activeSeconds,activeMinutes:Math.round(s.activeSeconds/60*100)/100,audioPlays:s.audioPlays,answerCount:s.answerCount,correctCount:s.correctCount,answerAccuracy:s.answerCount?Math.round(s.correctCount/s.answerCount*100):null,quizCount:s.quizCount,readingCount:s.readingCount,scoredReadingCount:s.scores.length,averageReadingScore:s.scores.length?Math.round(s.scores.reduce((a,b)=>a+b,0)/s.scores.length):null,firstLogin:s.firstLogin,lastActivity:s.lastActivity}));
}
function summary(records,storage='local') {
  const students=studentRows(records);
  return {totalRecords:records.length,studentCount:students.length,sessionCount:new Set(records.map(r=>r.sessionId).filter(Boolean)).size,loginCount:students.reduce((n,s)=>n+s.loginCount,0),quizCompleteCount:students.reduce((n,s)=>n+s.quizCount,0),readingCount:students.reduce((n,s)=>n+s.readingCount,0),activeMinutes:Math.round(students.reduce((n,s)=>n+s.activeSeconds,0)/60*100)/100,storage};
}
function workbookSheets(records) {
  const students=studentRows(records);
  const studentHeader=['学号','登录次数','会话数','页面访问次数','有效使用分钟（估计）','示范播放次数','答题提交次数','正确提交次数','提交正确率 %','完成词汇轮数','朗读次数','有识别分数次数','平均文本匹配 %','首次登录（北京时间）','最近活动（北京时间）'];
  const detailHeader=['学号','会话编号','服务器时间（北京时间）','事件','页面','单元或题目','参考原句或单词','选择答案','答题正确','识别文字','文本匹配 %','有效使用秒数','识别错误','原始详情 JSON','事件编号'];
  const wordHeader=['学号','会话编号','时间（北京时间）','朗读单元','原句','原词','识别词','颜色','原因'];
  const details=[],wordDetails=[];
  const value=v=>typeof v==='number' && Number.isFinite(v)?v:'';
  for(const r of records) {
    const d=r.details || {};
    details.push([r.studentCode,r.sessionId,beijingTime(r.serverTimestamp),LABELS[r.eventType] || r.eventType,r.pageId,d.unit || d.questionId || '',d.reference || d.word || '',d.chosen || '',d.correct===true?'是':d.correct===false?'否':'',d.transcript || '',value(d.score),value(d.durationSeconds),d.recognitionError || '',JSON.stringify(d),r.eventId || '']);
    if(r.eventType==='reading_complete' && Array.isArray(d.words)) for(const w of d.words) if(w && typeof w==='object') wordDetails.push([r.studentCode,r.sessionId,beijingTime(r.serverTimestamp),d.unit || '',d.reference || '',w.word || '',w.matched || '',{green:'绿色',black:'黑色',red:'红色'}[w.status] || w.status || '',w.reason || '']);
  }
  return [{name:'学生汇总',rows:[studentHeader,...students.map(s=>[s.studentCode,s.loginCount,s.sessionCount,s.pageViews,s.activeMinutes,s.audioPlays,s.answerCount,s.correctCount,s.answerAccuracy===null?'':s.answerAccuracy,s.quizCount,s.readingCount,s.scoredReadingCount,s.averageReadingScore===null?'':s.averageReadingScore,beijingTime(s.firstLogin),beijingTime(s.lastActivity)])]},{name:'使用明细',rows:[detailHeader,...details]},{name:'逐词反馈',rows:[wordHeader,...wordDetails]}];
}
module.exports={filters,select,studentRows,summary,workbookSheets,beijingTime,LABELS};
