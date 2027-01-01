const {test,expect}=require('@playwright/test');
const {collectBrowserErrors,expectNoBrowserErrors,expectNoHorizontalOverflow}=require('./support');
const PROPOSAL='signal-entry-fixture';
async function start(page){
 await page.route('**/*',route=>new URL(route.request().url()).hostname==='127.0.0.1'?route.continue():route.abort());
 await page.goto('/index.html?qa=1');
 await page.evaluate(id=>{
  const p=structuredClone(state.proposals.find(p=>p.id==='qa-proposal-sem-resposta'));
  Object.assign(p,{id,oportunidade_id:'signal-entry-opportunity',solicitacao_id:null,revision:1,versao:2,is_current:true,publication_status:'sent',status:'negociacao',cliente_nome:'Sinal sintético',data_evento:'2099-02-03',cliente_resposta:'confirmar',signal_audited:false});
  p.snapshot={...p.snapshot,pagamentoSinal:null,pagamentoRestante:null,clienteResposta:{acao:'confirmar'}};
  delete p.snapshot.amendmentOf;
  state.proposals=[p];state.quoteRequests=[];state.opportunities=[{id:p.oportunidade_id,metadata:{}}];
  eventOps.messages=[];eventOps.loadedFor=state.session.user.id;eventOps.error='';eventOps.loading=null;
  state.activePipelineFilter='all';renderPipeline();
 },PROPOSAL);
}
test('proposal card exposes bank conference outside collapsed details; cancel changes nothing',async({page})=>{
 const errors=collectBrowserErrors(page);await start(page);
 const card=page.locator('[data-pipeline-card-id="'+PROPOSAL+'"]');
 const button=card.getByRole('button',{name:'Registrar sinal recebido',exact:true});
 await expect(button).toBeVisible();expect(await button.evaluate(b=>Boolean(b.closest('details')))).toBe(false);
 const before=await page.evaluate(()=>JSON.stringify(state.proposals));
 await button.click();await expect(page.locator('.signal-modal-backdrop')).toHaveCount(1);
 await expect(page.locator('[name="bankConfirmed"]')).not.toBeChecked();
 await page.locator('[data-signal-cancel]').click();
 await expect(page.locator('.signal-modal-backdrop')).toHaveCount(0);
 expect(await page.evaluate(()=>JSON.stringify(state.proposals))).toBe(before);
 await expectNoBrowserErrors(errors);
});
for(const width of [390,1440])test('operation registers access before an event reaches the confirmed agenda at '+width,async({page})=>{
 const errors=collectBrowserErrors(page);await page.setViewportSize({width,height:1000});await start(page);
 await page.getByRole('button',{name:'Operação',exact:true}).click();
 const entry=page.locator('#operationWorkspace .signal-payment-entry');
 await expect(entry).toBeVisible();await expect(page.locator('[data-operation-select="'+PROPOSAL+'"]')).toHaveCount(0);
 await expect(entry.getByRole('button',{name:'Registrar sinal recebido',exact:true})).toBeDisabled();
 const before=await page.evaluate(()=>JSON.stringify(state.proposals));
 await entry.locator('[data-operation-signal-proposal]').selectOption(PROPOSAL);
 await entry.getByRole('button',{name:'Registrar sinal recebido',exact:true}).click();
 await expect(page.locator('[name="bankConfirmed"]')).not.toBeChecked();
 await page.locator('[data-signal-cancel]').click();
 expect(await page.evaluate(()=>JSON.stringify(state.proposals))).toBe(before);
 await expectNoHorizontalOverflow(page);await expectNoBrowserErrors(errors);
});
test('an unauthorized role gets no shortcut and a direct call is rejected',async({page})=>{
 await start(page);await page.evaluate(()=>{isSignalSession=()=>false;renderPipeline();renderOperationWorkspace();});
 await expect(page.locator('[data-signal-entry-proposal]')).toHaveCount(0);
 expect(await page.evaluate(id=>openSignalEntry(id),PROPOSAL)).toBe(false);
 await expect(page.locator('.signal-modal-backdrop')).toHaveCount(0);
 await page.getByRole('button',{name:'Operação',exact:true}).click();
 await expect(page.locator('#operationWorkspace .signal-payment-entry')).toHaveCount(0);
});
test('an audited summary removes shortcuts without requiring a full snapshot',async({page})=>{
 await start(page);await page.evaluate(id=>{const p=state.proposals.find(p=>p.id===id);p.signal_audited=true;p.snapshot.pagamentoSinal=null;renderPipeline();},PROPOSAL);
 await expect(page.locator('[data-signal-entry-proposal]')).toHaveCount(0);
});
test('session change during detail loading cannot show the bank dialog',async({page})=>{
 await start(page);await page.evaluate(id=>{
  const original=ensureFullProposal;ensureFullProposal=async target=>target===id?await new Promise(resolve=>window.releaseSignalEntry=()=>resolve(state.proposals.find(p=>p.id===id))):original(target);
  window.pendingSignalEntry=openSignalEntry(id);
 },PROPOSAL);
 await expect.poll(()=>page.evaluate(()=>Boolean(window.releaseSignalEntry))).toBe(true);
 const outcome=await page.evaluate(async()=>{state.session={...state.session,user:{...state.session.user,id:'other-synthetic-user'}};window.releaseSignalEntry();return await window.pendingSignalEntry;});
 expect(outcome).toBe(false);await expect(page.locator('.signal-modal-backdrop')).toHaveCount(0);
});

