const {test}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');

const payments=fs.readFileSync(path.join(__dirname,'../payment-ui.js'),'utf8');
const start=payments.indexOf('// Entry points only:');
const end=payments.indexOf("document.addEventListener('click'",start);
assert.ok(start>=0&&end>start);
const core=new Function('state','getOpsItems','hasValidatedSignal','isSignalSession','validateOpsSignal','showToast','escapeHtml','formatDateFromIso','document','renderOperationWorkspace',
 payments.slice(start,end)+'\nreturn {signalEntryAccess,signalEntryProposals,renderOperationSignalEntry,selectOperationSignalEntry,openSignalEntry};');
const operations=fs.readFileSync(path.join(__dirname,'../event-operations.js'),'utf8');
const va=operations.indexOf('let opsSignalValidationPending=false;');
const vb=operations.indexOf('async function requestOpsDraftApproval(',va);
assert.ok(va>=0&&vb>va);
const validation=new Function('state','QA_MODE','isSignalSession','refreshCommercialDashboard','commercialRefreshError','ensureFullProposal','hasValidatedSignal','showToast','structuredClone','showSignalPaymentDialog','canMoveProposalStatus','persistEventProposal','document','signalEntryProposalEligible','createCommercialHistoryEntry','formatMoney','formatSignalPaymentDate','withCommercialHistoryEntries','upsertProposalState','loadEventOperations','renderPipeline','normalizeProposalStatus','getProposalStatusLabel',
 operations.slice(va,vb)+'\nreturn validateOpsSignal;');

function fixture(overrides={},validate=null){
 const row={id:'p-synthetic',oportunidade_id:'o-synthetic',is_current:true,publication_status:'sent',status:'negociacao',cliente_nome:'Proposta sintética',data_evento:'2099-02-03',versao:2,revision:4,snapshot:{pagamentoSinal:null},...overrides};
 const state={session:{user:{id:'u-synthetic'}},supabase:{},proposals:[row]};
 const auth={allowed:true,locked:false},calls=[],toasts=[],dom={modal:false};let release;
 const document={body:{classList:{contains:()=>auth.locked}},querySelector:s=>s==='dialog[open], .signal-modal-backdrop'&&dom.modal?{}:null,querySelectorAll:()=>[]};
 const escape=s=>String(s).replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('"','&quot;');
 const api=core(state,()=>[{id:row.id,kind:'proposal'}],s=>s?.validado===true,()=>auth.allowed,(id,...options)=>{calls.push(id);return validate?validate(id,...options):new Promise(r=>release=r);},s=>toasts.push(s),escape,s=>s,document,()=>{});
 return {row,state,auth,calls,toasts,dom,api,finish:()=>release?.()};
}
test('eligible proposal appears without mutating the agreement',()=>{
 const f=fixture(),before=JSON.stringify(f.state);assert.equal(f.api.signalEntryProposals().length,1);assert.equal(JSON.stringify(f.state),before);
});
test('unauthorized and locked sessions cannot open a financial action',async()=>{
 for(const change of [f=>f.auth.allowed=false,f=>f.auth.locked=true]){
  const f=fixture();change(f);assert.equal(f.api.signalEntryProposals().length,0);
  assert.equal(await f.api.openSignalEntry(f.row.id),false);assert.equal(f.calls.length,0);
 }
});
test('audited summaries do not offer another signal',()=>{
 assert.equal(fixture({signal_audited:true}).api.signalEntryProposals().length,0);
});
test('validated payment snapshots do not offer another signal',()=>{
 assert.equal(fixture({snapshot:{pagamentoSinal:{validado:true}}}).api.signalEntryProposals().length,0);
});
test('drafts, old versions, amendments, cancellations and post-sale are excluded',()=>{
 for(const changes of [{publication_status:'draft'},{is_current:false},{snapshot:{amendmentOf:'parent'}},{status:'cancelado'},{status:'pos_venda'}])
  assert.equal(fixture(changes).api.signalEntryProposals().length,0);
});
test('operation offers an independent picker before confirmation',()=>{
 const html=fixture().api.renderOperationSignalEntry();
 assert.match(html,/data-operation-signal-proposal/);assert.match(html,/p-synthetic/);
 assert.match(html,/data-operation-signal-entry="" disabled/);
});
test('proposal names are escaped in the operation picker',()=>{
 const html=fixture({cliente_nome:'<script>"'}).api.renderOperationSignalEntry();
 assert.ok(!html.includes('<script>'));assert.ok(html.includes('&lt;script>'));
});
test('selection is local and rejects a different proposal',()=>{
 const f=fixture(),before=JSON.stringify(f.state);
 f.api.selectOperationSignalEntry('wrong');assert.equal(f.api.signalEntryAccess.selected,'');
 f.api.selectOperationSignalEntry(f.row.id);assert.equal(f.api.signalEntryAccess.selected,f.row.id);
 assert.equal(JSON.stringify(f.state),before);
});
test('a changed session clears the pending operation selection',()=>{
 const f=fixture();f.api.selectOperationSignalEntry(f.row.id);
 f.state.session={user:{id:'other-synthetic'}};f.api.signalEntryProposals();
 assert.equal(f.api.signalEntryAccess.selected,'');
});
test('concurrent entry attempts open the existing validation flow once',async()=>{
 const f=fixture(),before=JSON.stringify(f.state),first=f.api.openSignalEntry(f.row.id);
 assert.equal(f.calls.length,1);assert.equal(await f.api.openSignalEntry(f.row.id),false);
 f.finish();await first;assert.equal(f.calls.length,1);assert.equal(JSON.stringify(f.state),before);
});
test('another open dialog prevents a second financial dialog',async()=>{
 const f=fixture();f.dom.modal=true;assert.equal(await f.api.openSignalEntry(f.row.id),false);assert.equal(f.calls.length,0);
});

