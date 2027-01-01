const {test,expect}=require('@playwright/test');
const {expectNoHorizontalOverflow}=require('./support');
const CURRENT='qa-proposal-sem-resposta',OLD='message-origin-v1';
async function setup(page){
 await page.route('**/*',route=>new URL(route.request().url()).hostname==='127.0.0.1'?route.continue():route.abort());
 await page.goto('/index.html?qa=1');
 await page.waitForFunction(id=>state.proposals.some(p=>p.id===id),CURRENT);
 await page.evaluate(({currentId,oldId})=>{
  const current=structuredClone(state.proposals.find(p=>p.id===currentId));
  Object.assign(current,{versao:2,revision:9,is_current:true,publication_status:'sent',cliente_resposta_em:null,cliente_resposta:null});
  const old={...structuredClone(current),id:oldId,versao:1,revision:7,is_current:false};
  state.proposals=[current,old];state.quoteRequests=[];
  const opportunity=current.oportunidade_id;
  const at=offset=>new Date(Date.now()-offset).toISOString();
  const base={opportunity_id:opportunity,channel:'email',source:'provider'};
  eventOps.messages=[
   {...base,id:'origin-v1-send',proposal_id:oldId,proposal_revision:2,direction:'outbound',delivery_status:'delivered',body:'Synthetic V1 send',occurred_at:at(300000)},
   {...base,id:'origin-v2-send',proposal_id:currentId,proposal_revision:4,direction:'outbound',delivery_status:'accepted',body:'Synthetic V2 send',occurred_at:at(180000)},
   {...base,id:'origin-v1-reply',proposal_id:oldId,proposal_revision:2,direction:'inbound',body:'Synthetic late V1 reply',occurred_at:at(60000)}
  ];
  eventOps.opportunity=opportunity;eventOps.tab='inbox';eventOps.loadedFor=state.session.user.id;eventOps.error='';eventOps.loading=null;
  renderPipeline();renderEventOperations();
 },{currentId:CURRENT,oldId:OLD});
 const details=page.locator('#eventOperations > details');
 if(await details.getAttribute('open')===null)await details.locator(':scope > summary').click();
}
for(const width of [1440,390])test('late V1 origin remains visible while V2 is selected at '+width,async({page})=>{
 await page.setViewportSize({width,height:1000});await setup(page);
 const before=await page.evaluate(()=>JSON.stringify({proposals:state.proposals,messages:eventOps.messages,opportunities:state.opportunities}));
 const old=page.locator('.event-ops-thread article').filter({hasText:'Synthetic late V1 reply'});
 await expect(old.locator('[data-ops-message-reference]')).toHaveText('Proposta V1 · revisão registrada 2 · outra versão da proposta');
 const current=page.locator('.event-ops-thread article').filter({hasText:'Synthetic V2 send'});
 await expect(current.locator('[data-ops-message-reference]')).toHaveText('Proposta V2 · revisão registrada 4');
 await expect(current).toContainText('Aceito pelo canal · entrega não confirmada');
 await expect(page.getByRole('region',{name:'Acompanhamento da conversa'})).toContainText('Proposta V1 · revisão registrada 2 · outra versão da proposta');
 await expect(page.locator('.event-ops-thread article')).toHaveCount(3);
 expect(await page.evaluate(()=>JSON.stringify({proposals:state.proposals,messages:eventOps.messages,opportunities:state.opportunities}))).toBe(before);
 await expectNoHorizontalOverflow(page);
});
test('missing origins stay incomplete without copying the selected revision',async({page})=>{
 await setup(page);await page.evaluate(()=>{
  delete eventOps.messages[1].proposal_revision;delete eventOps.messages[2].proposal_id;renderEventOperations();
 });
 const current=page.locator('.event-ops-thread article').filter({hasText:'Synthetic V2 send'});
 await expect(current.locator('[data-ops-message-reference]')).toHaveText('Proposta V2 · revisão não registrada');
 const incoming=page.locator('.event-ops-thread article').filter({hasText:'Synthetic late V1 reply'});
 await expect(incoming.locator('[data-ops-message-reference]')).toHaveText('Origem da proposta não comprovada');
 await expect(page.locator('.event-ops-thread')).not.toContainText('revisão registrada 9');
});
test('a stale conversation does not present origin references as current',async({page})=>{
 await setup(page);await page.evaluate(()=>{eventOps.error='Synthetic stale read';renderEventOperations();});
 await expect(page.locator('.event-ops-thread [data-ops-message-reference="unavailable"]')).toHaveCount(3);
 await expect(page.locator('.event-ops-thread')).not.toContainText('Proposta V2 · revisão registrada');
 await expect(page.getByRole('region',{name:'Acompanhamento da conversa'})).toContainText('Atualize a conversa antes de decidir');
});
