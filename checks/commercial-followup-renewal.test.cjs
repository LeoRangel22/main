const {test}=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),vm=require('node:vm');
const priority=require('../commercial-rules.js');
const app=fs.readFileSync(__dirname+'/../app.js','utf8'),ops=fs.readFileSync(__dirname+'/../event-operations.js','utf8');
const slice=(s,a,b)=>s.slice(s.indexOf(a),s.indexOf(b,s.indexOf(a)));
const now=Date.parse('2026-12-23T18:00:00Z');
test('rolling synthetic proposal fixtures remain valid when their event dates cross a year boundary',()=>{
 const c=vm.createContext({});
 vm.runInContext(slice(app,'function qaTermsForEventDate(','function createQaProposalSnapshot('),c);
 vm.runInContext(slice(app,'function tariffValidUntil(','function tariffApplicationIdentity('),c);
 const realTerms='Condições de 2026\nVALIDADE: eventos até o dia 31/12/2026.\nOutras condições: 31/12/2026.';
 assert.equal(c.qaTermsForEventDate('2026-12-31',realTerms),realTerms);
 const syntheticTerms=c.qaTermsForEventDate('2027-01-02',realTerms);
 assert.equal(c.tariffValidUntil(syntheticTerms),'2027-12-31');
 assert.equal(syntheticTerms,realTerms.replace('VALIDADE: eventos até o dia 31/12/2026.','VALIDADE: eventos até o dia 31/12/2027.'));
 assert.equal(c.tariffValidUntil(realTerms),'2026-12-31');
 assert.equal(c.qaTermsForEventDate('',realTerms),realTerms);
 assert.equal(c.qaTermsForEventDate('2027-01-02','Sem validade de data.'),'Sem validade de data.');
});
const prior={id:'p',oportunidade_id:'o',is_current:true,publication_status:'sent',status:'proposta_enviada',sent_at:'2026-11-30T23:23:00Z',created_at:'2026-11-30T23:20:00Z',public_token_expires_at:'2027-03-23T22:24:00Z',data_evento:'2027-01-30',snapshot:{event:{validity:'14 dias'}}};
test('expired commercial validity creates a fresh version even with identical duration; plain internal save does not',()=>{
 assert.equal(priority.renewal(prior, now).commercial,true);assert.equal(priority.renewal(prior,now).link,false);
 for(const options of [{renewValidity:true,asDraft:true},{markReady:true},{forSharing:true}])assert(priority.newVersionForSave(prior,false,false,options,now));
 assert.equal(priority.newVersionForSave(prior,false,false,{asDraft:true},now),false);
 const renewed={...prior,sent_at:'2026-12-23T17:00Z',created_at:'2026-12-23T17:00Z'};
 assert(!priority.renewal(renewed,now).needed);assert(!priority.newVersionForSave(renewed,false,false,{forSharing:true},now));
 assert(priority.renewal({...renewed,public_token_revoked_at:'2026-12-23T17:30Z'},now).needed);
});
test('renewal never recommends replacing booked, terminal, historical, or paid agreements',()=>{
 for(const patch of [{is_current:false},{status:'cancelado'},{journey_booked_locked:true},{data_evento:'2026-12-22'},{cliente_resposta:'confirmar'},{snapshot:{event:{validity:'14 dias'},pagamentoSinal:{valor:100}}},{snapshot:{amendmentOf:{id:'x'}}}])
   assert.equal(priority.renewal({...prior,...patch},now),null);
});
test('a real contact may be separated from pending work only with a future safe return and no newer client response',()=>{
 const item={id:'p',kind:'proposal',status:'proposta_enviada',publicationStatus:'sent',isCurrentVersion:true,channelRecorded:true,sentAt:'2026-12-22T12:00Z',date:'2027-01-15',time:'12:00',snapshot:{event:{validity:'14 dias'}}};
 const o={ultimo_contato_em:'2026-12-23T16:00Z'},due='2026-12-24T12:00Z';
 assert(priority.waitingContact(item,o,due,now));
 for(const bad of [{...o,ultimo_contato_em:null},{...o,ultimo_contato_em:'2026-12-21T00:00Z'},{...o,ultima_resposta_cliente_em:'2026-12-23T17:00Z'},{...o,ultima_resposta_cliente_em:o.ultimo_contato_em}])
   assert(!priority.waitingContact(item,bad,due,now));
 assert(!priority.waitingContact(item,o,'2026-12-23T17:00Z',now));
 assert(!priority.waitingContact({...item,date:'2026-12-24',time:'08:00'},o,due,now));
 assert(!priority.waitingContact({...item,sentAt:'2026-11-30T20:00Z'},o,due,now));
 assert(!priority.waitingContact({...item,channelRecorded:false},o,due,now));
});
test('manual resend of sent version does not modify original date, signal deadline, or proposal row',async()=>{
 const proposal={...prior,revision:7,snapshot:{event:{validity:'14 dias',signalDeadlineAt:'2026-12-02T00:00Z'}}};
 let contact=null,writes=0;
 const client={from:()=>({select:()=>({eq:()=>({single:async()=>({data:proposal})})})})};
 const ctx=vm.createContext({state:{supabase:client,session:{user:{id:'seller'}}},QA_MODE:false,remoteProposalMayShare:async()=>true,
   getPipelineItems:()=>[{id:'p',kind:'proposal',opportunityId:'o'}],recordCommercialOutbound:async(i,p)=>{contact={i,p};return {planned:true}},
   persistEventProposal:async()=>{writes++;throw Error('no rewrite')},showToast(){},Date});
 vm.runInContext(slice(app,'async function registerConfirmedProposalSend(','function openManualSendDialog('),ctx);
 const at=new Date(Date.now()-60000).toISOString();
 assert(await ctx.registerConfirmedProposalSend(proposal,'WhatsApp',at,'manual-id'));
 assert.equal(writes,0);assert.equal(contact.p.at,at);assert.equal(contact.p.requestId,'manual-id');assert.equal(proposal.sent_at,prior.sent_at);
 assert.equal(proposal.snapshot.event.signalDeadlineAt,'2026-12-02T00:00Z');
});
test('manual send can be recorded for exact ready or sent current version, not on old or closed ones',()=>{
 const c=vm.createContext({});vm.runInContext(slice(app,'function canRegisterManualProposalSend(','function openManualSendDialog('),c);
 assert(c.canRegisterManualProposalSend(prior));
 assert(c.canRegisterManualProposalSend({...prior,publication_status:'ready',status:'proposta_pronta'}));
 for(const patch of [{is_current:false},{publication_status:'draft'},{status:'confirmado'},{journey_booked_locked:true},{oportunidade_id:null}])assert(!c.canRegisterManualProposalSend({...prior,...patch}));
});
test('manual contact uses the existing record RPC and protects a newer client reply from being overwritten',async()=>{
 const now=Date.now(),at=new Date(now-60000).toISOString();
 const item={id:'p',kind:'proposal',status:'proposta_enviada',opportunityId:'o',date:'2099-01-01',time:'12:00',sentAt:new Date(now-3600000).toISOString(),snapshot:{event:{validity:'14 dias'}}};
 for(const newer of [false,true]){
   const row={id:'o',status:item.status,updated_at:'reviewed',ultimo_contato_em:at,ultima_resposta_cliente_em:newer?new Date(now).toISOString():null,metadata:{}};
   let writes=0,payload=null,cas=false;
   const chain={select(){return this},eq(k,v){if(k==='updated_at'&&v==='reviewed')cas=true;return this},single:async()=>({data:row}),update(){writes++;return chain}};
   const client={from:()=>chain,rpc:async(name,p)=>{assert.equal(name,'record_event_message');payload=p;return {data:{id:p.request_id,opportunity_id:p.target_opportunity}}}};
   const c=vm.createContext({CommercialPriority:priority,state:{supabase:client,session:{user:{id:'seller'}}},QA_MODE:false,ensureTeamSessionForWrite:async()=>({ok:true}),getPipelineItems:()=>[item],invalidateCommercialDashboard(){},loadCommercialInsights:async()=>{},loadEventOperations:async()=>{},renderPipeline(){},Date});
   vm.runInContext(slice(ops,'function manualContactReturnAt(','function showOpsRecord('),c);
   const result=await c.recordCommercialOutbound(item,{channel:'email',body:'Contato sintético',at,requestId:'request-id'});
   assert.equal(payload.message_direction,'outbound');assert.equal(payload.target_opportunity,'o');
   assert.equal(writes,newer?0:1);assert.equal(result.planned,!newer);assert.equal(cas,!newer);
 }
});
test('failed, paused, accepted and duplicate outcomes remain different and never imply a new delivery',()=>{
 const c=vm.createContext({});vm.runInContext(slice(app,'function proposalSendOutcome(','function renderProposalSendFeedback('),c);
 assert.equal(c.proposalSendOutcome({ok:false,deliveryStatus:'failed'},new Error()).status,'failed');
 assert.equal(c.proposalSendOutcome({ok:false,deliveryStatus:'paused'},new Error()).status,'paused');
 assert.match(c.proposalSendOutcome({ok:true,duplicate:true,deliveryStatus:'accepted'},null).message,/Nenhuma nova mensagem/);
});
test('ready revision exposes only an older sent version from its own opportunity',()=>{
 const source=fs.readFileSync(__dirname+'/../commercial-rules.js','utf8');
 const previous={...prior,id:'old',versao:1,is_current:false},current={...prior,id:'new',versao:2,is_current:true,publication_status:'ready',status:'proposta_pronta',sent_at:null};
 const other={...previous,id:'other',oportunidade_id:'other',versao:1};
 const context=vm.createContext({state:{proposals:[current,other,previous]},normalizeProposalStatus:x=>x,Date});
 vm.runInContext(slice(source,'function getWorkingProposals()','let commercialOpportunityIndex'),context);
 let selected=context.getWorkingProposals().find(p=>p.id==='new');
 assert.equal(selected.previousSentVersion,1);
 assert.equal(selected.publication_status,'ready');assert.equal(selected.sent_at,null);
 assert.equal(current.previousSentVersion,undefined);
 for(const bad of [{...previous,sent_at:null},{...previous,publication_status:'draft',oportunidade_id:'other'},{...previous,versao:3},{...previous,oportunidade_id:'other'}]){
   context.state.proposals=[current,bad];
   selected=context.getWorkingProposals().find(p=>p.id==='new');
   assert.equal(selected?.previousSentVersion,undefined);
 }
 context.state.proposals=[{...current,publication_status:'sent',sent_at:prior.sent_at},previous];
 assert.equal(context.getWorkingProposals()[0].previousSentVersion,undefined);
});
