const {test,expect}=require('@playwright/test');
test.beforeEach(async({page})=>{
 await page.route('https://**',r=>r.abort());
 await page.setViewportSize({width:390,height:844});
 await page.goto('/index.html?qa=1');
 await expect(page.locator('body')).toHaveClass(/auth-connected/);
});
test('negotiation saves a contact, restores history and escapes input',async({page})=>{
 await page.evaluate(()=>{
   const r=state.proposals.find(x=>x.id==='qa-proposal-sem-resposta');
   r.status='negociacao';r.data_evento='2099-12-25';r.sent_at=new Date(Date.now()-100000).toISOString();
   r.snapshot.commercialHistory=[{type:'etapa',toStatus:'negociacao',at:new Date().toISOString()}];r.channel_recorded=true;
   openActionPlanDialog('proposal',r.id);
 });
 const f=page.locator('.action-plan-form');
 await f.locator('[name=owner]').selectOption({index:1});
 for(const [name,value] of Object.entries({role:'Diretoria',channel:'Telefone',objection:'Nenhuma',seller:'Equipe QA',decision:'2099-12-01',due:'2099-11-30T12:00',agreement:'Rever <em>formato</em>',action:'Confirmar'}))
   await f.locator('[name='+name+']').fill(value);
 await f.locator('[name=contact]').check();
 await f.locator('[type=submit]').click();await expect(f).toBeVisible();
 await f.locator('[name=decisor]').fill('Produção QA');
 await f.locator('[type=submit]').click();await expect(f).toHaveCount(0);
 await page.evaluate(()=>openActionPlanDialog('proposal','qa-proposal-sem-resposta'));
 await expect(f.locator('details')).toContainText('Rever <em>formato</em>');
 await expect(f.locator('details em')).toHaveCount(0);
});
test('today and funnel present the first decision on a phone',async({page})=>{
 await expect(page.locator('.action-focus-card .action-plan')).toBeInViewport({ratio:1});
 await page.evaluate(()=>navigateWorkspaceSection('#salesPipeline',false));
 await expect(page.locator('.pipeline-card-next-action:visible').first()).toBeInViewport({ratio:1});
});
test('simulation never changes quote and vanishes on close',async({page})=>{
 const before=await page.evaluate(()=>{openMarginStudy();return getQuoteTotals().total});
 const modal=page.locator('dialog:visible');
 await expect(modal.locator('output')).toContainText('Confira');
 await modal.getByText('Fechar',{exact:true}).click();
 await expect(page.locator('[name=food]')).toHaveCount(0);
 expect(await page.evaluate(()=>getQuoteTotals().total)).toBe(before);
});
test('saved financial study keeps saved revenue and guests, then locks inputs',async({page})=>{
 await page.evaluate(()=>{
   state.supabase.rpc=async(name,args)=>{
     if(name!=='event_quote_margin'||args.target_proposal!=='qa-study'||args.expected_revision!==3)throw Error('unexpected call');
     return {data:args.assumptions?{band:'Dentro da meta',assumptions:args.assumptions,reviewed_at:new Date().toISOString()}:{band:'Sem parecer financeiro'}};
   };
   openMarginStudy({id:'qa-study',revision:3,total:11600,taxa_servico:600,convidados:40});
 });
 const f=page.locator('dialog:visible');
 for(const [key,n] of Object.entries({tax:10,food:38,crew:200,extras:0,hourly:3000,hours:3,share:100,hall:60,floor:30,target:50}))await f.locator('[name='+key+']').fill(String(n));
 await expect(f.locator('output')).toContainText('2.780,00');
 await f.locator('[data-save-study]').click();
 await expect(f.locator('[name=food]')).toHaveAttribute('readonly','');
 await expect(f).toContainText('Parecer registrado');
});