test('the shared flow rejects a legacy entry while the shortcut is reading',async({page})=>{
 await start(page);
 await page.evaluate(id=>{
  const original=ensureFullProposal;
  ensureFullProposal=async target=>target===id?await new Promise(resolve=>window.releaseSignalEntry=()=>resolve(state.proposals.find(p=>p.id===id))):original(target);
  window.pendingSignalEntry=openSignalEntry(id);
 },PROPOSAL);
 await expect.poll(()=>page.evaluate(()=>Boolean(window.releaseSignalEntry))).toBe(true);
 const outcome=await page.evaluate(async id=>{
  try{await validateOpsSignal(id);return 'unexpected';}catch(error){return error.message;}
 },PROPOSAL);
 expect(outcome).toContain('conferência de sinal em andamento');
 await page.evaluate(()=>window.releaseSignalEntry());
 await expect(page.locator('.signal-modal-backdrop')).toHaveCount(1);
 await page.locator('[data-signal-cancel]').click();
 await page.evaluate(()=>window.pendingSignalEntry);
});
test('a replacement pipeline board still exposes the shortcut',async({page})=>{
 await start(page);
 await page.evaluate(()=>{const board=document.querySelector('#pipelineBoard');board.replaceWith(board.cloneNode(true));document.querySelectorAll('[data-signal-entry-container]').forEach(n=>n.remove());});
 await expect(page.locator('[data-signal-entry-proposal="'+PROPOSAL+'"]')).toBeVisible();
});

test('unapproved negotiation can move straight to Sinal only through the audited bank conference',async({page})=>{
 const errors=collectBrowserErrors(page);await start(page);
 await page.evaluate(id=>{
  const p=state.proposals.find(p=>p.id===id);
  p.cliente_resposta=null;p.cliente_resposta_em=null;delete p.snapshot.clienteResposta;
  renderPipeline();
 },PROPOSAL);
 const card=page.locator('[data-pipeline-card-id="'+PROPOSAL+'"]');
 const select=card.locator('select[data-pipeline-status-id]');
 await card.getByText('Mudar etapa',{exact:true}).click();
 await expect(select.locator('option[value="confirmado"]')).toHaveCount(1);
 const before=await page.evaluate(()=>JSON.stringify(state.proposals));
 page.once('dialog',dialog=>dialog.accept('Conferência sintética'));
 await select.selectOption('confirmado');
 await expect(page.locator('.signal-modal-backdrop')).toHaveCount(1);
 await expect(page.locator('[name="bankConfirmed"]')).not.toBeChecked();
 await page.locator('[data-signal-cancel]').click();
 await expect(page.locator('.signal-modal-backdrop')).toHaveCount(0);
 expect(await page.evaluate(()=>JSON.stringify(state.proposals))).toBe(before);
 await expectNoBrowserErrors(errors);
});
