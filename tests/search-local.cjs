const assert = require('node:assert/strict');
const fs = require('node:fs');
const ts = require('typescript');
const vm = require('node:vm');
const vmGlobals = require('./vm-globals.cjs');
const requests = [];
let fail = false;
const exports_ = {};
vm.runInNewContext(ts.transpileModule(fs.readFileSync('src/lib/search.ts','utf8'), { compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2020} }).outputText, {
 ...vmGlobals, exports: exports_,
 // getKey(userId, name) — the user id is the first argument.
 require: () => ({getKey: async (userId, name) => name === 'SEARXNG_BASE_URL' ? 'http://localhost:8080' : ''}),
 fetch: async url => { requests.push(url); return {ok: !fail,status:fail?403:200,json:async()=>({results:[{title:'Official source',url:'https://example.org/reference',content:'Evidence from a source.'}]})}; }
});
(async()=>{
 const result=await exports_.webSearch(1,'test & check','news');
 assert.equal(result.engine,'searxng');assert.equal(result.evidence.length,1);
 const u=new URL(requests[0]);assert.equal(u.searchParams.get('q'),'test & check');assert.equal(u.searchParams.get('categories'),'news');assert.equal(u.searchParams.get('format'),'json');
 const research=await exports_.deepResearch(1,'topic','technical');assert.equal(research.engine,'searxng');assert.equal(requests.length,5);
 fail=true;const unavailable=await exports_.webSearch(1,'test');assert.equal(unavailable.engine,'none');assert.ok(unavailable.error.includes('403'));
 console.log('Passed local search, research, query encoding and failure tests.');
})().catch(e=>{console.error(e);process.exitCode=1});
