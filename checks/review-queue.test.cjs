const test=require('node:test'),assert=require('node:assert/strict'),vm=require('node:vm'),fs=require('node:fs');
const code=fs.readFileSync('event-operations.js','utf8').split('// A conferência usa apenas')[1];
const ctx={};vm.runInNewContext('// '+code,ctx);
const item={name:'Teste',opportunityId:'o',kind:'proposal',status:'negociacao',id:'p',date:'2027-01-02',sentAt:'2026-12-01',snapshot:{}};
const ops={reservations:[],handoffs:[],handoffTasks:[],outbox:[],messages:[]};
const run=(over={},o={},v=[])=>ctx.buildReviewQueue([{...item,...over}],{...ops,...o},[{id:'p',revision:2}],v,()=>({overdue:true}),new Date('2026-12-18T12:00Z'))[0];
test('Recuperação é somente leitura e exige proposta atual',()=>{
 assert(run().draft);assert(!run({isCurrentVersion:false}));assert(!run({status:'perdido'}));
 assert(run({}, {},[{proposta_id:'p'}]).viewed);
 assert.equal(run({}, {outbox:[{proposal_id:'p',reviewed_revision:1,delivery_status:'delivered'}]}).evidence,'Envio registrado, entrega não comprovada')
});
test('Suprimir novo contato nos casos protegidos',()=>{
 for(const change of [{date:''},{date:'2026-12-18'},{date:'2026-12-16'},{linkExpiresAt:'2026-12-09'},{clientResponse:'confirmar'},{isDraft:true},{snapshot:{pagamentoSinal:{valor:9180}}},{possibleDuplicate:true},{status:'confirmado'}])assert.equal(run(change).draft,'')
 assert(!run({},{messages:[{opportunity_id:'o',direction:'inbound',occurred_at:'2026-12-14'}]}).draft)
});
test('Conferência exige reserva e tarefas da mesma versão',()=>{
 const handoffs=[{status:'active',opportunity_id:'o',proposal_id:'p',version:2}]
 const handoffTasks=[{opportunity_id:'o',source_version:2,status:'pending'},{opportunity_id:'o',source_version:1,status:'pending'}]
 const r=run({status:'confirmado'},{handoffs,handoffTasks,reservations:[{opportunity_id:'o',proposal_id:'old',status:'confirmed'}]})
 assert(!r.reserved);assert(r.flags.includes('1 tarefas sem responsável nominal'))
 assert(run({status:'confirmado'},{reservations:[{opportunity_id:'o',proposal_id:'p',status:'confirmed'}]}).reserved)
});
