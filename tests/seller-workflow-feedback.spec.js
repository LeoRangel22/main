const {test,expect}=require('@playwright/test');

async function fixture(page) {
 await page.route('https://**',route=>route.abort());
 await page.goto('/index.html?qa=1');
 await page.evaluate(()=>{
  const p=state.proposals.find(x=>x.id==='qa-proposal-sem-resposta');
  Object.assign(p,{revision:1,is_current:true,publication_status:'sent',status:'proposta_enviada'});
  openSavedProposal(p.id);
 });
}

test('custom-only proposal keeps separate title and description after save and reopening',async({page})=>{
 await fixture(page);
 const r=await page.evaluate(async()=>{
  state.selectedIds.clear();
  fields.quickItemName.value='Serviço exclusivo';
  fields.quickItemDescription.value='Montagem, equipe e equipamento <especial>\nInclui operação durante o evento.';
  fields.quickItemValue.value='1500';fields.quickItemCategory.value='Sob medida';
  createQuickBudgetItem();
  const review=getProposalReviewItems().find(x=>x.id==='items');
  const selected=getSelectedItems();
  const saved=await saveCurrentProposal('negociacao');
  if(saved)openSavedProposal(saved.id);
  return {review,selected:selected.map(x=>({name:x.nome,description:x.descricao,quoteOnly:x.quoteOnly})),saved:Boolean(saved),
    error:state.lastProposalSaveError,reopened:getSelectedItems().map(x=>x.descricao),preview:nodes.proposalContent.innerHTML};
 });
 expect(r.review.status).toBe('ok');
 expect(r.selected).toHaveLength(1);expect(r.selected[0].quoteOnly).toBe(true);
 expect(r.selected[0].name).toBe('Serviço exclusivo');
 expect(r.selected[0].description).toContain('Montagem, equipe e equipamento <especial>');
 expect(r.saved,r.error).toBe(true);expect(r.reopened).toEqual([r.selected[0].description]);
 expect(r.preview).toContain('equipamento &lt;especial&gt;');
 expect(r.preview).not.toContain('equipamento <especial>');
});

test('privatization discount has seller autonomy while general discount retains its limit',async({page})=>{
 await fixture(page);
 const r=await page.evaluate(()=>{
  fields.manualAdjustment.value='0';fields.privatizationAdjustment.value='-5000';
  const privatization=getCommercialApprovalRequirement();
  fields.manualAdjustment.value='-2000';const commercial=getCommercialApprovalRequirement();
  return {privatization,commercial};
 });
 expect(r.privatization.required).toBe(false);expect(r.commercial.required).toBe(true);
});

test('Events records actual bank-attested signal and moves directly from Sem resposta',async({page})=>{
 await fixture(page);
 await page.evaluate(()=>{
  const p=getActiveProposal();p.snapshot.pagamentoSinal=null;p.snapshot.pagamentoRestante=null;
  state.session.user.email='eventos@embaixadacarioca.com.br';
  window.directStageAttempt=updateProposalStatus(p.id,'confirmado');
 });
 const modal=page.locator('.signal-modal');
 await expect(modal).toBeVisible();
 await modal.locator('[name="amount"]').click();await modal.locator('[name="date"]').click();
 await modal.locator('[name="bank"]').first().check();
 await modal.locator('button[type="submit"]').click();
 await expect(modal.locator('.signal-error')).toContainText('extrato');
 await modal.locator('[name="bankConfirmed"]').check();
 await modal.locator('button[type="submit"]').click();
 await expect(modal).not.toBeVisible();
 const r=await page.evaluate(async()=>{
  await window.directStageAttempt;const p=getActiveProposal();
  return {status:p.status,signal:p.snapshot.pagamentoSinal,stage:canMoveProposalStatus('proposta_enviada','confirmado')};
 });
 expect(r.stage.ok).toBe(true);expect(r.status).toBe('confirmado');expect(r.signal.valor).toBeGreaterThan(0);
 expect(r.signal.bankConferido).toBe(true);expect(r.signal.registradoPor).toBe('eventos@embaixadacarioca.com.br');
});

