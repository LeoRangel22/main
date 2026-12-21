const test = require('node:test');
const assert = require('node:assert/strict');
const {createStore} = require('../event-data.js');
function fake() {
 const rows=[{id:'z',created_at:'bad'},{id:'b',updated_at:'2026-12-17T00:30:00Z'},{id:'a',created_at:'2026-12-16T21:30:00-03:00'}];
 let mode='ok', version='0a12b3456789cdef0123456789abcdef', failSamples=[];
 const client={rpc:async(name)=>name.endsWith('manifest')
  ? {data:{version:1,records:{propostas:rows.map(r=>({id:r.id,version})).concat(mode==='duplicate-manifest'?[{id:'z',version}]:[])}}}
  : {data:(mode==='missing'?rows.slice(1):mode==='duplicate-page'?[...rows,rows[0]]:mode==='foreign'?[...rows,{id:'not-requested'}]:rows).map(r=>({...r,revision:2}))}};
 const store=createStore({client,onSample:s=>failSamples.push(s)});
 return {store,rows,change:m=>{mode=m;version='abcd0123456789ef0123456789abcdef';},samples:failSamples};
}
test('ordered tie-break and invalid date remain unchanged',async()=>{
 const f=fake();assert.deepEqual((await f.store.sync()).rows.propostas.map(x=>x.id),['a','b','z']);
});
for(const mode of ['missing','duplicate-page','foreign','duplicate-manifest']) test('rejects '+mode+' without committing a partial refresh',async()=>{
 const f=fake();const prior=await f.store.sync();assert.equal(prior.rows.propostas.length,3);
 f.change(mode);await assert.rejects(f.store.sync({force:true}));
 assert.equal(f.samples.at(-1).ok,false);assert.equal(prior.rows.propostas.length,3);
 f.change('ok');const good=await f.store.sync({force:true});assert.equal(good.rows.propostas.length,3);assert.equal(good.changed,3);
});

test('manifest content hash is opaque and is never compared to row revision',async()=>{const f=fake();const r=await f.store.sync();assert.equal(r.rows.propostas[0].revision,2);assert.match(r.manifest.records.propostas[0].version,/^[0-9a-f]{32}$/);});
