const {test,expect}=require('@playwright/test');
const {expectNoHorizontalOverflow}=require('./support');
async function setup(page){
 await page.route('https://**',route=>route.abort());await page.goto('/index.html?qa=1');
 await page.evaluate(()=>{
  const template=structuredClone(state.proposals.find(p=>p.id==='qa-proposal-sem-resposta'));
  const make=(id,changes={})=>({...structuredClone(template),id,oportunidade_id:id,solicitacao_id:null,cliente_nome:`Fixture ${id}`,data_evento:'2099-11-04',status:'negociacao',is_current:true,publication_status:'sent',versao:1,sent_at:null,cliente_resposta:null,cliente_resposta_em:null,cliente_solicitacao:null,snapshot:{...structuredClone(template.snapshot),clienteResposta:null,pagamentoSinal:null,pagamentoRestante:null},...changes});
  state.proposals=[make('approved',{cliente_resposta:'confirmar',cliente_resposta_em:'2026-02-03T12:00Z'}),make('change',{cliente_resposta:'alteracao'}),make('waiting',{status:'proposta_enviada',sent_at:'2026-01-01T12:00:00Z'}),make('unsent',{status:'proposta_enviada'}),make('ready',{status:'proposta_pronta',publication_status:'ready'}),make('proof',{status:'confirmado',snapshot:{...structuredClone(template.snapshot),pagamentoSinal:{valor:500,validacaoPendente:true},pagamentoRestante:null}})];
  state.quoteRequests=[];state.opportunities=state.proposals.map(p=>({id:p.oportunidade_id,metadata:{}}));eventOps.messages=[];eventOps.loadedFor=state.session.user.id;eventOps.error='';eventOps.loading=null;state.activePipelineFilter='all';renderPipeline();
 });
}
test('sales overview separates approval, revision, recorded send and unverified send',async({page})=>{
 await setup(page);const root=page.locator('#salesFunnelOverview');await expect(root).toBeVisible();
  expect(await root.evaluate(el=>Boolean(el.compareDocumentPosition(document.querySelector('#commercialCalendar')) & Node.DOCUMENT_POSITION_FOLLOWING))).toBe(true);
 for(const id of ['approved','negotiating','waiting','pronta_para_envio','sinal_em_conferencia'])await expect(root.locator(`[data-sales-funnel="${id}"] strong`)).toHaveText('1');
 await expect(root.locator('[data-sales-funnel="preparation"] strong')).toHaveText('3');
 await expect(root.locator('[data-sales-funnel="won"] strong')).toHaveText('0');
 const before=await page.evaluate(()=>JSON.stringify(state.proposals));
 await root.locator('[data-sales-funnel="approved"]').click();await expect(root.locator('[data-sales-funnel="approved"]')).toBeFocused();
 await expect(page.locator('#pipelineBoard .pipeline-card')).toHaveCount(1);await expect(page.locator('#pipelineBoard .pipeline-card')).toContainText('Fixture approved');
  await expect(page.locator('#pipelineBoard [data-sales-state="approved"]')).toContainText('Aprovada · aguarda sinal');
  await page.locator('#pipelineBoard .pipeline-card-details > summary').click();
  await expect(page.locator('#pipelineBoard .pipeline-sales-evidence')).toBeVisible();
  await expect(page.locator('#pipelineBoard .pipeline-sales-evidence')).toContainText('Aprovação ainda não é sinal recebido');
 await root.locator('[data-sales-funnel="alteracao_pedida"]').click();await expect(page.locator('#pipelineBoard .pipeline-card')).toHaveCount(1);await expect(page.locator('#pipelineBoard .pipeline-card')).toContainText('Fixture change');
 expect(await page.evaluate(()=>JSON.stringify(state.proposals))).toBe(before);
});
test('signal filter excludes unapproved proposals and pending proof validation',async({page})=>{
 await setup(page);await page.locator('[data-pipeline-filter="awaitingSignal"]').click();
 await expect(page.locator('#pipelineBoard .pipeline-card')).toHaveCount(1);await expect(page.locator('#pipelineBoard .pipeline-card')).toContainText('Fixture approved');
});
test('fresh cross-channel response moves waiting to reply, stale or foreign session messages are ignored',async({page})=>{
 await setup(page);await page.evaluate(()=>{eventOps.messages=[{id:'reply',opportunity_id:'waiting',direction:'inbound',source:'provider',channel:'whatsapp',body:'Dúvida sintética',occurred_at:new Date().toISOString()}];renderPipeline();});
 await expect(page.locator('[data-sales-funnel="resposta_pendente"] strong')).toHaveText('1');await expect(page.locator('[data-sales-funnel="waiting"] strong')).toHaveText('0');
 await page.evaluate(()=>{eventOps.loadedFor='another-session';renderPipeline();});await expect(page.locator('[data-sales-funnel="resposta_pendente"] strong')).toHaveText('0');
 await page.evaluate(()=>{eventOps.loadedFor=state.session.user.id;eventOps.error='Fixture error';renderPipeline();});await expect(page.locator('[data-sales-funnel="resposta_pendente"] strong')).toHaveText('0');
});
test('overview is usable on mobile and clears customer data after logout',async({page})=>{
 await page.setViewportSize({width:390,height:900});await setup(page);await expectNoHorizontalOverflow(page);
 await page.locator('#salesFunnelOverview > details > summary').click(); await page.locator('[data-sales-funnel="sinal_em_conferencia"]').click();await expect(page.locator('#pipelineBoard .pipeline-card')).toHaveCount(1);await expect(page.locator('#pipelineBoard .pipeline-card')).toContainText('Sinal em conferência');
 await page.evaluate(()=>{state.session=null;renderPipeline();});await expect(page.locator('#salesFunnelOverview')).toBeHidden();await expect(page.locator('#salesFunnelOverview')).toHaveText('');
});

