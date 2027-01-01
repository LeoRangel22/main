const {test}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const source=fs.readFileSync(__dirname+'/../event-operations.js','utf8');
const start=source.indexOf('function getOpsConversationMessages('),end=source.indexOf('function renderOpsTriage(',start);
const statusStart=source.indexOf('function opsMessageStatus('),statusEnd=source.indexOf('function renderEventOperations(',statusStart);
assert.ok(start>=0&&end>start&&statusStart>=0&&statusEnd>statusStart);
const create=new Function('state','eventOps','QA_MODE','commercialRefreshError','commercialClient','escapeHtml','formatSavedAt','getClientResponseLabel','Date',
 source.slice(statusStart,statusEnd)+source.slice(start,end)+'\nreturn {render:renderOpsInbox,wait:getConversationWait,reference:typeof getOpsMessageReference==="function"?getOpsMessageReference:null};');
const now=Date.parse('2027-01-01T12:00:00Z');
class FixedDate extends Date{static now(){return now;}}
const escape=x=>String(x??'').replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('>','&gt;').replaceAll('"','&quot;').replaceAll("'","&#39;");
function fixture({qa=true,refreshError=''}={}){
 const current={id:'proposal-current',oportunidade_id:'event-fixture',versao:2,revision:9,is_current:true};
 const old={id:'proposal-old',oportunidade_id:'event-fixture',versao:1,revision:7,is_current:false};
 const state={session:{user:{id:'team-fixture'}},supabase:{},proposals:[current,old]};
 const item={id:current.id,opportunityId:'event-fixture',kind:'proposal'};
 const message={id:'message-fixture',opportunity_id:item.opportunityId,proposal_id:current.id,proposal_revision:4,direction:'inbound',channel:'email',source:'provider',body:'Synthetic reply',occurred_at:'2027-01-01T11:00:00Z'};
 const ops={loadedFor:'team-fixture',error:'',loading:null,messages:[message]};
 const api=create(state,ops,qa,refreshError,state.supabase,escape,x=>x,()=> 'Legacy public reply',FixedDate);
 return {state,item,message,current,old,ops,api,html:()=>api.render(item)};
}
test('the history shows the recorded revision rather than the current technical revision',()=>{
 const f=fixture(),html=f.html();assert.match(html,/Proposta V2 · revisão registrada 4/);assert.doesNotMatch(html,/revisão registrada 9/);
 assert.match(html,/Synthetic reply/);
});
test('a late reply to V1 retains its origin while V2 is selected',()=>{
 const f=fixture();f.message.proposal_id=f.old.id;f.message.proposal_revision=2;
 const html=f.html();assert.match(html,/Proposta V1 · revisão registrada 2 · outra versão da proposta/);
 assert.match(html,/Equipe precisa retornar/);assert.match(html,/Synthetic reply/);
});
test('a missing revision is not reconstructed from the selected proposal',()=>{
 const f=fixture();delete f.message.proposal_revision;
 assert.match(f.html(),/Proposta V2 · revisão não registrada/);assert.doesNotMatch(f.html(),/revisão registrada 9/);
});
test('a missing proposal link is not reconstructed from body or contact information',()=>{
 const f=fixture();delete f.message.proposal_id;f.message.body='Synthetic reply mentioning V2 and person@example.test';
 const html=f.html();assert.match(html,/Origem da proposta não comprovada/);assert.doesNotMatch(html,/Proposta V2 · revisão registrada/);
});
test('a proposal missing from the loaded collection stays unresolved',()=>{
 const f=fixture();f.message.proposal_id='not-loaded';
 assert.match(f.html(),/Origem da proposta não comprovada/);assert.doesNotMatch(f.html(),/Proposta V2 · revisão registrada/);
});
test('a mismatched opportunity never acquires the selected version',()=>{
 const f=fixture();f.current.oportunidade_id='another-event';
 assert.match(f.html(),/Referência de proposta inconsistente/);assert.doesNotMatch(f.html(),/Proposta V2 · revisão registrada/);
});
test('duplicate proposal identities are ambiguous instead of selecting the first row',()=>{
 const f=fixture();f.state.proposals.push({...f.current,versao:99});
 assert.match(f.html(),/Referência de proposta inconsistente/);assert.doesNotMatch(f.html(),/Proposta V99/);
});
test('a different event remains outside both the thread and waiting summary',()=>{
 const f=fixture();f.ops.messages.push({...f.message,id:'unrelated',opportunity_id:'another-event',body:'Unrelated body',occurred_at:'2027-01-01T11:30:00Z'});
 const html=f.html();assert.doesNotMatch(html,/Unrelated body/);assert.match(html,/Proposta V2 · revisão registrada 4/);
});
test('invalid version metadata never becomes a displayed commercial version',()=>{
 for(const versao of [undefined,null,0,-1,'01','1e2','<img>',Number.MAX_SAFE_INTEGER+1]){
  const f=fixture();f.current.versao=versao;
  assert.match(f.html(),/Origem da proposta não comprovada/);assert.doesNotMatch(f.html(),/<img>/);
 }
});
test('invalid revision metadata stays missing without changing the proposal',()=>{
 for(const revision of [undefined,null,0,-1,true,'01','2e1','<img>',Number.MAX_SAFE_INTEGER+1]){
  const f=fixture();f.message.proposal_revision=revision;const before=JSON.stringify(f.state);
  assert.match(f.html(),/Proposta V2 · revisão não registrada/);assert.equal(JSON.stringify(f.state),before);
 }
});
test('canonical integer strings preserve their recorded value',()=>{
 const f=fixture();f.current.versao='2';f.message.proposal_revision='4';
 assert.match(f.html(),/Proposta V2 · revisão registrada 4/);
});
test('manual contact retains its source without being promoted to delivery evidence',()=>{
 const f=fixture();Object.assign(f.message,{source:'manual',direction:'outbound',delivery_status:'manual_sent'});
 const html=f.html();assert.match(html,/Registro manual/);assert.match(html,/Envio manual confirmado pela equipe/);
 assert.doesNotMatch(html,/Entrega confirmada pelo servidor/);assert.match(html,/Proposta V2 · revisão registrada 4/);
});
test('provider acceptance remains distinct from delivery after adding the reference',()=>{
 const f=fixture();Object.assign(f.message,{direction:'outbound',delivery_status:'accepted'});
 assert.match(f.html(),/Aceito pelo canal · entrega não confirmada/);
 assert.doesNotMatch(f.html(),/Entrega confirmada pelo servidor/);
});
test('refresh failures suppress origin claims until the conversation is current',()=>{
 const f=fixture();f.ops.error='Synthetic read failure';
 const html=f.html();assert.match(html,/Atualize a conversa para conferir a origem/);assert.doesNotMatch(html,/Proposta V2 · revisão registrada/);
});
test('another session cannot reuse the prior loaded origin',()=>{
 const f=fixture();f.ops.loadedFor='another-team-member';
 assert.match(f.html(),/Atualize a conversa para conferir a origem/);assert.doesNotMatch(f.html(),/Proposta V2 · revisão registrada/);
});
test('an in-flight refresh does not present its origin as current',()=>{
 const f=fixture();f.ops.loading={pending:true};
 assert.match(f.html(),/Atualize a conversa para conferir a origem/);
});
test('a legacy public fallback retains its content without inventing a revision',()=>{
 const f=fixture();f.ops.messages=[];Object.assign(f.current,{cliente_resposta_em:'2027-01-01T11:00:00Z',cliente_resposta:'alteracao',cliente_mensagem:'Legacy fixture'});
 const html=f.html();assert.match(html,/Legacy fixture/);assert.match(html,/Origem da proposta não comprovada/);
 assert.doesNotMatch(html,/revisão registrada 9/);
});
test('repeated rendering changes neither financial state, messages nor waiting responsibility',()=>{
 const f=fixture();f.message.proposal_id=f.old.id;f.message.proposal_revision=2;
 f.state.proposals[0].snapshot={pagamentoSinal:null};const before=JSON.stringify({state:f.state,ops:f.ops});
 const waiting=f.api.wait(f.ops.messages,now);const first=f.html(),second=f.html();
 assert.equal(first,second);assert.equal(JSON.stringify({state:f.state,ops:f.ops}),before);
 assert.equal(f.api.wait(f.ops.messages,now).waiting,waiting.waiting);assert.equal(f.api.wait(f.ops.messages,now).since,waiting.since);
});
test('a reply to a higher version is described as another version without guessing chronology',()=>{
 const f=fixture();f.old.versao=3;f.message.proposal_id=f.old.id;
 assert.match(f.html(),/Proposta V3 · revisão registrada 4 · outra versão da proposta/);assert.doesNotMatch(f.html(),/versão anterior/);
});
test('two different identities with the same version number do not create a false origin',()=>{
 const f=fixture();f.old.versao=2;f.message.proposal_id=f.old.id;
 assert.match(f.html(),/Referência de proposta inconsistente/);assert.doesNotMatch(f.html(),/Proposta V2 · revisão registrada/);
});

