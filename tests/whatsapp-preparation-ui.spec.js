const {test,expect}=require('@playwright/test');
const fs=require('node:fs');
const source=fs.readFileSync(require('node:path').join(__dirname,'../app.js'),'utf8');
const helpers=source.slice(source.indexOf('function whatsappPreparationExpiry('),source.indexOf('async function sendProposalWhatsAppViaZapi('));

async function openPreparation(page){
  // Entirely synthetic dialog: the only transport is an in-memory mock.
  await page.setContent('<!doctype html><html lang="pt-BR"><body><button id="opener">Abrir revisão</button></body></html>');
  await page.addScriptTag({content:helpers});
  await page.evaluate(()=>{
    const payload={proposalId:'a0000000-0000-0000-0000-000000000001',reviewedRevision:4,approved:true,phone:'+55 (21) 99999-0000',message:'Mensagem sintética da proposta.',title:'Proposta comercial',proposalUrl:'https://example.invalid/proposta',reviewedResponseAt:null};
    const expiry=new Date(Date.now()+3600000).toISOString();
    const plan={version:2,account:'bot:embaixada_urca',tenant:'embaixada_urca',id:'b0000000-0000-0000-0000-000000000001',contextId:payload.proposalId,
      revision:4,purpose:'event_proposal',destination:'5521999990000',body:payload.message,expiresAt:expiry,contentHash:'a'.repeat(64),reviewFingerprint:'b'.repeat(64),existingStatus:null,claimable:true,attempted:false};
    window.requests=[];window.plan=plan;window.current=true;window.result=undefined;
    window.showStableSendDialog=d=>d.showModal();window.getFunctionErrorMessage=async()=>'';window.showToast=()=>{};
    const client={functions:{invoke:async (name,{body})=>{window.requests.push({name,body});return {data:{ok:true,mode:'preparation',preparation:window.plan}};}}};
    document.querySelector('#opener').addEventListener('click',()=>{reviewWhatsAppPreparation({client,payload,expiry,isCurrent:()=>window.current}).then(value=>{window.result=value;});});
  });
  await page.getByRole('button',{name:'Abrir revisão'}).click();
}

test('preparar exige consulta explícita e um segundo aceite; nenhuma chamada de envio é feita no diálogo',async({page})=>{
  await openPreparation(page);
  const send=page.getByRole('button',{name:'Enviar preparação autorizada'});
  await expect(send).toBeDisabled();
  expect(await page.evaluate(()=>window.requests.length)).toBe(0);
  await page.getByRole('button',{name:'Consultar nova preparação'}).click();
  await expect(page.getByText('Preparação consultada. Ainda falta', {exact:false})).toBeVisible();
  await expect(send).toBeDisabled();
  await page.getByRole('checkbox',{name:'Confirmei a autorização exata vigente',exact:false}).check();
  await expect(send).toBeEnabled();
  await send.click();
  await expect.poll(()=>page.evaluate(()=>window.result?.id)).toBe('b0000000-0000-0000-0000-000000000001');
  expect(await page.evaluate(()=>window.requests.map(r=>({name:r.name,prepare:r.body.prepare})))).toEqual([{name:'send-proposal-whatsapp',prepare:true}]);
});

test('recuperação confere identidade e cancelar preserva o histórico sem tentativa',async({page})=>{
  await openPreparation(page);
  await page.getByText('Recuperar uma preparação ainda válida',{exact:true}).click();
  const prior=await page.evaluate(()=>JSON.stringify(window.plan));
  await page.getByLabel('Dados da preparação anterior').fill(prior);
  await page.getByRole('button',{name:'Revalidar preparação'}).click();
  await expect(page.getByText('Preparação consultada. Ainda falta',{exact:false})).toBeVisible();
  const requests=await page.evaluate(()=>window.requests);
  expect(requests).toHaveLength(1);
  expect(requests[0].body.prepare).toBe(true);
  expect(requests[0].body.preparation.id).toBe('b0000000-0000-0000-0000-000000000001');
  await page.getByRole('button',{name:'Voltar sem enviar'}).click();
  await expect.poll(()=>page.evaluate(()=>window.result===null)).toBe(true);
  expect(await page.evaluate(()=>window.requests.length)).toBe(1);
});

test('mudança de contexto bloqueia o envio mesmo depois da consulta',async({page})=>{
  await openPreparation(page);
  await page.getByRole('button',{name:'Consultar nova preparação'}).click();
  await expect(page.getByText('Preparação consultada. Ainda falta',{exact:false})).toBeVisible();
  await page.getByRole('checkbox',{name:'Confirmei a autorização exata vigente',exact:false}).check();
  await page.evaluate(()=>{window.current=false;});
  await page.getByRole('button',{name:'Enviar preparação autorizada'}).click();
  await expect(page.getByRole('alert')).toContainText('Confira novamente');
  await expect(page.getByRole('button',{name:'Enviar preparação autorizada'})).toBeDisabled();
  expect(await page.evaluate(()=>window.requests.length)).toBe(1);
});

test('uma revisão ausente não permite confirmar nem preparar o WhatsApp no editor real',async({page})=>{
  await page.route('https://**',route=>route.abort());
  await page.goto('/index.html?qa=1');
  await page.evaluate(()=>{
    const p=state.proposals.find(row=>row.id==='qa-proposal-sem-resposta');
    delete p.revision;
    openSavedProposal(p.id);
    window.preparationCalls=[];
    state.supabase.functions.invoke=async(name,options)=>{window.preparationCalls.push({name,options});return{data:{ok:false}};};
    window.preparationAttempt=sendProposalWhatsAppViaZapi({proposal:getActiveProposal(),proposalUrl:'https://example.invalid/proposta',message:'Mensagem sintética para revisão.'});
  });
  const dialog=page.locator('.send-confirm-dialog');
  await dialog.locator('input[type=checkbox]').check();
  await dialog.getByRole('button',{name:'Preparar ou recuperar autorização'}).click();
  await expect(dialog.getByRole('alert')).toContainText('A proposta ou a sessão mudou');
  await expect(dialog.getByRole('button',{name:'Confirmar envio',exact:true})).toBeDisabled();
  await expect(dialog.getByRole('button',{name:'Preparar ou recuperar autorização'})).toBeDisabled();
  await dialog.getByRole('button',{name:'Cancelar',exact:true}).click();
  expect(await page.evaluate(async()=>[await window.preparationAttempt,window.preparationCalls])).toEqual([false,[]]);
});
