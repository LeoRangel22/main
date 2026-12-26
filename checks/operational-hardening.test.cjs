const {test}=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),vm=require('node:vm');
const app=fs.readFileSync(__dirname+'/../app.js','utf8');
const ops=fs.readFileSync(__dirname+'/../event-operations.js','utf8');
const CommercialPriority=require('../commercial-rules.js');
const {CommercialStage,normalizeProposalStatus}=CommercialPriority;
const now=new Date('2026-12-19T01:00:00Z'); // 22:00 on Dec 18 in Rio
const slice=(s,a,b)=>s.slice(s.indexOf(a),s.indexOf(b,s.indexOf(a)));
const fixture=(id,changes={})=>({id,kind:'proposal',opportunityId:id,name:'Cliente '+id,status:'proposta_enviada',date:'2026-12-18',time:'12:00',duration:2,sentAt:'2026-12-17T12:00Z',channelRecorded:true,...changes});
const esc=s=>String(s??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
test('Agenda at the Rio day boundary surfaces every active event, not only won events',()=>{
 const c=vm.createContext({CommercialPriority,CommercialStage,normalizeProposalStatus,getSalesFunnelStateForItem:i=>CommercialStage.of(i,null,+now),getReportStatus:i=>i.status,formatDateFromIso:x=>x,operationStatuses:new Set(['confirmado','planejamento','evento_proximo'])});
 vm.runInContext(slice(app,'function getCommercialCalendarEntries(','function renderCommercialCalendar(')+slice(app,'function getOperationalAgendaCollections(','function renderAgendaItemCard('),c);
 const rows=[fixture('no-confirmation'),fixture('paid',{auditedSignal:true,status:'confirmado',time:'15:00'}),fixture('tomorrow',{date:'2026-12-19'}),fixture('lead',{kind:'request',status:'lead_recebido',date:'2026-12-19'}),fixture('canceled',{status:'cancelado'}),fixture('past',{date:'2026-12-17',status:'planejamento'}),fixture('another-version',{opportunityId:'paid'}),fixture('excluded',{status:'perdido'}),fixture('late',{date:'2026-12-20'})];
 const snapshot=JSON.stringify(rows),r=c.getOperationalAgendaCollections(rows,now);
 assert.equal(r.today,'2026-12-18');assert.equal(r.upcoming.length,4);
 assert.equal(r.upcoming.find(i=>i.id==='no-confirmation').closed,false);
 assert.equal(r.upcoming.find(i=>i.id==='paid').closed,true);
 assert(r.upcoming.some(i=>i.id==='lead'));assert.equal(r.planningQueue.length,1);
 assert.equal(JSON.stringify(rows),snapshot);
});
test('Agenda detects overnight overlaps, skips unknown duration and deduplicates opportunity IDs',()=>{
 const c=vm.createContext({CommercialPriority,CommercialStage,normalizeProposalStatus,getSalesFunnelStateForItem:i=>CommercialStage.of(i,null,+now),getReportStatus:i=>i.status,formatDateFromIso:x=>x,operationStatuses:new Set()});
 vm.runInContext(slice(app,'function getCommercialCalendarEntries(','function renderCommercialCalendar(')+slice(app,'function getOperationalAgendaCollections(','function renderAgendaItemCard('),c);
 const r=c.getOperationalAgendaCollections([fixture('night',{time:'23:00'}),fixture('morning',{date:'2026-12-19',time:'00:30'}),fixture('duplicate',{opportunityId:'morning',date:'2026-12-19',time:'00:30'}),fixture('unknown',{time:'23:30',briefingDuration:null})],now);
 assert.equal(r.conflicts.length,1);assert.match(r.conflicts[0].note,/night.*morning/);
});
test('Urgent same-day commercial case supersedes ordinary follow-up even if its deadline was set before the event',()=>{
 const item=fixture('today',{due:'2026-12-18T12:00:00Z'});
 const rows=CommercialPriority.rank([{item,title:'Retomar proposta',track:'Comercial',priority:60}],{now:+now,planFor:i=>({due:i.due,overdue:true,owner:'Eventos'}),scheduledFor:()=>null,trackFor:()=> 'Comercial'});
 assert.equal(rows[0].layer,1);assert.equal(rows[0].title,'Apurar evento iniciado');assert(rows[0].reasonCodes.includes('after_start'));
});
test('Execution queue lists an open same-day or next-day case even when its commercial action is not overdue',()=>{
 const state={proposals:[]};const eventOps={handoffs:[],handoffTasks:[],reservations:[]};
 const c=vm.createContext({state,eventOps,opsExecutionState:()=>({rows:[]}),operationStatuses:new Set(['confirmado']),getTaskPlan:()=>({due:'2026-12-19T12:00Z',owner:'Eventos',overdue:false}),getOpsIncoming:()=>null,hasValidatedSignal:()=>false});
 vm.runInContext(slice(ops,'function opsPreviousSendToReconcile(','function renderOpsExecution('),c);
 const entries=c.getOpsExecutionEntries([fixture('today'),fixture('tomorrow',{date:'2026-12-19'}),fixture('later',{date:'2026-12-20'}),fixture('past',{date:'2026-12-17'})],now);
 assert.equal(entries.length,2);assert.equal(entries[0].item.id,'today');assert.equal(entries[1].item.id,'tomorrow');assert.match(entries[0].reason,/conferir aceite, sinal, reserva/);
});
test('Communication exceptions distinguish a pause from an accepted attempt, and preserve only historical destination and safe diagnostic',()=>{
 const p={id:'p',oportunidade_id:'o',revision:2,is_current:true,cliente_email:'current@example.test',cliente_nome:'Cliente'};
 const o={id:'o',cliente_email:'current@example.test'};
 const base={proposal_id:'p',opportunity_id:'o',reviewed_revision:2,channel:'email',created_at:'2026-12-18T15:00Z'};
 const rows=[
  {...base,id:'paused',status:'paused',attempts:0,destination:'old@example.test',detail:'A proposta mudou após a revisão. Nenhuma mensagem foi tentada.'},
  {...base,id:'accepted',status:'accepted',attempts:1,provider_id:'ref'},
  {...base,id:'failed',status:'failed',destination:'historical@example.test',detail:'ZeptoMail recusou o envio (HTTP 401). secret=synthetic_private_value'},
  {...base,id:'uncertain',status:'accepted',delivery_status:'uncertain',detail:'secret=synthetic_private_value'},
  {...base,id:'unknown',status:'failed',destination:'<script>bad</script>'}
 ];
 const c=vm.createContext({eventOps:{outbox:rows},state:{proposals:[p],opportunities:[o]},escapeHtml:esc,opsMessageStatus:()=>'',formatSavedAt:x=>x});
 vm.runInContext(slice(ops,'function opsHistoricalDestination(','// A conferência usa apenas'),c);
 const result=c.opsCommunicationExceptions(rows,[p],[o],+now);
 assert.deepEqual(Array.from(result,x=>x.category),['paused','receipt','failed','uncertain','failed']);
 assert.equal(result[2].destination,'historical@example.test');assert.match(result[2].diagnostic,/HTTP 401/);
 assert.equal(result[3].destination,'Não registrado');assert.match(result[3].diagnostic,/sanitizado/);
 assert.match(result[4].destination,/inválido/);assert.match(result[4].diagnostic,/não registrado/);
 const html=c.renderOpsCommunicationExceptions();
 assert.match(html,/Pausado sem tentativa de transporte/);assert.match(html,/Sem recibo de entrega/);
 assert.match(html,/Destino histórico: historical@example.test/);assert.match(html,/Diagnóstico: Provedor recusou a tentativa/);
 assert(!html.includes('current@example.test'));assert(!html.includes('synthetic_private_value'));assert(!html.includes('<script>'));
});

test('A contradictory historical association cannot expose the name or open the wrong event',()=>{
 const c=vm.createContext({});
 vm.runInContext(slice(ops,'function opsHistoricalDestination(','function renderOpsCommunicationExceptions('),c);
 const row={id:'s',proposal_id:'p',opportunity_id:'other',reviewed_revision:2,status:'accepted',delivery_status:'delivered',channel:'email'};
 const r=c.opsCommunicationExceptions([row],[{id:'p',oportunidade_id:'correct',cliente_nome:'wrong-name',revision:2,is_current:true}],[{id:'other',responsavel_email:'wrong-owner'}])[0];
 assert.equal(r.category,'unlinked');assert.equal(r.version,'unknown');assert.equal(r.name,'Vínculo a conferir');assert.equal(r.owner,'');assert(!r.canOpen);
});
test('Operations chooses the existing proposal over a duplicate request in the same opportunity',()=>{
 const c=vm.createContext({getPipelineItems:()=>[{kind:'request',id:'lead',opportunityId:'o'},{kind:'proposal',id:'proposal',opportunityId:'o'},{kind:'request',id:'other',opportunityId:'x'}]});
 vm.runInContext(slice(ops,'function getOpsItems(','function getOpsOpenItems('),c);
 assert.deepEqual(Array.from(c.getOpsItems(),i=>i.id),['proposal','other']);
});

test('Operational agenda renders safely before the operations script loads and only confirms the exact current reservation',()=>{
 const entry=fixture('test',{closed:true});const nodes={operationsAgenda:{},operationsAgendaMeta:{}};
 const state={supabase:{},session:{user:{id:'user'}}};
 const c=vm.createContext({nodes,state,renderCommercialCalendar:()=>{},getOperationalAgendaCollections:()=>({today:entry.date,upcoming:[entry],planningQueue:[],conflicts:[],busiestDay:'Agenda'}),renderAgendaItemCard:(i,o)=>o.footer,renderConflictCard:()=>'',getAgendaEventLabel:()=>'',formatMoney:String,escapeHtml:esc});
 vm.runInContext(slice(app,'function renderOperationsAgenda(','function getClientResponseLabel('),c);
 c.renderOperationsAgenda([entry]);
 assert.match(nodes.operationsAgenda.innerHTML,/reserva a consultar/);
 c.eventOps={loadedFor:'other-user',reservations:[{opportunity_id:'test',proposal_id:'test',status:'confirmed'}]};
 c.renderOperationsAgenda([entry]);assert.match(nodes.operationsAgenda.innerHTML,/reserva a consultar/);
 c.eventOps={loadedFor:'user',reservations:[{opportunity_id:'test',proposal_id:'old',status:'confirmed'}]};
 c.renderOperationsAgenda([entry]);assert.match(nodes.operationsAgenda.innerHTML,/reserva não confirmada nos dados/);
 c.eventOps.reservations.push({opportunity_id:'test',proposal_id:'test',status:'confirmed'});
 c.renderOperationsAgenda([entry]);assert.match(nodes.operationsAgenda.innerHTML,/reserva registrada/);
});
