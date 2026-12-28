const fs=require('node:fs');
(async()=>{
 const token=fs.readFileSync('.openjarvis/token','utf8').trim();
 for(const [name,args] of [['list_desktop',{}],['web_search',{query:'OpenJarvis Stanford official documentation'}],['shell_exec',{command:'pwd',working_dir:process.cwd()}]]) {
  try{const r=await fetch('http://127.0.0.1:8766/tool',{method:'POST',headers:{'Content-Type':'application/json',Authorization:`Bearer ${token}`},body:JSON.stringify({name,args}),signal:AbortSignal.timeout(90000)});const d=await r.json(); console.log(name,JSON.stringify({ok:d.ok,summary:d.summary,resultLength:JSON.stringify(d.result).length,...(!d.ok?{error:d.result}:{})}));}
  catch(e){console.log(name,e.message)}
 }
})();
