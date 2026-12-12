const {test}=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),vm=require('node:vm');
const source=fs.readFileSync(`${__dirname}/../app.js`,'utf8');
const ctx=vm.createContext({getProposalStatusLabel:status=>status==='confirmado'?'SINAL RECEBIDO':String(status)});
vm.runInContext(source.slice(source.indexOf('function getSalesFunnelState('),source.indexOf('function getSalesFunnelStateForItem(')),ctx);
vm.runInContext(source.slice(source.indexOf('function getSalesFunnelItems('),source.indexOf('function renderSalesFunnelOverview(')),ctx);
vm.runInContext(source.slice(source.indexOf('function getOperationalAgendaStatusLabel('),source.indexOf('\\nfunction renderAgendaItemCard')),ctx);
const now=Date.parse('2026-10-23T12:00:00Z');
const proposal=changes=>({id:'p',kind:'proposal',status:'negociacao',snapshot:{},...changes});
const stage=(p,wait)=>ctx.getSalesFunnelState(p,wait,now)?.id;

const signalCases = [
 ['approved without payment', {clientResponse:'confirmar'}, true],
 ['approved without an event date', {clientResponse:'confirmar',date:null}, true],
 ['proof attachment alone is not received money', {clientResponse:'confirmar',hasSignalProof:true}, true],
 ['unapproved negotiation', {}, false],
 ['sent without approval', {status:'proposta_enviada',sentAt:'2026-10-22T12:00:00Z'}, false],
 ['change requested', {clientResponse:'alteracao'}, false],
 ['draft with inherited approval', {clientResponse:'confirmar',isDraft:true}, false],
 ['approved proof in validation', {clientResponse:'confirmar',snapshot:{pagamentoSinal:{valor:100,validacaoPendente:true}}}, false],
 ['paid but commercial stage inconsistent', {clientResponse:'confirmar',paymentPaidTotal:100,snapshot:{pagamentoSinal:{valor:100}}}, false],
 ['confirmed legacy without payment evidence', {status:'confirmado',clientResponse:'confirmar'}, false],
 ['confirmed legacy with attachment only', {status:'confirmado',clientResponse:'confirmar',hasSignalProof:true}, false],
 ['confirmed with validated payment', {status:'confirmado',clientResponse:'confirmar',paymentPaidTotal:100,snapshot:{pagamentoSinal:{valor:100}}}, false],
 ...['cancelado','perdido','pos_venda','realizado'].map(status=>[status,{status,clientResponse:'confirmar'},false]),
 ['pending outcome', {stage:'desfecho_pendente',clientResponse:'confirmar'}, false],
 ['lead with approval-like legacy data', {kind:'request',clientResponse:'confirmar'}, false],
];
for (const [name, changes, expected] of signalCases) test(`shared signal criterion: ${name}`,()=>{
 const item=proposal(changes),before=JSON.stringify(item);
 assert.equal(ctx.isApprovedAwaitingSignal(item),expected);
 for (const conversation of [null,{waiting:'unknown'},{waiting:'team',message:{occurred_at:'2026-10-23T11:00:00Z'}}]) {
  assert.equal(stage(item,conversation)==='approved',expected);
 }
 assert.equal(JSON.stringify(item),before);
});
test('a lead and an unsent ready proposal have separate next steps',()=>{
 assert.equal(stage({kind:'request',status:'lead_recebido'}),'lead');
 assert.equal(stage(proposal({status:'proposta_pronta',publicationStatus:'ready'})),'ready');
 assert.equal(stage(proposal({isDraft:true,publicationStatus:'draft'})),'preparation');
});
for(const status of ['proposta_enviada','negociacao','confirmado'])test(`${status} alone proves neither sending nor payment`,()=>assert.equal(stage(proposal({status})),'review'));
test('sending must be recorded with a valid nonfuture timestamp',()=>{
 for(const sentAt of ['',null,'bad','2027-01-01'])assert.equal(stage(proposal({sentAt})),'review');
 assert.equal(stage(proposal({sentAt:'2026-10-22T12:00:00Z'})),'waiting');
});
test('approval awaiting signal differs from a change request or generic reply',()=>{
 assert.equal(stage(proposal({clientResponse:'confirmar'})),'approved');
 assert.equal(stage(proposal({clientResponse:'alteracao'})),'changes');
 assert.equal(stage(proposal({clientResponse:'cancelar'})),'reply');
 assert.equal(stage(proposal({clientResponse:'duvida'})),'reply');
});
test('a proof is not collected money; pending validation blocks the won state',()=>{
 assert.equal(stage(proposal({clientResponse:'confirmar',hasSignalProof:true})),'approved');
 assert.equal(stage(proposal({status:'confirmado',paymentPaidTotal:100,snapshot:{pagamentoSinal:{valor:100,validacaoPendente:true}}})),'validation');
 assert.equal(stage(proposal({status:'confirmado',paymentPaidTotal:100,snapshot:{pagamentoSinal:{valor:100}}})),'won');
 assert.equal(stage(proposal({status:'confirmado',paymentPaidTotal:0,snapshot:{pagamentoSinal:{valor:100}}})),'review');
});
test('draft cannot inherit old approval or old send as current readiness',()=>{
 assert.equal(stage(proposal({isDraft:true,clientResponse:'confirmar',sentAt:'2026-10-22T12:00:00Z'})),'preparation');
  assert.equal(stage(proposal({isDraft:true,status:'confirmado',paymentPaidTotal:100,snapshot:{pagamentoSinal:{valor:100}}})),'preparation');
});
test('new customer message needs a reply; old message before recorded send does not',()=>{
 const p=proposal({sentAt:'2026-10-22T12:00:00Z'});
 assert.equal(stage(p,{waiting:'team',message:{occurred_at:'2026-10-23T10:00:00Z'}}),'reply');
 assert.equal(stage(p,{waiting:'team',message:{occurred_at:'2026-10-22T10:00:00Z'}}),'waiting');
 assert.equal(stage(p,{waiting:'unknown'}),'review');
 assert.equal(stage(proposal({}),{waiting:'client'}),'review');
});
test('closed outcomes and post-sale do not pollute the active funnel',()=>{
 for(const status of ['cancelado','perdido','pos_venda','realizado'])assert.equal(stage(proposal({status})),undefined);
 assert.equal(stage(proposal({stage:'desfecho_pendente'})),undefined);
});
test('one opportunity is counted once, preferring its working proposal to its lead',()=>{
 const lead={id:'l',kind:'request',opportunityId:'o'},p=proposal({opportunityId:'o'}),rows=[lead,p];
 const before=JSON.stringify(rows),result=ctx.getSalesFunnelItems(rows);assert.equal(result.length,1);assert.equal(result[0].id,'p');assert.equal(JSON.stringify(rows),before);
 assert.equal(ctx.getSalesFunnelItems([{...lead,opportunityId:''},{...p,opportunityId:''}]).length,2);
});

