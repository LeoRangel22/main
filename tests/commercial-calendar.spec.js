const {test,expect}=require('@playwright/test');
const {expectNoHorizontalOverflow}=require('./support');
async function prepare(page){
 await page.goto('/index.html?qa=1');
 await page.evaluate(()=>{
  const original=structuredClone(state.proposals.find(p=>p.id==='qa-proposal-sem-resposta'));
  const make=(id,date,time,status='negociacao')=>({...structuredClone(original),id,oportunidade_id:id,cliente_nome:`Cliente ${id}`,data_evento:date,horario_evento:time,duracao:3,convidados:30,total:12000,status,is_current:true,publication_status:'sent',versao:2,sent_at:null});
  const sold=make('fechado','2099-11-04','19:00','confirmado');
  sold.signal_audited=true;
  const amendment={...structuredClone(sold),id:'rascunho-aditivo',versao:3,publication_status:'draft',snapshot:{...structuredClone(sold.snapshot),amendmentOf:{proposalId:sold.id}}};
  state.proposals=[sold,amendment,make('concorrente','2099-11-04','20:00'),make('madrugada','2099-10-31','23:00'),make('amanhecer','2099-11-01','00:30'),make('sem-hora','2099-11-05',''),make('cancelado','2099-11-04','19:00','cancelado')];
  state.quoteRequests=[];commercialCalendarMonth='2099-11';renderCommercialCalendar();
 });
}
test('commercial calendar separates negotiation and booked agreement without duplicate amendments',async({page})=>{
 await prepare(page);const calendar=page.locator('#commercialCalendar');await expect(calendar).toBeVisible();
 await expect(calendar.locator('[data-calendar-id="fechado"]')).toContainText('Fechado comercialmente');
 await expect(calendar.locator('[data-calendar-id="concorrente"]')).toContainText('sem reserva');
 await expect(calendar.locator('[data-calendar-id="fechado"]')).toContainText('30 pax');await expect(calendar.locator('[data-calendar-id="fechado"]')).toContainText('12.000,00');
 await expect(calendar.locator('[data-calendar-id="fechado"]')).toContainText('V2');await expect(calendar.locator('[data-calendar-id="rascunho-aditivo"]')).toHaveCount(0);await expect(calendar.locator('[data-calendar-id="cancelado"]')).toHaveCount(0);
 await expect(calendar.locator('[data-calendar-id="fechado"]')).toContainText('Cliente concorrente');await expect(calendar.locator('[data-calendar-id="amanhecer"]')).toContainText('Cliente madrugada');
 await expect(calendar.locator('[data-calendar-id="sem-hora"]')).toContainText('Sem hor');await expect(calendar).toContainText('a confirmar no planejamento');
});

test('calendar and sales funnel share post-send conversation classification',async({page})=>{
 await prepare(page);
 const result=await page.evaluate(()=>{
  const proposal=state.proposals.find(p=>p.id==='qa-proposal-sem-resposta');
  proposal.status='proposta_enviada';proposal.publication_status='sent';proposal.sent_at=new Date(Date.now()-120000).toISOString();proposal.channel_recorded=true;
  if(typeof eventOps==='undefined')window.eventOps={};
  Object.assign(window.eventOps,{loadedFor:state.session.user.id,loading:false,error:'',messages:[{id:'qa-inbound-calendar',opportunity_id:proposal.oportunidade_id,proposal_id:proposal.id,direction:'inbound',source:'provider',channel:'email',body:'fixture inbound',occurred_at:new Date(Date.now()-60000).toISOString()}]});
  const item=getPipelineItems().find(x=>x.id===proposal.id);
  return {funnel:getSalesFunnelStateForItem(item)?.id,calendar:getCommercialCalendarEntries([item])[0]};
 });
 expect(result.funnel).toBe('negotiating');expect(result.calendar.commercialStage).toBe('negotiating');expect(result.calendar.review).toBe(false);
});

test('month navigation changes only the view and keeps keyboard focus',async({page})=>{
 await prepare(page);const before=await page.evaluate(()=>JSON.stringify(state.proposals));
 await page.locator('[data-commercial-calendar-month]').fill('2099-10');await page.locator('[data-commercial-calendar-month]').dispatchEvent('change');
 await expect(page.locator('[data-calendar-id="madrugada"]')).toBeVisible();await expect(page.locator('[data-calendar-id="fechado"]')).toHaveCount(0);await expect(page.locator('[data-commercial-calendar-month]')).toBeFocused();expect(await page.evaluate(()=>JSON.stringify(state.proposals))).toBe(before);
});
test('calendar hides its data after logout and fits a mobile viewport',async({page})=>{
 await page.setViewportSize({width:390,height:900});await prepare(page);await expectNoHorizontalOverflow(page);
 await page.evaluate(()=>{state.session=null;renderCommercialCalendar();});await expect(page.locator('#commercialCalendar')).toBeHidden();await expect(page.locator('#commercialCalendar')).toHaveText('');
});
test('space comes only from the selected current plan and is invalidated by a new proposal revision',async({page})=>{
 await prepare(page);
 await page.evaluate(()=>productionQa.set('fechado',{revision:2,reviewed_at:new Date().toISOString(),data:{rows:[],crew:[],logistics:{space:'Sala de teste'}}}));
 await page.locator('[data-calendar-space="fechado"]').click();
 const card=page.locator('[data-calendar-id="fechado"]');await expect(card).toContainText('Sala de teste');await expect(card).toContainText('plano V2');
 await expect(page.locator('[data-calendar-id="concorrente"]')).not.toContainText('Sala de teste');
 await page.evaluate(()=>{state.proposals.find(p=>p.id==='fechado').revision+=1;renderCommercialCalendar();});await expect(card).not.toContainText('Sala de teste');await expect(card).toContainText('a confirmar no planejamento');
});
test('a delayed space lookup cannot expose a previous session result',async({page})=>{
 await prepare(page);
 await page.evaluate(()=>{loadProductionWorkspace=async()=>new Promise(resolve=>window.releaseCalendarSpace=resolve);});
 await page.locator('[data-calendar-space="fechado"]').click();await expect.poll(()=>page.evaluate(()=>Boolean(window.releaseCalendarSpace))).toBe(true);
 await page.evaluate(()=>{state.session=null;renderCommercialCalendar();window.releaseCalendarSpace();});await expect(page.locator('#commercialCalendar')).toBeHidden();await expect(page.locator('#commercialCalendar')).toHaveText('');
});
