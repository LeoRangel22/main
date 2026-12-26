const test=require('node:test'),assert=require('node:assert/strict'),vm=require('node:vm'),fs=require('node:fs');
const source=fs.readFileSync('event-operations.js','utf8');
const code=source.split('// A conferência usa apenas')[1];
const ctx={};vm.runInNewContext(source.slice(source.indexOf('function opsPreviousSendToReconcile('),source.indexOf('function getOpsExecutionEntries('))+'\n// '+code,ctx);
const item={name:'Teste',opportunityId:'o',kind:'proposal',status:'negociacao',id:'p',date:'2027-01-02',sentAt:'2026-12-01',snapshot:{}};
const ops={reservations:[],handoffs:[],handoffTasks:[],outbox:[],messages:[]};
const run=(over={},o={},v=[])=>ctx.buildReviewQueue([{...item,...over}],{...ops,...o},[{id:'p',revision:2,oportunidade_id:'o'}],v,()=>({overdue:true}),new Date('2026-12-18T12:00Z'))[0];
test('Recuperação é somente leitura e exige proposta atual',()=>{
 assert(run().draft);assert(!run({isCurrentVersion:false}));assert(!run({status:'perdido'}));
 assert(run({}, {},[{proposta_id:'p',created_at:'2026-12-02T10:00Z'}]).viewed);
 assert(!run({}, {},[{proposta_id:'p'}]).viewed);
 assert(!run({}, {},[{proposta_id:'p',first_view_at:'2026-11-30T10:00Z',created_at:'2026-11-30T11:00Z'}]).viewed);
 assert(!run({}, {},[{proposta_id:'other',created_at:'2026-12-02T10:00Z'}]).viewed);
 assert.equal(run({}, {outbox:[{proposal_id:'p',opportunity_id:'o',reviewed_revision:1,delivery_status:'delivered'}]}).evidence,'Envio registrado, entrega não comprovada')
});
test('Suprimir novo contato nos casos protegidos',()=>{
 for(const change of [{date:''},{date:'2026-12-18'},{date:'2026-12-19'},{date:'2026-12-16'},{linkExpiresAt:'2026-12-09'},{clientResponse:'confirmar'},{isDraft:true},{snapshot:{pagamentoSinal:{valor:9180}}},{possibleDuplicate:true},{status:'confirmado'}])assert.equal(run(change).draft,'')
 assert(!run({},{messages:[{opportunity_id:'o',direction:'inbound',occurred_at:'2026-12-14'}]}).draft)
});
test('Conferência exige reserva e tarefas da mesma versão',()=>{
 const handoffs=[{status:'active',opportunity_id:'o',proposal_id:'p',version:2}]
 const handoffTasks=[{opportunity_id:'o',source_version:2,status:'pending'},{opportunity_id:'o',source_version:1,status:'pending'}]
 const r=run({status:'confirmado'},{handoffs,handoffTasks,reservations:[{opportunity_id:'o',proposal_id:'old',status:'confirmed'}]})
 assert(!r.reserved);assert(r.flags.includes('1 tarefas sem responsável nominal'))
 assert(run({status:'confirmado'},{reservations:[{opportunity_id:'o',proposal_id:'p',status:'confirmed'}]}).reserved)
});

test('Hoje e amanhã exige conferência mesmo sem etapa operacional',()=>{
 const r=run({date:'2026-12-18'}, {}, []);
 assert.equal(r.priority,0);assert(r.critical);assert.match(r.action,/aceite, sinal, reserva/);
 assert(r.flags.includes('Reserva desta versão não confirmada nos dados carregados'));
 const next=run({date:'2026-12-19'});assert.equal(next.priority,1);assert(next.critical);assert(!next.draft);
});
test('Comprovante de outra revisão ou sem número não comprova entrega',()=>{
 for(const reviewed_revision of [null,1,3])assert.notEqual(run({}, {outbox:[{proposal_id:'p',reviewed_revision,delivery_status:'delivered'}]}).evidence,'Entrega registrada, sem visualização');
 assert.equal(run({}, {outbox:[{proposal_id:'p',opportunity_id:'o',reviewed_revision:2,delivery_status:'delivered'}]}).evidence,'Entrega registrada, sem visualização');
});

test('Entrega com oportunidade diferente não é atribuída à proposta atual',()=>{
 assert.notEqual(run({}, {outbox:[{proposal_id:'p',opportunity_id:'other',reviewed_revision:2,delivery_status:'delivered'}]}).evidence,'Entrega registrada, sem visualização');
});

test('Versão pronta com versão anterior enviada orienta conciliação, sem rascunho de contato',()=>{
 const row={id:'p',oportunidade_id:'o',versao:2,revision:2,is_current:true,publication_status:'ready',status:'proposta_pronta'};
 const previous={id:'old',oportunidade_id:'o',versao:1,is_current:false,publication_status:'sent',sent_at:'2026-12-01'};
 const i={...item,status:'proposta_pronta',isCurrentVersion:true,publicationStatus:'ready',previousSentVersion:1,version:2,sentAt:''};
 const get=(items,proposals,extra={})=>ctx.buildReviewQueue(items,{...ops,...extra},proposals,[],()=>({overdue:true}),new Date('2026-12-18T12:00Z'))[0];
 const r=get([i],[row,previous]);
 assert(r.reconcile);assert.match(r.action,/registrar somente a versão confirmada/);assert.equal(r.draft,'');assert.match(r.flags.join(' '),/V1 consta enviada; V2 sem envio registrado/);
 assert(!get([i],[row,{...previous,oportunidade_id:'other'}]).reconcile);
 assert.match(get([{...i,clientResponse:'alteracao'}],[row,previous]).action,/Revisar resposta/);
 assert.match(get([{...i,date:'2026-12-18'}],[row,previous]).action,/aceite, sinal, reserva/);
});
