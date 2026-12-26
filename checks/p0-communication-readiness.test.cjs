const {test}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const vm=require('node:vm');
const operations=fs.readFileSync(__dirname+'/../event-operations.js','utf8');
const readiness=fs.readFileSync(__dirname+'/../event-readiness.js','utf8');
function fixture(){const c=vm.createContext({window:{},Date,Number,Set,state:{proposals:[],opportunities:[]},eventOps:{outbox:[]},escapeHtml:v=>String(v).replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('"','&quot;'),formatSavedAt:String,opsMessageStatus:()=>''});vm.runInContext(operations.slice(operations.indexOf('// Read-only projection of the authorized dashboard snapshot')),c);vm.runInContext(readiness,c);return c;}
const proposal={id:'p',revision:2,is_current:true,oportunidade_id:'o'};
const row={id:'s',proposal_id:'p',opportunity_id:'o',reviewed_revision:2,status:'accepted',channel:'email',created_at:'2026-12-05T15:00:00Z'};
test('accepted is not delivery, and an exact delivered receipt belongs only to its revision',()=>{
 const c=fixture(),f=r=>c.opsCommunicationExceptions([r],[proposal],[{id:'o'}],Date.parse('2026-12-06T15:00:00Z'))[0];
 assert.equal(f(row).category,'receipt');assert.equal(f({...row,delivery_status:'delivered'}).category,'confirmed');
 assert.equal(f({...row,delivery_status:'delivered',reviewed_revision:1}).category,'revision');
 assert.equal(f({...row,delivery_status:'delivered',reviewed_revision:null}).category,'unlinked');
 assert.equal(f({...row,status:'uncertain',delivery_status:'delivered'}).category,'uncertain');
 assert.equal(f(row).age,24);assert.equal(f(row).canOpen,true);
 assert.equal(f({...row,opportunity_id:'different'}).canOpen,false);
});
test('filters are composed, text is escaped, and no resend or mutation is offered',()=>{
 const c=fixture();c.state.proposals=[{...proposal,cliente_nome:'<script>bad</script>'}];c.state.opportunities=[{id:'o',responsavel_email:'owner'}];
 c.eventOps.outbox=[row,{...row,id:'wa',channel:'whatsapp',delivery_status:'delivered'}];
 c.eventOps.exceptionFilters={channel:'email',category:'receipt',version:'current',owner:'owner'};
 const html=c.renderOpsCommunicationExceptions();assert.match(html,/1 no filtro/);assert.match(html,/&lt;script>/);assert.doesNotMatch(html,/<script>|data-ops-prepare|data-ops-email-delivery/);assert.match(html,/Sem recibo de entrega/);
 c.eventOps.exceptionFilters={channel:'email',category:'confirmed'};assert.match(c.renderOpsCommunicationExceptions(),/0 no filtro/);
});
test('checklist does not complete stale, noncurrent, legacy or manually reported evidence',()=>{
 const c=fixture(),now=Date.now(),data={is_current:true,generated_at:new Date(now).toISOString(),steps:[{key:'approval',state:'not_required'},{key:'payment',state:'confirmed'},{key:'reservation',state:'pending'}]};
 let s=c.journeyReadinessSummary(data,now);assert.equal(s.total,2);assert.equal(s.confirmed,1);assert.equal(s.next,'reservation');assert.equal(s.complete,false);
 data.steps[2].state='confirmed';assert.equal(c.journeyReadinessSummary(data,now).complete,true);
 data.is_current=false;assert.equal(c.journeyReadinessSummary(data,now).complete,false);data.is_current=true;
 assert.equal(c.journeyReadinessSummary(data,now+16*60000).complete,false);
 for(const state of ['legacy','manual','uncertain','sending']){data.steps[1].state=state;assert.equal(c.journeyReadinessSummary(data,now).complete,false);}
});
test('future generated evidence is rejected before it can be presented as current',()=>{
 const c=fixture();const keys=['proposal','approval','dispatch','delivery','reply','client_acceptance','payment','reservation','operation','outcome'];
 const d={proposal_id:'p',revision:2,is_current:true,generated_at:new Date(Date.now()+86400000).toISOString(),steps:keys.map(key=>({key,state:'confirmed'}))};
 assert.equal(c.validJourneyEvidence(d,'p',2),false);
});

test('429 guidance remains sanitized and requires checking existing contacts, not resending',()=>{
 const c=fixture(),detail='ZeptoMail recusou o envio (HTTP 429). private text should not appear';
 const result=c.opsHistoricalDiagnostic({...row,detail});
 assert.match(result,/HTTP 429.*limite ou cota.*contatos manuais/);
 assert.doesNotMatch(result,/private text/);
 assert.doesNotMatch(c.opsHistoricalDiagnostic({...row,detail:'HTTP 429 private content'}),/private content|limite/);
});
