require('dotenv').config({quiet:true});
const fs=require('node:fs');
const {Pool}=require('pg');
(async()=>{
 const p=new Pool({connectionString:process.env.DATABASE_URL});
 try {
  await p.query('SELECT 1'); console.log('Database: ready');
  const r=await p.query("SELECT key, length(value)>0 AS configured FROM settings WHERE key LIKE '%KEY' OR key='HF_TOKEN'");
  console.log('Configured provider names:',r.rows.filter(x=>x.configured).map(x=>x.key));
  console.log('NVIDIA environment key present:',Boolean(process.env.NVIDIA_API_KEY));
 }catch(e){console.log('Database:',e.code||e.message)}finally{await p.end()}
 for(const [name,url,headers] of [
  ['Web app','http://127.0.0.1:3000/api/health',{}],
  ['OpenJarvis','http://127.0.0.1:8766/health',{Authorization:`Bearer ${fs.readFileSync('.openjarvis/token','utf8').trim()}`}]
 ]){try{const r=await fetch(url,{headers,signal:AbortSignal.timeout(12000)}); console.log(name,r.status,await r.json());}catch{console.log(name,'unreachable')}}
})();
