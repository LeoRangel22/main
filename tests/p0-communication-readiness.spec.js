const {test,expect}=require('@playwright/test');
const {collectBrowserErrors,expectNoBrowserErrors,expectNoHorizontalOverflow}=require('./support');
for(const width of [390,1440])test(`communication exceptions and readiness remain read-only at ${width}px`,async({page})=>{
 const errors=collectBrowserErrors(page);await page.setViewportSize({width,height:1000});await page.goto('/index.html?qa=1');
 await page.locator('#eventOperations summary').click();
 await page.evaluate(()=>{
  const p=state.proposals.find(p=>p.id==='qa-proposal-sem-resposta');p.is_current=true;p.revision=2;
  window.EventOperationsState.outbox=[{id:'exception-1',proposal_id:p.id,opportunity_id:p.oportunidade_id,channel:'email',reviewed_revision:2,status:'accepted',created_at:new Date(Date.now()-86400000).toISOString(),provider_id:'provider-original'},{id:'exception-2',proposal_id:p.id,opportunity_id:p.oportunidade_id,channel:'whatsapp',reviewed_revision:1,status:'accepted',delivery_status:'delivered',created_at:new Date().toISOString()}];
 });
 const before=await page.evaluate(()=>JSON.stringify([state.proposals,window.EventOperationsState.outbox]));
 await page.locator('[data-ops-tab="sends"]').click();
 await expect(page.getByRole('region',{name:'Central de exceções de comunicação'})).toBeVisible();
 await page.getByLabel('Canal',{exact:true}).selectOption('email');await expect(page.locator('[data-communication-state]')).toHaveCount(1);
 await expect(page.locator('[data-communication-state]')).toContainText('Sem recibo de entrega');
 await page.getByLabel('Canal',{exact:true}).selectOption('whatsapp');await expect(page.locator('[data-communication-state]')).toContainText('Outra revisão');
 await expectNoHorizontalOverflow(page);
 await page.locator('[data-ops-tab="journey"]').click();await page.locator('[data-ops-selector]').selectOption('qa-opp-qa-proposal-sem-resposta');
 await expect(page.getByRole('region',{name:'Checklist de prontidão do evento'})).toBeVisible();
 await expect(page.locator('[data-journey-step]')).toHaveCount(10);await expectNoHorizontalOverflow(page);
 expect(await page.evaluate(()=>JSON.stringify([state.proposals,window.EventOperationsState.outbox]))).toBe(before);await expectNoBrowserErrors(errors);
});
