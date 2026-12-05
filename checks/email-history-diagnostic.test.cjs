const {test}=require('node:test');
const assert=require('node:assert/strict'),fs=require('node:fs'),vm=require('node:vm');
const {stripTypeScriptTypes}=require('node:module');
const c=vm.createContext({Date});
vm.runInContext(stripTypeScriptTypes(fs.readFileSync(__dirname+'/../supabase/functions/_shared/email-provider-evidence.ts','utf8').replace(/^export /gm,'')),c);
test('history diagnostic retains only fixed schema, recipient equality and normalized time',()=>{
 const out=JSON.parse(JSON.stringify(c.emailHistoryDiagnostic({delivery:[{recipient:'VISITOR@example.test',delivery_time:'2026-10-29T16:19:34Z',message:'private body'}],softbounce:[{recipient:'other@example.test',bounce_time:'2026-10-29T16:03:29Z',reason:'private reason',smtp_response:'private SMTP text'}],'private-key@example.test':{secret:'private token'}},'visitor@example.test')));
 assert.equal(out.shape.unknownFields,1);
 const fields=out.shape.fields;assert.deepEqual(fields.map(f=>f.key),['delivery','softbounce']);
 assert.equal(fields[0].samples[0].fields.find(f=>f.key==='recipient').recipientMatches,true);
 assert.equal(fields[1].samples[0].fields.find(f=>f.key==='recipient').recipientMatches,false);
 assert.equal(fields[0].samples[0].fields.find(f=>f.key==='delivery_time').iso,'2026-10-29T16:19:34.000Z');
 assert.doesNotMatch(JSON.stringify(out),/private|example|VISITOR|SMTP text/);
});
test('diagnostic bounds arrays, depth and total nodes without emitting invalid time text',()=>{
 const nested={delivery:Array.from({length:10000},()=>({message:'sensitive',delivery_time:'not a timestamp',softbounce:{softbounce:{softbounce:{message:'sensitive'}}}}))};
 const out=c.emailHistoryDiagnostic(nested,'visitor@example.test'),raw=JSON.stringify(out);
 assert.ok(raw.length<10000);assert.equal(out.shape.fields[0].count,10000);assert.equal(out.shape.fields[0].samples.length,3);assert.doesNotMatch(raw,/sensitive|not a timestamp|example/);
});
test('diagnostics do not convert unsupported histories to delivery evidence',()=>{
 const pin={provider_id:'fixture.request',destination:'visitor@example.test',id:'id',attempts:1};
 const data={request_id:pin.provider_id,email_info:{mailagent_key:'agent',to:[{address:pin.destination}],email_reference:'ref'},email_delivery_details:{delivery:[{recipient:pin.destination,delivery_time:'2026-10-29T16:19:34Z'}],softbounce:[]}};
 assert.throws(()=>c.emailDetailedLogEvidence({status:'success',data},pin,'agent','ref'),/delivery_history_review_required/);
 data.request_id='different';assert.throws(()=>c.emailDetailedLogEvidence({status:'success',data},pin,'agent','ref'),/delivery_correlation_invalid/);
});
