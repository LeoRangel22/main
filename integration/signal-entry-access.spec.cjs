const {test,expect}=require('@playwright/test');
const {database,owner,role}=require('./local-database.cjs');

test('signal shortcuts open the bank conference and cancel without any database changes',async({page})=>{
 const c=await database();await c.query('begin');
 try{
  const actor=await owner(c),rpcCalls=[];let authenticatedReads=0;
  await page.route('**/*',route=>new URL(route.request().url()).hostname==='127.0.0.1'?route.continue():route.abort());
  await page.goto('/index.html?qa=1');
  const snapshot=await page.evaluate(()=>{
   const snapshot=structuredClone(state.proposals.find(p=>p.id==='qa-proposal-sem-resposta').snapshot);
   snapshot.pagamentoSinal=null;snapshot.pagamentoRestante=null;snapshot.clienteResposta=null;
   delete snapshot.amendmentOf;return snapshot;
  });
  const opportunity=(await c.query("insert into oportunidades(cliente_nome,cliente_email,data_evento,status) values('Synthetic signal entry','fixture@example.test','2099-11-18','negociacao') returning *")).rows[0];
  const proposal=(await c.query(`insert into propostas(oportunidade_id,cliente_nome,cliente_email,tipo_evento,status,publication_status,is_current,data_evento,horario_evento,convidados,duracao,subtotal,taxa_servico,total,snapshot)
   values($1,'Synthetic signal entry','fixture@example.test','Coquetel','negociacao','sent',true,'2099-11-18','10:00',30,1,1000,120,1120,$2) returning *`,[opportunity.id,snapshot])).rows[0];
  const read=async()=>await role(c,'authenticated',actor,async()=>{
   authenticatedReads++;
   const proposals=(await c.query('select to_jsonb(p) as value from propostas p where id=$1',[proposal.id])).rows.map(r=>r.value);
   expect(proposals).toHaveLength(1);return proposals;
  });
  const unchanged=async()=>({
   proposal:(await c.query('select to_jsonb(p) as value from propostas p where id=$1',[proposal.id])).rows[0].value,
   opportunity:(await c.query('select to_jsonb(o) as value from oportunidades o where id=$1',[opportunity.id])).rows[0].value,
   outbox:Number((await c.query('select count(*) from event_outbox where opportunity_id=$1',[opportunity.id])).rows[0].count),
   reservations:Number((await c.query('select count(*) from event_reservations where opportunity_id=$1',[opportunity.id])).rows[0].count)
  });
  const original=await unchanged();expect(original.proposal.snapshot.pagamentoSinal).toBeNull();
  expect(original.outbox).toBe(0);expect(original.reservations).toBe(0);
  await page.exposeBinding('signalFixtureRead',read);
  await page.exposeBinding('signalFixtureRPC',(_source,name,args)=>{
   rpcCalls.push({name,args});throw Error('No RPC is permitted before bank confirmation in this test');
  });
  await page.evaluate(async({actor,opportunity})=>{
   state.session.user={id:actor.id,email:actor.email};state.proposals=[];state.opportunities=[opportunity];state.quoteRequests=[];
   state.supabase.rpc=(name,args)=>window.signalFixtureRPC(name,args);
   state.supabase.from=table=>{
    if(table!=='propostas')throw Error('Only synthetic proposal reads are permitted');
    const filters=[];let head=false;
    const query={select(_columns,options={}){head=!!options.head;return query;},eq(k,v){filters.push([k,v]);return query;},order(){return query;},range(){return query;},limit(){return query;},
     async single(){const r=await query;return {...r,data:r.data?.[0]||null};},
     then(resolve,reject){return window.signalFixtureRead().then(rows=>{const data=rows.filter(r=>filters.every(([k,v])=>r[k]===v));return {data:head?null:data,count:data.length,error:null};}).then(resolve,reject);}};
    return query;
   };
   eventOps.messages=[];eventOps.loadedFor=actor.id;eventOps.error='';eventOps.loading=null;
   state.activePipelineFilter='all';await loadProposalHistory();renderPipeline();renderOperationWorkspace();
  },{actor,opportunity:original.opportunity});
  expect(authenticatedReads).toBeGreaterThan(0);
  expect(await page.evaluate(id=>state.proposals.find(p=>p.id===id)?.revision,proposal.id)).toBe(original.proposal.revision);
  const card=page.locator('[data-pipeline-card-id="'+proposal.id+'"]');
  await card.getByRole('button',{name:'Registrar sinal recebido',exact:true}).click();
  await expect(page.locator('.signal-modal-backdrop')).toHaveCount(1);
  await expect(page.locator('[name="bankConfirmed"]')).not.toBeChecked();
  await page.locator('[data-signal-cancel]').click();
  await expect(page.locator('.signal-modal-backdrop')).toHaveCount(0);
  expect(await unchanged()).toEqual(original);
  await page.getByRole('button',{name:'Operação',exact:true}).click();
  await expect(page.locator('[data-operation-select="'+proposal.id+'"]')).toHaveCount(0);
  await page.locator('[data-operation-signal-proposal]').selectOption(proposal.id);
  await page.locator('[data-operation-signal-entry]').click();
  await expect(page.locator('.signal-modal-backdrop')).toHaveCount(1);
  await expect(page.locator('[name="bankConfirmed"]')).not.toBeChecked();
  await page.locator('[data-signal-cancel]').click();
  await expect(page.locator('.signal-modal-backdrop')).toHaveCount(0);
  expect(await unchanged()).toEqual(original);
  await page.evaluate(()=>{isSignalSession=()=>false;renderPipeline();renderOperationWorkspace();});
  await expect(page.locator('[data-signal-entry-proposal]')).toHaveCount(0);
  await expect(page.locator('[data-operation-signal-entry]')).toHaveCount(0);
  expect(await page.evaluate(id=>openSignalEntry(id),proposal.id)).toBe(false);
  expect(rpcCalls).toEqual([]);expect(await unchanged()).toEqual(original);
 }finally{
  await c.query('rollback');await c.end();
 }
});