for(const width of [1440,390])test('Sem resposta has page scrolling and an accessible direct stage control at '+width,async({page})=>{
 await page.setViewportSize({width,height:900});await fixture(page);
 await page.evaluate(()=>{setWorkspaceMode('sales');renderPipeline();});
 await page.locator('#pipelineStageSelect').selectOption('sales_waiting');
 const column=page.locator('.pipeline-stage-proposta_enviada .pipeline-column-list').first();
 const styles=await column.evaluate(el=>({max:getComputedStyle(el).maxHeight,overflow:getComputedStyle(el).overflowY}));
 expect(styles.max).toBe('none');expect(styles.overflow).toBe('visible');
 const card=column.locator('.pipeline-card').first();
 await expect(card.locator('.pipeline-card-details')).not.toHaveAttribute('open','');
 const control=card.locator('.pipeline-card-stage-switch > .pipeline-status-control');
 await control.locator('summary').click();
 await expect(control.locator('select option[value="confirmado"]')).toHaveCount(1);
 await expect(control.locator('select')).toBeVisible();
});

test('custom item requires description and saved blank custom item blocks send review',async({page})=>{
 await fixture(page);
 const r=await page.evaluate(()=>{
  state.selectedIds.clear();const before=state.prices.length;
  fields.quickItemName.value='Serviço personalizado';fields.quickItemValue.value='500';fields.quickItemDescription.value='   ';
  createQuickBudgetItem();
  const blocked={count:state.prices.length-before,selected:state.selectedIds.size,focus:document.activeElement.id};
  fields.quickItemDescription.value='Equipe e montagem';createQuickBudgetItem();
  const item=state.prices.find(x=>state.selectedIds.has(x.id));item.descricao='';item.commercialSummary='';
  return {...blocked,review:getProposalReviewItems().find(x=>x.id==='items')};
 });
 expect(r.count).toBe(0);expect(r.selected).toBe(0);expect(r.focus).toBe('quickItemDescription');expect(r.review.status).toBe('error');expect(r.review.detail).toContain('descrição');
});


test('expired validity exposes renewal and saves a separate draft without any send',async({page})=>{
 await fixture(page);
 const before=await page.evaluate(()=>{
  const p=getActiveProposal(),now=Date.now();
  Object.assign(p,{sent_at:new Date(now-30*864e5).toISOString(),created_at:new Date(now-31*864e5).toISOString(),public_token_expires_at:new Date(now+60*864e5).toISOString(),cliente_resposta:null,journey_booked_locked:false});
  p.snapshot.event.validity='14 dias';p.snapshot.pagamentoSinal=null;p.snapshot.pagamentoRestante=null;
  openSavedProposal(p.id);return {id:p.id,validity:p.snapshot.event.validity};
 });
 await expect(page.locator('#loadedEditorBar [data-editor-action="renew"]')).toBeVisible();
 page.once('dialog',d=>d.accept());
 await page.locator('#loadedEditorBar [data-editor-action="renew"]').click();
 await expect.poll(()=>page.evaluate(()=>getActiveProposal()?.publication_status)).toBe('draft');
 const result=await page.evaluate(id=>({previous:state.proposals.find(p=>p.id===id),current:getActiveProposal(),outbox:eventOps.outbox.filter(x=>x.proposal_id===getActiveProposal()?.id).length}),before.id);
 expect(result.current.id).not.toBe(before.id);
 expect(result.previous.snapshot.event.validity).toBe(before.validity);
 expect(result.current.snapshot.event.validity).toBe(before.validity);
 expect(result.current.sent_at||null).toBeNull();expect(result.outbox).toBe(0);
});

