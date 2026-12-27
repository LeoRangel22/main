const {test,expect}=require('@playwright/test');
const DRAFT='00000000-0000-4000-8000-000000000702', AGREEMENT='00000000-0000-4000-8000-000000000701';
async function recordCalls(page){
 await page.evaluate(()=>{
  const rpc=state.supabase.rpc.bind(state.supabase);window.saveCalls=[];window.toasts=[];
  state.supabase.rpc=async(name,args)=>{if(name==='save_event_proposal')window.saveCalls.push(structuredClone(args));return rpc(name,args);};
  const original=showToast;showToast=message=>{window.toasts.push(message);return original(message);};
 });
}
async function openAmendment(page){
 await page.goto('/index.html?qa=1');
 await page.evaluate(({draftId,agreementId})=>{
  const agreement=state.proposals.find(p=>p.id==='qa-proposal-sem-resposta');agreement.id=agreementId;
  Object.assign(agreement,{versao:1,revision:3,status:'confirmado',publication_status:'sent',is_current:true});
  const draft=structuredClone(agreement);
  Object.assign(draft,{id:draftId,versao:2,revision:7,status:'negociacao',publication_status:'draft',is_current:false,sent_at:null});
  // The draft was started before an internal update (payment validation) of the same agreement.
  Object.assign(draft.snapshot,{pagamentoSinal:null,pagamentoRestante:null,amendmentOf:{id:agreementId,revision:1,version:1,total:agreement.total}});
  state.proposals.push(draft);window.agreementBefore=JSON.stringify(agreement);openSavedProposal(draftId);
 },{draftId:DRAFT,agreementId:AGREEMENT});
 await recordCalls(page);
}
test('saving a ready amendment keeps V2 as a draft and points to its review',async({page})=>{
 await openAmendment(page);await page.locator('#saveProposalBtn').click();
 await expect.poll(()=>page.evaluate(()=>window.saveCalls.length)).toBe(1);
 await expect.poll(()=>page.evaluate(()=>state.proposalSaveInProgress)).toBe(false);
 const r=await page.evaluate(id=>({call:window.saveCalls[0],toast:window.toasts.at(-1),error:state.lastProposalSaveError,
  unchanged:JSON.stringify(state.proposals.find(p=>p.id===id))===window.agreementBefore}),AGREEMENT);
 expect(r.call.p_proposal_id).toBe(DRAFT);expect(r.call.p_changes.publication_status).toBe('draft');
 expect(r.call.p_changes.is_current).toBe(false);expect(r.call.p_changes.status).toBe('negociacao');
 expect(r.call.p_changes.snapshot.amendmentOf).toMatchObject({id:AGREEMENT,revision:3});
 expect(r.error).toBe('');expect(r.unchanged).toBe(true);expect(r.toast).toMatch(/V2 salva como rascunho de aditivo/);
 await expect(page.locator('#loadedEditorBar a[href="./aditivos.html"]')).toBeVisible();
});
test('an amendment still cannot be shared through the ordinary send flow',async({page})=>{
 await openAmendment(page);
 const r=await page.evaluate(async()=>({saved:await saveCurrentProposal(null,null,{forSharing:true}),calls:window.saveCalls.length,error:state.lastProposalSaveError}));
 expect(r.saved).toBeNull();expect(r.calls).toBe(0);expect(r.error).toMatch(/Aditivos/);
});
test('saving an unchanged ready V2 says it is already saved',async({page})=>{
 await page.goto('/index.html?qa=1');
 await page.evaluate(id=>{const p=state.proposals.find(p=>p.id==='qa-proposal-sem-resposta');p.id=id;
  Object.assign(p,{versao:2,revision:1,status:'proposta_pronta',publication_status:'ready',is_current:true,sent_at:null,created_at:new Date().toISOString(),public_token_expires_at:new Date(Date.now()+864e6).toISOString(),journey_booked_locked:false,cliente_resposta:null});
  p.snapshot.clienteResposta=null;p.snapshot.pagamentoSinal=null;p.snapshot.pagamentoRestante=null;openSavedProposal(id);state.sendReviewApprovedSignature='';},DRAFT);
 await recordCalls(page);await page.locator('#saveProposalBtn').click();
 await expect(page.locator('.proposal-save-feedback')).toContainText('A V2 já está salva e pronta');
 expect(await page.evaluate(()=>window.saveCalls.length)).toBe(0);
});
test('a refused save of an empty editor creates no lead in the funnel',async({page})=>{
 await page.goto('/index.html?qa=1');
 const inserted=await page.evaluate(async()=>{
  const real=state.supabase,inserts=[];
  state.supabase={...real,__qa:false,from:table=>{const chain=real.from(table),insert=chain.insert;chain.insert=payload=>{inserts.push(table);return insert(payload);};return chain;}};
  state.activeProposalId='';state.activeQuoteRequestId='';state.activeOpportunityId='';state.editorProposalBase=null;
  fields.clientName.value='';fields.clientEmail.value='';fields.clientPhone.value='';
  const saved=await saveCurrentProposal('proposta_enviada');return {inserts,saved};
 });
 expect(inserted.saved).toBeNull();expect(inserted.inserts).toEqual([]);
});