function validator({qa=true,read,refresh,dialog,persist,load}={}){
 const row={id:'synthetic',is_current:true,publication_status:'sent',revision:4,total:1000,status:'negociacao',snapshot:{}};
 const state={session:{user:{id:'user-a'}},supabase:{}},auth={allowed:true,locked:false},seen={reads:0,dialogs:[],writes:0,upserts:0,toasts:0,loads:0,renders:0};
 const run=validation(state,qa,()=>auth.allowed,refresh||(()=>Promise.resolve()),'',async()=>{seen.reads++;return read?await read(row):row;},()=>false,()=>{seen.toasts++;},structuredClone,
  async(...args)=>{seen.dialogs.push(args);return dialog?await dialog(row):null;},()=>({ok:true}),async(...args)=>{seen.writes++;if(persist)return await persist(...args);throw Error('Unexpected write');},{body:{classList:{contains:()=>auth.locked}}},p=>Boolean(p&&p.is_current===true&&p.publication_status!=='draft'&&!p.snapshot?.amendmentOf&&!['cancelado','pos_venda'].includes(p.status)&&p.signal_audited!==true&&!p.snapshot?.pagamentoSinal?.validado),
  (...args)=>({args}),String,String,(snapshot,history)=>({...snapshot,commercialHistory:history}),()=>{seen.upserts++;},async()=>{seen.loads++;if(load)await load();},()=>{seen.renders++;},String,String);
 return {row,state,auth,seen,run};
}
test('session change during detail read stops before the bank dialog',async()=>{
 let release;const f=validator({read:p=>new Promise(r=>release=()=>r(p))}),pending=f.run(f.row.id);
 f.state.session={user:{id:'user-b'}};release();await assert.rejects(pending,/sessão mudou/);
 assert.equal(f.seen.dialogs.length,0);assert.equal(f.seen.writes,0);
});
test('permission change during refresh stops before reading the proposal',async()=>{
 let release;const f=validator({qa:false,refresh:()=>new Promise(r=>release=r)}),pending=f.run(f.row.id);
 f.auth.allowed=false;release();await assert.rejects(pending,/sessão mudou/);
 assert.equal(f.seen.reads,0);assert.equal(f.seen.dialogs.length,0);
});
test('cancel preserves mandatory bank confirmation and writes nothing',async()=>{
 const f=validator();await f.run(f.row.id);assert.equal(f.seen.dialogs.length,1);
 assert.equal(f.seen.dialogs[0][1].requireBankConfirmation,true);assert.equal(f.seen.writes,0);
});
test('a changed revision after the conference cannot persist',async()=>{
 let release;const f=validator({dialog:()=>new Promise(r=>release=r)}),pending=f.run(f.row.id);
 await Promise.resolve();await Promise.resolve();assert.ok(release);
 f.row.revision=5;release({valor:500,data:'2099-02-03',bancos:['Synthetic']});
 await assert.rejects(pending,/proposta mudou/);assert.equal(f.seen.writes,0);
});

