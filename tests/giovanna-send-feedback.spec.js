const {test,expect}=require('@playwright/test');
const {collectBrowserErrors,expectNoBrowserErrors,expectNoHorizontalOverflow}=require('./support');
async function open(page){
 await page.route('https://**',route=>route.abort());await page.goto('/index.html?qa=1');
 await page.evaluate(()=>{
  const p=state.proposals.find(p=>p.id==='qa-proposal-sem-resposta');
  Object.assign(p,{status:'negociacao',publication_status:'ready',is_current:true,revision:1,sent_at:null});
  openSavedProposal(p.id);markEditorClean();window.fixtureProposal=structuredClone(p);
 });
}
test('manual sending a ready negotiation records this version and leaves preparation without manufacturing a payment',async({page})=>{
 const errors=collectBrowserErrors(page);await open(page);
 await page.locator('#manualSendBtn').click();const dialog=page.locator('dialog');
 await dialog.locator('[name=channel]').selectOption('WhatsApp');await dialog.locator('[name=sent]').check();
 await dialog.getByRole('button',{name:'Registrar envio',exact:true}).click();await expect(dialog).toHaveCount(0);
 const result=await page.evaluate(()=>{const p=state.proposals.find(p=>p.id===window.fixtureProposal.id);const item=getPipelineItems().find(x=>x.id===p.id);return {status:p.status,publication:p.publication_status,sent:Boolean(p.sent_at),state:getSalesFunnelState(item)?.id,signal:p.snapshot.pagamentoSinal||null,history:getCommercialHistory(p.snapshot).map(x=>x.title)};});
 expect(result.status).toBe('negociacao');expect(result.publication).toBe('sent');expect(result.sent).toBe(true);expect(result.state).toBe('waiting');expect(result.signal).toBeNull();expect(result.history).toContain('Envio manual registrado');await expectNoBrowserErrors(errors);
});
for(const width of [390,1440])test(`paused automatic send has a durable explicit result and preserves the stage at ${width}px`,async({page})=>{
 const errors=collectBrowserErrors(page);await page.setViewportSize({width,height:1000});await open(page);
 await page.evaluate(()=>{
  state.supabase.functions.invoke=async()=>({data:null,error:{message:'non-2xx',context:new Response(JSON.stringify({ok:false,deliveryStatus:'paused'}),{status:409,headers:{'Content-Type':'application/json'}})}});
  window.attempt=sendProposalWhatsAppViaZapi({proposal:window.fixtureProposal,proposalUrl:'https://example.test/proposta',message:'Proposta sintética para revisão'});
 });
 const confirm=page.locator('.send-confirm-dialog');await confirm.locator('input[type=checkbox]').check();await confirm.getByRole('button',{name:'Confirmar envio',exact:true}).click();
 await expect(page.locator('.proposal-send-result')).toContainText('Proposta não enviada: canal pausado');
 await expect(page.locator('.proposal-send-result')).toContainText('registrar o envio manual');
 const result=await page.evaluate(async()=>{await window.attempt;const p=state.proposals.find(p=>p.id===window.fixtureProposal.id);return {sent:p.sent_at,publication:p.publication_status};});
 expect(result).toEqual({sent:null,publication:'ready'});
 await page.getByRole('button',{name:'Entendi, voltar ao orçamento'}).click();
 await expect(page.locator(`[data-proposal-send-feedback="qa-proposal-sem-resposta"]`)).toContainText('Proposta não enviada');await expectNoHorizontalOverflow(page);await expectNoBrowserErrors(errors);
});
test('manual confirmation cannot stamp a changed proposal or new session',async({page})=>{
 await open(page);await page.locator('#manualSendBtn').click();const d=page.locator('dialog');await d.locator('[name=channel]').selectOption('E-mail');await d.locator('[name=sent]').check();
 await page.evaluate(()=>{state.session.user.id='other-user';});await d.getByRole('button',{name:'Registrar envio',exact:true}).click();
 await expect(d.locator('.manual-send-error')).toContainText('sessão mudou');expect(await page.evaluate(()=>state.proposals.find(p=>p.id===window.fixtureProposal.id).sent_at)).toBeNull();
});

