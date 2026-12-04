'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const analytics=require('../analytics');
const {workbook,crc32}=require('../xlsx');
const sample=(type,details={},studentCode='000123')=>({eventId:'event-'+type,studentCode,sessionId:'session-one',eventType:type,pageId:'/sentences/',serverTimestamp:'2026-11-20T16:30:00.000Z',details});
test('every logged-in student appears even without any practice',()=>{
  const rows=analytics.studentRows([sample('login')]);
  assert.equal(rows.length,1);assert.equal(rows[0].studentCode,'000123');assert.equal(rows[0].loginCount,1);assert.equal(rows[0].readingCount,0);assert.equal(rows[0].averageReadingScore,null);
});
test('usage totals and reading scores distinguish unavailable recognition',()=>{
  const rows=analytics.studentRows([sample('login'),sample('page_usage',{durationSeconds:15}),sample('page_usage',{durationSeconds:15}),sample('audio_play'),sample('question_answer',{correct:true}),sample('question_answer',{correct:false}),sample('reading_complete',{score:80}),sample('reading_complete',{score:null})]);
  assert.equal(rows[0].activeMinutes,0.5);assert.equal(rows[0].audioPlays,1);assert.equal(rows[0].answerAccuracy,50);assert.equal(rows[0].readingCount,2);assert.equal(rows[0].scoredReadingCount,1);assert.equal(rows[0].averageReadingScore,80);
});
test('date filters use Beijing day boundaries and validate dates',()=>{
  const filter=analytics.filters(new URLSearchParams('from=2026-11-21&to=2026-11-21&studentCode=000123'));
  assert.equal(filter.start,'2026-11-20T16:00:00.000Z');assert.equal(filter.end,'2026-11-21T16:00:00.000Z');
  assert.equal(analytics.select([sample('login'),sample('login',{},'000124')],filter).length,1);
  assert.throws(()=>analytics.filters(new URLSearchParams('from=2026-02-30')));
  assert.throws(()=>analytics.filters(new URLSearchParams('from=2026-11-22&to=2026-11-21')));
});
function unzipStored(bytes){const files=new Map();let offset=0;while(bytes.readUInt32LE(offset)===0x04034b50){const length=bytes.readUInt32LE(offset+18),nameLength=bytes.readUInt16LE(offset+26),extra=bytes.readUInt16LE(offset+28),name=bytes.toString('utf8',offset+30,offset+30+nameLength),start=offset+30+nameLength+extra,data=bytes.subarray(start,start+length);assert.equal(crc32(data),bytes.readUInt32LE(offset+14));files.set(name,data.toString('utf8'));offset=start+length;}assert.equal(bytes.readUInt32LE(offset),0x02014b50);return files;}
test('Excel exports contain three sheets and preserve IDs and safe text cells',()=>{
  const event=sample('reading_complete',{reference:'<example>&',transcript:'=HYPERLINK("bad")',score:null,unit:'test',words:[{word:'room',matched:'rooms',status:'black',reason:'near'}]});
  const files=unzipStored(workbook(analytics.workbookSheets([sample('login'),event])));
  assert.match(files.get('xl/workbook.xml'),/学生汇总/);assert.match(files.get('xl/workbook.xml'),/使用明细/);assert.match(files.get('xl/workbook.xml'),/逐词反馈/);
  assert.match(files.get('xl/worksheets/sheet1.xml'),/t="inlineStr"[^>]*><is><t[^>]*>000123</);assert.match(files.get('xl/worksheets/sheet2.xml'),/&lt;example&gt;&amp;/);assert.match(files.get('xl/worksheets/sheet2.xml'),/=HYPERLINK/);assert.ok(!files.get('xl/worksheets/sheet2.xml').includes('<f>'));assert.match(files.get('xl/worksheets/sheet3.xml'),/黑色/);
});
module.exports={unzipStored};