test('shortcut and legacy entry share the lock while refresh is pending',async()=>{
 let release;const v=validator({qa:false,refresh:()=>new Promise(r=>release=r)}),f=fixture(v.row,v.run);
 const pending=f.api.openSignalEntry(v.row.id);
 await assert.rejects(v.run(v.row.id),/conferência de sinal em andamento/);
 release();await pending;
 assert.equal(v.seen.reads,1);assert.equal(v.seen.dialogs.length,1);assert.equal(v.seen.writes,0);
});
test('a legacy entry also prevents a simultaneous shortcut',async()=>{
 let release;const v=validator({qa:false,refresh:()=>new Promise(r=>release=r)}),f=fixture(v.row,v.run);
 const pending=v.run(v.row.id);
 assert.equal(await f.api.openSignalEntry(v.row.id),false);assert.equal(v.seen.reads,0);
 release();await pending;assert.equal(v.seen.dialogs.length,1);
});
test('changed eligibility during a shortcut read stops before the bank dialog',async()=>{
 for(const change of [p=>p.publication_status='draft',p=>p.status='cancelado',p=>p.status='pos_venda',p=>p.signal_audited=true,p=>p.snapshot={amendmentOf:'parent'}]){
  let release;const v=validator({read:p=>new Promise(r=>release=()=>r(p))});
  const pending=v.run(v.row.id,{entryOnly:true});change(v.row);release();
  await assert.rejects(pending);assert.equal(v.seen.dialogs.length,0);assert.equal(v.seen.writes,0);
 }
});
test('eligibility is checked again after the bank conference',async()=>{
 let release;const v=validator({dialog:()=>new Promise(r=>release=r)}),pending=v.run(v.row.id,{entryOnly:true});
 await Promise.resolve();await Promise.resolve();assert.ok(release);
 v.row.signal_audited=true;release({valor:500});await assert.rejects(pending,/não está mais disponível/);
 assert.equal(v.seen.writes,0);
});
test('auth lock during refresh stops before reading the proposal',async()=>{
 let release;const v=validator({qa:false,refresh:()=>new Promise(r=>release=r)}),pending=v.run(v.row.id);
 v.auth.locked=true;release();await assert.rejects(pending,/sessão mudou/);
 assert.equal(v.seen.reads,0);assert.equal(v.seen.dialogs.length,0);
});
test('auth lock during the conference prevents persistence',async()=>{
 let release;const v=validator({dialog:()=>new Promise(r=>release=r)}),pending=v.run(v.row.id);
 await Promise.resolve();await Promise.resolve();assert.ok(release);
 v.auth.locked=true;release({valor:500});await assert.rejects(pending,/sessão mudou/);assert.equal(v.seen.writes,0);
});
test('the shared lock is released after cancellation or failure',async()=>{
 const v=validator();await v.run(v.row.id);await v.run(v.row.id);assert.equal(v.seen.dialogs.length,2);
 v.auth.allowed=false;await assert.rejects(v.run(v.row.id));v.auth.allowed=true;
 await v.run(v.row.id);assert.equal(v.seen.dialogs.length,3);assert.equal(v.seen.writes,0);
});