test('manual follow-up is stored in the opportunity conversation and separates a scheduled return',async({page})=>{
 await fixture(page);
 await page.evaluate(()=>{
  const p=getActiveProposal(),o=state.opportunities.find(x=>x.id===p.oportunidade_id),now=Date.now();
  p.sent_at=new Date(now-2*3600000).toISOString();p.created_at=new Date(now-3*3600000).toISOString();
  p.public_token_expires_at=new Date(now+90*864e5).toISOString();p.channel_recorded=true;p.cliente_resposta=null;
  p.data_evento='2099-01-01';p.snapshot.event.date=p.data_evento;p.snapshot.event.validity='14 dias';
  if(o){o.data_evento=p.data_evento;o.ultimo_contato_em=null;o.ultima_resposta_cliente_em=null;o.proxima_acao_em=null;o.metadata={};}
  const item=getPipelineItems().find(i=>i.id===p.id);
  showOpsRecord(item,{outbound:true});
 });
 const dialog=page.locator('.event-ops-dialog');
 await expect(dialog.locator('[name="direction"]')).toHaveValue('outbound');
 await dialog.locator('[name="channel"]').selectOption('email');
 await dialog.locator('[name="body"]').fill('Contato sintético realizado');
 await dialog.locator('[name="sent"]').check();
 await dialog.getByRole('button',{name:'Salvar registro'}).click();
 await expect(dialog).toHaveCount(0);
 const result=await page.evaluate(()=>{
  const p=getActiveProposal(),item=getPipelineItems().find(i=>i.id===p.id),o=getOpportunityForItem(item);
  return {messages:eventOps.messages.filter(m=>m.body==='Contato sintético realizado'&&m.opportunity_id===item.opportunityId&&m.delivery_status==='manual_sent').length,
   contact:o.ultimo_contato_em,plan:o.proxima_acao,waiting:waitingForPlannedReturn(item),sent:p.sent_at};
 });
 expect(result.messages).toBe(1);expect(result.contact).toBeTruthy();expect(result.plan).toBe('Aguardar retorno do cliente');expect(result.waiting).toBe(true);
});

test('prepared revision after a prior sent proposal makes reconciliation visible without opening send',async({page})=>{
 await fixture(page);
 const result=await page.evaluate(()=>{
   const current=getActiveProposal();
   const sentAt=new Date(Date.now()-30*864e5).toISOString();
   const old={...structuredClone(current),id:'qa-previous-sent-for-reconciliation',versao:1,revision:2,is_current:false,publication_status:'sent',status:'proposta_enviada',sent_at:sentAt};
   Object.assign(current,{versao:2,revision:1,is_current:true,publication_status:'ready',status:'proposta_pronta',sent_at:null,cliente_resposta:null,journey_booked_locked:false});
   current.snapshot.pagamentoSinal=null;current.snapshot.pagamentoRestante=null;delete current.snapshot.amendmentOf;delete current.snapshot.clienteResposta;
   state.proposals=[current,old,...state.proposals.filter(p=>p.id!==current.id&&p.oportunidade_id!==current.oportunidade_id)];
   const item=getPipelineItems().find(i=>i.id===current.id);
   const container=document.createElement('div');container.innerHTML=renderPipelineCard(item);
   const card=container.querySelector('.pipeline-card');
   const open=card.querySelector('.pipeline-open-button');const record=card.querySelector('[data-register-commercial-send]');
   const execution=document.createElement('div');
   eventOps.executionFilter='reconcile';
   execution.innerHTML=renderOpsExecution([{...item,date:'2099-01-01'}]);
   const reconcile=execution.querySelector('[data-ops-reconcile]');

   return {label:card.textContent,open:open.textContent,autoOpen:open.hasAttribute('data-open-send'),record:record?.textContent,recordId:record?.dataset.registerCommercialSend,
    id:current.id,stage:getSalesFunnelStateForItem(item).id,previous:item.previousSentVersion,publication:current.publication_status,sent:current.sent_at,outbox:eventOps.outbox.filter(x=>x.proposal_id===current.id).length,queueText:execution.textContent,queueId:reconcile?.dataset.opsReconcile};
 });
 expect(result.label).toContain('V1 consta como enviada. V2 ainda sem envio registrado.');
 expect(result.open).toBe('Conferir V2');expect(result.autoOpen).toBe(false);
 expect(result.record).toBe('Registrar envio V2');expect(result.recordId).toBe(result.id);
 expect(result.queueText).toContain('V1 consta enviada; V2 sem envio registrado.');expect(result.queueId).toBe(result.id);
 expect(result.previous).toBe(1);expect(result.stage).toBe('preparation');expect(result.publication).toBe('ready');expect(result.sent).toBeNull();expect(result.outbox).toBe(0);
});
