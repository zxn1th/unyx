const assert=require('node:assert/strict');
(async()=>{
 const r=await fetch('http://127.0.0.1:3000/api/chat/stream',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({text:'Setup verification: use jarvis_list_scheduled_tasks to list my schedules. Do not create or change anything.',model:'nvidia:nvidia/nemotron-3.5-super-vl-120b-a12b',clock:{tz:'Asia/Kolkata',offsetMin:-330}}),signal:AbortSignal.timeout(150000)});
 const stream=await r.text();
 const events=stream.split('\n').filter(l=>l.startsWith('data: ')).map(l=>JSON.parse(l.slice(6)));
 const final=events.find(e=>e.type==='final');
 console.log({status:r.status,provider:final?.provider,model:final?.model,tools:final?.toolBadges?.map(t=>({name:t.name,ok:t.ok})),attempts:final?.attempts});
 assert.equal(r.status,200);assert.ok(final?.toolBadges?.length && final.toolBadges.every(t=>t.name==='jarvis_list_scheduled_tasks'&&t.ok),'Streaming chat must only execute the requested read-only tool');
})();