test('production-mode fresh data displays the recorded origin',()=>{
 const f=fixture({qa:false});assert.match(f.html(),/Proposta V2 · revisão registrada 4/);
});
test('production-mode client replacement suppresses prior origin references',()=>{
 const f=fixture({qa:false});f.state.supabase={};
 assert.match(f.html(),/Atualize a conversa para conferir a origem/);assert.doesNotMatch(f.html(),/Proposta V2 · revisão registrada/);
});
test('production-mode refresh failure suppresses prior origin references',()=>{
 const f=fixture({qa:false,refreshError:'Synthetic refresh failure'});
 assert.match(f.html(),/Atualize a conversa para conferir a origem/);assert.doesNotMatch(f.html(),/Proposta V2 · revisão registrada/);
});

test('a loaded V1 origin does not imply a comparison with an unloaded V2 selection',()=>{
 const f=fixture();f.message.proposal_id=f.old.id;f.message.proposal_revision=2;f.state.proposals=[f.old];
 const html=f.html();assert.match(html,/Proposta V1 · revisão registrada 2 · comparação com a seleção não comprovada/);
 assert.doesNotMatch(html,/Proposta V2 · revisão registrada/);assert.match(html,/Synthetic reply/);
});
test('an unloaded selection never completes a missing recorded revision',()=>{
 const f=fixture();f.message.proposal_id=f.old.id;delete f.message.proposal_revision;f.state.proposals=[f.old];
 const html=f.html();assert.match(html,/Proposta V1 · revisão não registrada · comparação com a seleção não comprovada/);
 assert.doesNotMatch(html,/revisão registrada 7/);
});
