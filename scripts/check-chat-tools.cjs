const assert=require('node:assert/strict');
(async()=>{
 const r=await fetch('http://127.0.0.1:3000/api/chat',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({text:'Setup verification: call jarvis_list_scheduled_tasks, then report only the number of scheduled tasks. Do not create or change any schedules.',model:'auto',clock:{tz:'Asia/Kolkata',offsetMin:-330}}),signal:AbortSignal.timeout(150000)});
 const d=await r.json();console.log({status:r.status,provider:d.provider,model:d.model,tools:d.toolBadges?.map(t=>({name:t.name,ok:t.ok})),reply:d.reply,error:d.error,attempts:d.attempts});
 assert.equal(r.status,200);assert.ok(d.toolBadges?.length && d.toolBadges.every(t=>t.name==='jarvis_list_scheduled_tasks'&&t.ok),'Chat must only execute the requested read-only tool');
})();
