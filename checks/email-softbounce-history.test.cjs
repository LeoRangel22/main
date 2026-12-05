const {test}=require('node:test');
const assert=require('node:assert/strict'),fs=require('node:fs'),vm=require('node:vm');
const {stripTypeScriptTypes}=require('node:module');
const c=vm.createContext({Date});
vm.runInContext(stripTypeScriptTypes(fs.readFileSync(__dirname+'/../supabase/functions/_shared/email-provider-evidence.ts','utf8').replace(/^export /gm,'')),c);
const pin={provider_id:'fixture.request',destination:'visitor@example.test',id:'fixture-id',attempts:1};
function payload(){return {status:'success',data:{request_id:pin.provider_id,email_info:{mailagent_key:'agent',to:[{address:pin.destination}],email_reference:'ref'},email_delivery_details:{delivery:[{recipient:pin.destination,delivery_time:'2026-10-29T16:19:34Z'}],softbounce:[{recipient:pin.destination,time:'2026-10-29T16:04:31Z',reason:'temporary rejection'}]}}};}
const run=p=>c.emailDetailedLogEvidence(p,pin,'agent','ref');
test('correlated delivery supersedes earlier temporary failures, regardless of array order',()=>{
 const p=payload();p.data.email_delivery_details.softbounce.push({recipient:'VISITOR@example.test',time:'2026-10-29T16:03:29Z'});
 assert.deepEqual(JSON.parse(JSON.stringify(run(p))),{delivered:true,reference:'ref'});
});
for(const [name,change] of [
 ['later failure',d=>d.softbounce[0].time='2026-10-29T16:20:00Z'],
 ['same-time failure',d=>d.softbounce[0].time=d.delivery[0].delivery_time],
 ['invalid time',d=>d.softbounce[0].time='unknown'],
 ['missing time',d=>delete d.softbounce[0].time],
 ['foreign recipient',d=>d.softbounce[0].recipient='other@example.test'],
 ['missing recipient',d=>delete d.softbounce[0].recipient],
 ['malformed row',d=>d.softbounce=[null]],
 ['malformed collection',d=>d.softbounce={}],
 ['empty collection',d=>d.softbounce=[]],
 ['oversized history',d=>d.softbounce=Array(101).fill(d.softbounce[0])],
 ['hard bounce',d=>d.hardbounce=[{recipient:pin.destination,time:'2026-10-29T16:00:00Z'}]],
 ['unknown outcome',d=>d.deferred=[]],
 ['error envelope',d=>d.softbounce[0].error='untrusted'],
 ['error code',d=>d.softbounce[0].error_code='untrusted'],
 ['no delivery',d=>delete d.delivery],
 ['no matching delivery',d=>d.delivery[0].recipient='other@example.test'],
])test('mixed history requires review: '+name,()=>{const p=payload();change(p.data.email_delivery_details);assert.throws(()=>run(p),/delivery_history_review_required/);});
test('mixed history still rejects ambiguous delivery and wrong request correlation',()=>{
 const p=payload();p.data.email_delivery_details.delivery.push({...p.data.email_delivery_details.delivery[0]});assert.throws(()=>run(p),/delivery_evidence_ambiguous/);
 const q=payload();q.data.request_id='other';assert.throws(()=>run(q),/delivery_correlation_invalid/);
});