for(const [context,change] of [
 ['user',v=>v.state.session={user:{id:'user-b'}}],
 ['client',v=>v.state.supabase={}],
 ['permission',v=>v.auth.allowed=false],
 ['auth lock',v=>v.auth.locked=true]
])test('a changed '+context+' during persistence cannot apply the prior response or retry',async()=>{
 let release;
 const v=validator({dialog:async()=>({valor:500,data:'2099-02-03',bancos:['Synthetic']}),persist:()=>new Promise(resolve=>release=resolve)});
 const pending=v.run(v.row.id);
 for(let tick=0;tick<20&&!release;tick++)await Promise.resolve();assert.ok(release,'Expected the controlled pending operation');
 change(v);release({data:{...v.row,snapshot:{privateSyntheticMarker:'previous-session'}},error:null});
 assert.equal(await pending,false);assert.equal(v.seen.writes,1);
 assert.equal(v.seen.upserts,0);assert.equal(v.seen.toasts,0);assert.equal(v.seen.loads,0);assert.equal(v.seen.renders,0);
});
test('a session change during the post-save reload prevents a stale render',async()=>{
 let release;const v=validator({dialog:async()=>({valor:500,data:'2099-02-03',bancos:['Synthetic']}),persist:async()=>({data:{id:'synthetic'},error:null}),load:()=>new Promise(resolve=>release=resolve)});
 const pending=v.run(v.row.id);
 for(let tick=0;tick<20&&!release;tick++)await Promise.resolve();assert.ok(release,'Expected the controlled pending operation');
 assert.equal(v.seen.upserts,1);v.state.session={user:{id:'user-b'}};release();
 assert.equal(await pending,false);assert.equal(v.seen.writes,1);assert.equal(v.seen.renders,0);
});
test('a context-stop from the shared flow is not reported as a completed shortcut',async()=>{
 const f=fixture({},async()=>false);assert.equal(await f.api.openSignalEntry(f.row.id),false);
});

test('direct confirmation uses one audited write, persists the stage reason and preserves bank evidence',async()=>{
 let call;
 const payment={valor:500,data:'2099-02-03',bancos:['Synthetic'],bankConferido:true,validadoPor:'user-a',validadoEm:'2099-02-03T12:00:00Z'};
 const v=validator({dialog:async()=>payment,persist:async(id,payload,source)=>{
  call={id,payload,source};return {data:{...source,...payload},error:null};
 }});
 await v.run(v.row.id,{entryOnly:true,confirmStage:true,reason:'Conferência sintética'});
 assert.equal(v.seen.writes,1);
 assert.equal(v.seen.dialogs[0][1].requireBankConfirmation,true);
 assert.equal(call.payload.status,'confirmado');assert.equal(call.source.status,'negociacao');
 assert.equal(call.payload.snapshot.pagamentoSinal.bankConferido,true);
 assert.equal(call.payload.snapshot.pagamentoSinal.validacaoPendente,false);
 assert.equal(call.payload.snapshot.commercialHistory[0].args[3].reason,'Conferência sintética');
 assert.equal(call.payload.snapshot.commercialHistory[0].args[3].toStatus,'confirmado');
});
test('direct confirmation cancellation never writes the stage',async()=>{
 const v=validator();await v.run(v.row.id,{entryOnly:true,confirmStage:true,reason:'Synthetic'});
 assert.equal(v.seen.dialogs.length,1);assert.equal(v.seen.writes,0);
});
test('direct confirmation forwards the reason through the same exclusive shortcut',async()=>{
 let options;
 const f=fixture({},async(_id,value)=>{options=value;});
 await f.api.openSignalEntry(f.row.id,{confirmStage:true,reason:'Synthetic'});
 assert.deepEqual(options,{entryOnly:true,confirmStage:true,reason:'Synthetic'});
});