test('an explicit move after sending survives a refresh without inventing a reply or a deposit',()=>{
 const sentAt='2026-10-22T12:00:00Z',at='2026-10-23T10:00:00Z';
 for(const entry of [{type:'etapa',at,detail:'Proposta sem resposta → Em negociação.'},{type:'etapa',at,toStatus:'negociacao'}]) {
  const p=proposal({sentAt,snapshot:{_dashboard_summary:true,commercialHistory:[{type:'comentario'},entry,{type:'envio'}]}});
  const before=JSON.stringify(p);
  assert.equal(stage(p),'negotiating');
  assert.equal(stage({...p,clientResponse:'alteracao'}),'changes');
  assert.equal(stage({...p,clientResponse:'confirmar'}),'approved');
  assert.equal(stage({...p,isDraft:true}),'preparation');
  assert.equal(stage({...p,status:'proposta_enviada'}),'waiting');
  assert.equal(stage({...p,sentAt:'2026-10-23T11:00:00Z'}),'waiting');
  assert.equal(stage(p,{waiting:'team',message:{occurred_at:'2026-10-23T11:00:00Z'}}),'reply');
  assert.equal(stage({...p,snapshot:{...p.snapshot,pagamentoSinal:{validacaoPendente:true}}}),'validation');
  assert.equal(JSON.stringify(p),before);
  const ready={...p,publicationStatus:'ready',sentAt:null};
  assert.equal(stage(ready),'negotiating');
  assert.match(ctx.getSalesFunnelState(ready).evidence,/não tem envio/);
 }
});
test('earlier negotiations and mismatched transition records never reclassify the current send',()=>{
 const sentAt='2026-10-22T12:00:00Z',at='2026-10-23T10:00:00Z';
 const move={type:'etapa',at,toStatus:'negociacao'};
 for(const commercialHistory of [[{type:'envio'},move],[{...move,toStatus:'proposta_enviada'},move],[{...move,at:'invalid'}],{},null]) {
  assert.equal(stage(proposal({sentAt,snapshot:{commercialHistory}})),'waiting');
 }
});

test('operational agenda does not label an unvalidated confirmed stage as signal received',()=>{
 const unvalidated={kind:'proposal',status:'confirmado',snapshot:{},paymentPaidTotal:0};
 assert.equal(ctx.getOperationalAgendaStatusLabel(unvalidated),'Situação a conferir');
 const validated={...unvalidated,paymentPaidTotal:100,snapshot:{pagamentoSinal:{valor:100}}};
 assert.equal(ctx.getOperationalAgendaStatusLabel(validated),'SINAL RECEBIDO');
});
