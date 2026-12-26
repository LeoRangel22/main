const {test}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const vm=require('node:vm');
const root=__dirname+'/..';
const app=fs.readFileSync(root+'/app.js','utf8');
const readiness=fs.readFileSync(root+'/event-readiness.js','utf8');
const runtime=()=>({observed_at:new Date().toISOString(),mailbox:{state:'observed',enabled:true,last_success_at:new Date().toISOString(),metadata_review:{since:new Date(Date.now()-86400000).toISOString(),total:0,recent:0}},bridge:{state:'disabled',enabled:false,last_success_at:null,quarantined_total:0,quarantined_recent:0}});
const delivery=()=>[{provider:'zepto',enabled:true,account_configured:true,delivery_sync_ready:true}];
const settle=()=>new Promise(resolve=>setImmediate(resolve));
function fixture(options={}){
 const calls=[],logs=[],button={disabled:false};
 const client={from:table=>({select:()=>{calls.push(['select',table]);return options.database?options.database():Promise.resolve({error:null});}}),
  functions:{invoke:async(name,args)=>{calls.push(['invoke',name,args]);return options.invoke?options.invoke(name,args):{data:{ok:true}};}},
  rpc:async(name)=>{calls.push(['rpc',name]);if(options.rpc)return options.rpc(name);return {data:name==='get_event_channel_health'?options.health??delivery():{state:'not_checked',runtime:options.runtime??runtime()}};}};
 const state={supabase:client,session:{user:{id:'first'}},systemHealthChecks:[]};
 const nodes={systemHealthGrid:{innerHTML:''},systemHealthSummary:{textContent:'',className:''}};
 const c=vm.createContext({state,nodes,window:{},document:{querySelector:()=>button},Date,Promise,Error,Number,Set,queueMicrotask,AbortSignal,
  setTimeout:options.fastTimeout?(fn,ms)=>ms===15000?(queueMicrotask(fn),0):setTimeout(fn,ms):setTimeout,clearTimeout,
  fetch:async(path,args)=>{calls.push(['fetch',path,args]);return {ok:true};},
  escapeHtml:v=>String(v).replace(/[&<>"']/g,ch=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[ch])),
  formatSavedAt:v=>v,getFunctionErrorMessage:async()=>'',createIntegrationLog:l=>logs.push(l)});
 vm.runInContext(readiness,c);
 vm.runInContext(app.slice(app.indexOf('function getHealthTone('),app.indexOf('function getAuthRedirectUrl(')),c);
 return {c,state,nodes,calls,logs,button,client};
}

test('quick health separates configured sender, disabled delivery query and stale inbox',async()=>{
 const r=runtime();r.mailbox.last_success_at=new Date(Date.now()-4*86400000).toISOString();
 const f=fixture({runtime:r,health:[{...delivery()[0],enabled:false,delivery_sync_ready:false}]});
 await f.c.runSystemHealthCheck();
 const checks=f.state.systemHealthChecks;
 assert.equal(checks.find(c=>c.label==='E-mail de proposta').status,'ok');
 assert.equal(checks.find(c=>c.label==='Entrega de propostas por e-mail').status,'warning');
 assert.match(checks.find(c=>c.label==='Entrega de propostas por e-mail').title,/não habilitada/);
 assert.equal(checks.find(c=>c.label==='Respostas por e-mail').status,'error');
 assert.match(checks.find(c=>c.label==='Respostas por e-mail').title,/antiga/);
 assert.doesNotMatch(f.nodes.systemHealthSummary.textContent,/Tudo pronto/);
 assert.equal(f.button.disabled,false);
 assert.equal(f.calls.filter(c=>c[0]==='rpc').length,2);
 assert.ok(f.calls.filter(c=>c[0]==='invoke').every(c=>c[2].body.dryRun===true));
 assert.deepEqual(f.calls.filter(c=>c[0]==='rpc').map(c=>c[1]).sort(),['event_channel_diagnostics_status','get_event_channel_health']);
});

test('read-only query failure does not erase independent valid inbox evidence',async()=>{
 const f=fixture({rpc:async name=>name==='get_event_channel_health'?{error:{message:'unavailable'}}:{data:{state:'not_checked',runtime:runtime()}}});
 await f.c.runSystemHealthCheck();
 assert.equal(f.state.systemHealthChecks.find(c=>c.label==='Entrega de propostas por e-mail').status,'warning');
 assert.equal(f.state.systemHealthChecks.find(c=>c.label==='Respostas por e-mail').status,'ok');
 assert.equal(f.logs.length,1);
});

test('duplicate quick-check click does not start another provider dry run',async()=>{
 let resolve;
 const f=fixture({database:()=>new Promise(r=>resolve=r)});
 const first=f.c.runSystemHealthCheck();
 await f.c.runSystemHealthCheck();
 assert.equal(f.calls.filter(c=>c[0]==='select').length,1);
 assert.equal(f.button.disabled,true);
 resolve({error:null});await first;
 assert.equal(f.calls.filter(c=>c[0]==='invoke').length,3);
 assert.equal(f.button.disabled,false);
});

test('logout during a quick check cannot publish a success or continue with another identity',async()=>{
 let resolve;
 const f=fixture({database:()=>new Promise(r=>resolve=r)});
 const first=f.c.runSystemHealthCheck();f.state.session=null;resolve({error:null});await first;
 assert.equal(f.state.systemHealthChecks.length,0);
 assert.equal(f.logs.length,0);
 assert.equal(f.calls.some(c=>c[0]==='fetch'||c[0]==='invoke'||c[0]==='rpc'),false);
 assert.equal(f.button.disabled,false);
});

test('old result cannot release or overwrite a newer check after identity changes',async()=>{
 const waits=[];const f=fixture({database:()=>new Promise(r=>waits.push(r))});
 const first=f.c.runSystemHealthCheck();f.state.session.user.id='second';
 const second=f.c.runSystemHealthCheck();
 waits[0]({error:null});await first;
 assert.equal(f.button.disabled,true);assert.equal(f.logs.length,0);
 waits[1]({error:null});await second;
 assert.equal(f.button.disabled,false);assert.equal(f.logs.length,1);
});

test('hung database and channel reads time out and release the health check',async()=>{
 const f=fixture({database:()=>new Promise(()=>{}),rpc:()=>new Promise(()=>{}),fastTimeout:true});
 await f.c.runSystemHealthCheck();
 assert.equal(f.button.disabled,false);assert.equal(f.state.systemHealthRun,null);
 assert.equal(f.state.systemHealthChecks.find(c=>c.label==='Supabase').status,'error');
 assert.equal(f.state.systemHealthChecks.find(c=>c.label==='Respostas por e-mail').status,'warning');
});

test('health cannot turn malformed, future or stale runtime evidence into a healthy reply channel',()=>{
 const f=fixture();
 for(const alter of [r=>r.observed_at='bad',r=>r.observed_at=new Date(Date.now()+86400000).toISOString(),r=>r.observed_at=new Date(Date.now()-16*60000).toISOString(),r=>r.mailbox.enabled='true',r=>r.mailbox.last_success_at=null]){
  const r=runtime();alter(r);
  assert.equal(f.c.systemHealthChannelChecks(delivery(),{runtime:r}).find(c=>c.label==='Respostas por e-mail').status,'warning');
 }
 for(const health of [null,{},[],[delivery()[0],delivery()[0]],[{...delivery()[0],enabled:'true'}]])
  assert.equal(f.c.systemHealthChannelChecks(health,{runtime:runtime()})[0].status,'warning');
});

test('unconfigured and disabled reception remain separate from the protected send test',()=>{
 const f=fixture();const r=runtime();r.mailbox={state:'disabled',enabled:false,last_success_at:null};
 const rows=f.c.systemHealthChannelChecks([{...delivery()[0],account_configured:false}],{runtime:r});
 assert.match(rows[0].title,/Agente/);assert.equal(rows[1].title,'Desativada');assert.equal(rows[2].title,'Desativada');
 assert.ok(rows.every(row=>row.status!=='ok'));
});

test('all successful dry checks still do not claim end-to-end delivery or homologation',async()=>{
 const r=runtime();r.bridge={...r.bridge,state:'observed',enabled:true,last_success_at:new Date().toISOString()};
 const f=fixture({runtime:r});await f.c.runSystemHealthCheck();
 assert.equal(f.nodes.systemHealthSummary.textContent,'Verificações sem envio concluídas.');
 assert.match(f.state.systemHealthChecks.find(c=>c.label==='Entrega de propostas por e-mail').detail,/recibo correspondente/);
 assert.match(f.state.systemHealthChecks.find(c=>c.label==='WhatsApp').title,/Bot/);
 assert.doesNotMatch(f.nodes.systemHealthGrid.innerHTML,/Tudo pronto para operar|Z-API configurada/);
});

test('anonymous health performs no provider or channel RPC calls',async()=>{
 const f=fixture();f.state.session=null;await f.c.runSystemHealthCheck();
 assert.equal(f.calls.some(c=>['invoke','rpc','select'].includes(c[0])),false);
 assert.ok(f.state.systemHealthChecks.some(c=>c.title==='Login necessário'));
});

test('metadata totals are distinct from successful transport and never imply messages from clients',()=>{
 const r=runtime(),f=fixture();
 r.mailbox.metadata_review={since:new Date(Date.now()-20*86400000).toISOString(),total:10,recent:3};
 const rows=f.c.systemHealthChannelChecks(delivery(),{runtime:r});
 assert.equal(rows.find(c=>c.label==='Respostas por e-mail').status,'ok');
 const review=rows.find(c=>c.label==='Evidências sem vínculo por e-mail');
 assert.equal(review.status,'warning');assert.match(review.detail,/3 registro.*10 desde/);assert.match(review.detail,/não respostas de clientes confirmadas/);
 assert.match(f.c.renderIntegrationRuntime(r),/data-mailbox-review-summary.*3 registro/);
 for(const bad of [null,{...r.mailbox.metadata_review,recent:11},{...r.mailbox.metadata_review,total:'10'},{...r.mailbox.metadata_review,since:'2099-01-01'}]){
  let x={...r,mailbox:{...r.mailbox,metadata_review:bad}};
  assert.equal(f.c.mailboxMetadataReview(x),null);assert.match(f.c.renderIntegrationRuntime(x),/não significa zero/);
 }
 assert.match(f.c.renderIntegrationRuntime(r,true),/não significa zero/);
 r.mailbox.metadata_review={...r.mailbox.metadata_review,total:0,recent:0};
 assert.match(f.c.renderIntegrationRuntime(r),/0 registro.*0 desde/);
});