for(const width of [390,1440])test('moving a sent proposal to negotiation follows the card, updates counts and preserves the original send at '+width,async({page})=>{
 await page.setViewportSize({width,height:900});await setup(page);
 const id='[data-pipeline-card-id="waiting"]', metric=page.locator('#metricStageNegociacao');
 const original=Number(await metric.textContent());
 const before=await page.evaluate(()=>{const p=state.proposals.find(r=>r.id==='waiting');return {sent:p.sent_at,price:p.total};});
 await page.locator('#pipelineFilterSelect').selectOption('proposta_enviada');
 await page.locator('#pipelineStageSelect').selectOption('sales_waiting');
 const control=page.locator(id+' .pipeline-card-stage-switch .pipeline-status-control');
 await control.locator('summary').click();
 page.once('dialog',d=>d.accept('Cliente pediu revisão'));
 await control.locator('select').selectOption('negociacao');
 const form=page.locator('.action-plan-form');
 await expect(form).toBeVisible();
 await form.locator('[type=submit]').click();
 await expect(metric).toHaveText(String(original));
 await form.locator('[name=owner]').selectOption({index:1});
 for(const [key,value] of Object.entries({seller:'Vendedor QA',decisor:'Cliente QA',role:'Diretoria',channel:'Telefone',objection:'Preço',action:'Rever preço',due:'2099-11-01T10:00',decision:'2099-11-03'}))
   await form.locator('[name='+key+']').fill(value);
 await form.locator('[type=submit]').click();
 await expect(form).toHaveCount(0);
 expect(await page.evaluate(()=>state.opportunities.find(o=>o.id==='waiting').metadata.negotiation.channel)).toBe('Telefone');
 const card=page.locator('[data-view-stage="sales_negotiating"] '+id);
 await expect(card).toBeVisible();
 await expect(card.locator('[data-sales-state="negotiating"]')).toHaveText('Em negociação');
 await expect(page.locator('#pipelineStageSelect')).toHaveValue('sales_negotiating');
 await expect(page.locator('#metricStageSemResposta')).toHaveText('0');
 await expect(metric).toHaveText(String(original+1));
 await expect(page.locator('[data-sales-funnel="negotiating"] strong')).toHaveText(String(original+1));
 await page.evaluate(()=>{state.proposals=structuredClone(state.proposals);jumpToPipelineStage('negociacao');});
 await expect(card).toBeVisible();await expect(page.locator('#pipelineBoard '+id)).toHaveCount(1);
 await expect(page.locator('[data-view-stage="sales_waiting"] '+id)).toHaveCount(0);
 const after=await page.evaluate(()=>{const p=state.proposals.find(r=>r.id==='waiting');return {sent:p.sent_at,price:p.total,status:p.status,reply:p.cliente_resposta,deposit:p.snapshot.pagamentoSinal};});
 expect(after).toEqual({...before,status:'negociacao',reply:null,deposit:null});
 await expectNoHorizontalOverflow(page);
});
test('cancel and concurrent revision leave the opportunity and proposal untouched',async({page})=>{
 await setup(page);
 const start=()=>page.evaluate(()=>updateProposalStatus('waiting','negociacao',null,{reason:'QA'}));
 const read=()=>page.evaluate(()=>[state.proposals.find(p=>p.id==='waiting').status,state.opportunities.find(o=>o.id==='waiting')]);
 const before=await read();
 await start();
 const form=page.locator('.action-plan-form');
 await form.locator('[data-close-plan]').click();
 expect(await read()).toEqual(before);
 await start();
 await form.locator('[name=owner]').selectOption({index:1});
 for(const [key,value] of Object.entries({seller:'QA',decisor:'Pessoa',role:'Compras',channel:'Email',objection:'Nenhuma',action:'Ligar',due:'2099-11-01T10:00',decision:'2099-11-03'}))
   await form.locator('[name='+key+']').fill(value);
 await page.evaluate(()=>state.proposals.find(p=>p.id==='waiting').revision=99);
 await form.locator('[type=submit]').click();
 await expect(form.locator('[role=alert]')).toContainText('proposta mudou');
 expect(await read()).toEqual(before);
});
