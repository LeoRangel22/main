const {test,expect}=require('@playwright/test');
test('Hoje conta a carteira antes do limite de oito',async({page})=>{
 await page.route('https://**',r=>r.abort());
 await page.goto('/index.html?qa=1');
 await page.evaluate(()=>{
  const row=getPipelineItems().find(i=>i.id==='qa-proposal-sem-resposta');
  state.workspaceMode='sales';
  renderActionTasks(Array.from({length:12},(_,i)=>({...row,id:'test'+i,opportunityId:'test'+i,date:'2099-05-01'})));
 });
 await expect(page.locator('#actionCenterMeta')).toContainText('8 de 12');
 await page.locator('[data-more-tasks]').click();
 await expect(page.locator('#actionCenterMeta')).toContainText('12 de 12');
});