for(const width of [390,1440])test(`unconfirmed email receipt preserves the proposal and error history after reload at ${width}px`,async({page})=>{
 const errors=collectBrowserErrors(page,{sandboxedPreview:true});await page.setViewportSize({width,height:1000});await open(page);
 await page.evaluate(()=>{
  window.emailSendCalls=0;remoteProposalApprovalEnabled=async()=>false;
  state.supabase.functions.invoke=async(name,{body})=>{
   if(body.preview)return{data:{ok:true,mode:'preview',reviewedRevision:window.fixtureProposal.revision,contentHash:'reviewed',html:'<p>Proposta sintética</p>',text:'Proposta sintética',subject:'Teste controlado',sender:'fixture@example.test'}};
   window.emailSendCalls++;return{data:null,error:{message:'non-2xx',context:new Response(JSON.stringify({ok:false,sendId:'synthetic-send',deliveryStatus:'uncertain',message:'Envio não confirmado pelo provedor. Confira o histórico e o provedor antes de repetir.'}),{status:409,headers:{'Content-Type':'application/json'}})}};
  };
  window.attempt=sendProposalEmailViaZepto({proposal:window.fixtureProposal,proposalUrl:'https://example.test/proposta',email:'fixture@example.test',message:'Teste sintético sem envio externo'});
 });
 const confirm=page.locator('.send-confirm-dialog');await expect(confirm.locator('iframe')).toHaveAttribute('sandbox','');await confirm.locator('input[type=checkbox]').check();await confirm.getByRole('button',{name:'Confirmar envio',exact:true}).click();
 await expect(page.locator('.proposal-send-result')).toContainText('Envio não confirmado');
 const result=await page.evaluate(async()=>{await window.attempt;const p=state.proposals.find(p=>p.id===window.fixtureProposal.id);return{calls:window.emailSendCalls,sent:p.sent_at,publication:p.publication_status,revision:p.revision,signal:p.snapshot.event.signalDeadlineAt||null,beforeSignal:window.fixtureProposal.snapshot.event.signalDeadlineAt||null,logs:state.integrationLogs.filter(l=>l.channel==='email').map(l=>({status:l.status,detail:l.detail}))};});
 expect(result.calls).toBe(1);expect(result.sent).toBeNull();expect(result.publication).toBe('ready');expect(result.revision).toBe(1);expect(result.signal).toBe(result.beforeSignal);expect(result.logs.some(l=>l.status==='error'&&l.detail.includes('não confirmado'))).toBe(true);expect(result.logs.some(l=>l.status==='success')).toBe(false);
 await page.getByRole('button',{name:'Entendi, voltar ao orçamento'}).click();await expectNoHorizontalOverflow(page);
 let reloadPosts=0;page.on('request',r=>{if(r.method()==='POST')reloadPosts++;});await page.reload();
 const logs=await page.evaluate(()=>state.integrationLogs.filter(l=>l.channel==='email').map(l=>({status:l.status,detail:l.detail})));
 expect(logs).toEqual(result.logs);expect(reloadPosts).toBe(0);await expectNoBrowserErrors(errors);
});

for(const phone of ['(21) 90000-0000','(11) 90000-0000','+56 9 0000 000','+55 21 0000-0000']){
 test('incomplete or ambiguous WhatsApp goes back to the field without a send or claim '+phone,async({page})=>{
  await open(page);
  await page.evaluate(phone=>{
   fields.clientPhone.value=phone;
   window.calls=0;
   state.supabase.functions.invoke=async()=>{window.calls++;return {data:{ok:true}}};
   window.attempt=sendProposalWhatsAppViaZapi({proposal:window.fixtureProposal,proposalUrl:'https://example.test/proposta',message:'Mensagem de teste'});
  },phone);
  const result=page.locator('.proposal-send-result');
  await expect(result).toContainText('WhatsApp não enviado');
  await expect(result).toContainText('+55');
  await result.getByRole('button',{name:'Conferir WhatsApp'}).click();
  await expect(page.locator('#clientPhone')).toBeFocused();
  await expect(page.locator('#clientPhone')).toHaveValue(phone);
  expect(await page.evaluate(async()=>[await window.attempt,window.calls,getActiveProposal().sent_at])).toEqual([false,0,null]);
 });
}
for(const phone of ['+56 9 0000 0000','+1 202 555 0123','+55 21 90000-0000']){
 test('international number is reviewed exactly once and never rewritten '+phone,async({page})=>{
  await open(page);
  await page.evaluate(phone=>{
   fields.clientPhone.value=phone;window.calls=[];
   state.supabase.functions.invoke=async(name,{body})=>{
    window.calls.push([name,body.phone]);
    return {data:{ok:false,deliveryStatus:'paused'}};
   };
   window.attempt=sendProposalWhatsAppViaZapi({proposal:window.fixtureProposal,proposalUrl:'https://example.test/proposta',message:'Mensagem de teste'});
  },phone);
  const confirm=page.locator('.send-confirm-dialog');
  await expect(confirm.locator('.send-client-address')).toContainText(phone);
  expect(await page.evaluate(()=>window.calls.length)).toBe(0);
  await confirm.locator('input[type=checkbox]').check();await confirm.getByRole('button',{name:'Confirmar envio'}).click();
  await expect(page.locator('.proposal-send-result')).toContainText('canal pausado');
  expect(await page.evaluate(async()=>[await window.attempt,window.calls,getActiveProposal().sent_at])).toEqual([false,[['send-proposal-whatsapp',phone]],null]);
 });
}
