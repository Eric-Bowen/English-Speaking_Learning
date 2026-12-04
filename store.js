'use strict';
const fs=require('node:fs');
const path=require('node:path');
const {select}=require('./analytics');
function createStore({dataDir,env=process.env,fetchImpl=fetch}={}) {
  const url=env.SUPABASE_URL || '',key=env.SUPABASE_SECRET_KEY || env.SUPABASE_SERVICE_ROLE_KEY || '';
  if(Boolean(url)!==Boolean(key))throw new Error('Set both SUPABASE_URL and SUPABASE_SECRET_KEY, or neither.');
  if(url) {
    const base=new URL(url);
    if(base.protocol!=='https:' || !/^[a-z0-9-]+\.supabase\.co$/.test(base.hostname))throw new Error('SUPABASE_URL must be your https://PROJECT.supabase.co URL.');
    if(!key.startsWith('sb_secret_') && !key.startsWith('eyJ'))throw new Error('Use a server secret key, never a publishable or anon key.');
    const headers={apikey:key,'Content-Type':'application/json'};
    if(key.startsWith('eyJ'))headers.Authorization='Bearer '+key;
    const endpoint=new URL('/rest/v1/practice_events',base);
    async function request(target,init={}) {
      const controller=new AbortController();const timeout=setTimeout(()=>controller.abort(),15000);
      try {
        const response=await fetchImpl(target,{...init,headers:{...headers,...init.headers},signal:controller.signal});
        if(!response.ok)throw Object.assign(new Error('云数据库连接或写入失败，请检查配置后重试'),{status:503});
        return response;
      } catch(error) {if(error.status)throw error;throw Object.assign(new Error('云数据库暂时无法连接，请稍后重试'),{status:503});}
      finally {clearTimeout(timeout);}
    }
    function decode(r){return{eventId:r.event_id,studentCode:r.student_code,sessionId:r.session_id,eventType:r.event_type,pageId:r.page_id,clientTimestamp:r.client_timestamp,serverTimestamp:r.server_timestamp,details:r.details};}
    return {kind:'supabase',async add(r){const target=new URL(endpoint);target.searchParams.set('on_conflict','event_id');await request(target,{method:'POST',headers:{Prefer:'resolution=ignore-duplicates,return=minimal'},body:JSON.stringify({event_id:r.eventId,student_code:r.studentCode,session_id:r.sessionId,event_type:r.eventType,page_id:r.pageId,client_timestamp:r.clientTimestamp,server_timestamp:r.serverTimestamp,details:r.details})});},async list(filter={}){
      const records=[];let offset=0;
      while(true){
        const target=new URL(endpoint);target.searchParams.set('select','*');target.searchParams.set('order','server_timestamp.asc,event_id.asc');target.searchParams.set('limit','1000');target.searchParams.set('offset',String(offset));
        if(filter.studentCode)target.searchParams.set('student_code','eq.'+filter.studentCode);
        if(filter.start)target.searchParams.append('server_timestamp','gte.'+filter.start);
        if(filter.end)target.searchParams.append('server_timestamp','lt.'+filter.end);
        const page=await (await request(target)).json();
        if(!Array.isArray(page))throw Object.assign(new Error('云数据库返回格式无效'),{status:503});
        records.push(...page.map(decode));
        if(page.length<1000)break;
        offset+=1000;if(offset>=100000)throw Object.assign(new Error('数据过多，请缩小学号或日期筛选范围'),{status:413});
      }
      return records;
    }};
  }
  fs.mkdirSync(dataDir,{recursive:true});
  const file=path.join(dataDir,'records.json');
  let records=fs.existsSync(file)?JSON.parse(fs.readFileSync(file,'utf8')):[];
  if(!Array.isArray(records))throw new Error('records.json must contain an array');
  const ids=new Set(records.map(r=>r.eventId).filter(Boolean));
  return {kind:'local',async add(record){if(ids.has(record.eventId))return;const next=records.concat(record);fs.writeFileSync(file+'.tmp',JSON.stringify(next,null,2),'utf8');fs.renameSync(file+'.tmp',file);records=next;ids.add(record.eventId);},async list(filter={}){return select(records,filter);}};
}
module.exports={createStore};
