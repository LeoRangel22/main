const {test,expect}=require('@playwright/test');
const {collectBrowserErrors,expectNoBrowserErrors,expectNoHorizontalOverflow}=require('./support');
async function open(page,path='index.html') {
  await page.route('https://**', r=>r.abort());
  await page.goto('/'+path+'?qa=1');
  await page.evaluate(()=>{
    const catalog=structuredClone(state.prices),rules=structuredClone(state.privatizationRules);
    catalog[0].preco1h=100;
    state.prices=structuredClone(catalog);
    state.sharedSettings.catalog={value:catalog,version:1};
    state.sharedSettings.privatization={value:rules,version:1};
    state.eventRateCards={2027:{catalog:catalog.map(x=>({...x,preco1h:107})),privatization:rules.map(x=>({...x,partial:1075}))}};
    window.confirm=()=>true;
  });
}
for(const width of [390,1440]) test('event year switches both tables and preserves one-off items at '+width,async({page})=>{
  const errors=collectBrowserErrors(page);
  await page.setViewportSize({width,height:918});
  await open(page);
  const results=await page.evaluate(()=>{
    startNewProposal();
    const extra={...state.prices[0],id:'annual-extra',quoteOnly:true,preco1h:213};
    state.prices.push(extra);
    fields.generalTerms.value+='\nAcordo específico.';
    return ['2026-12-31','2027-01-01','2027-12-31','2026-12-31','2028-01-01','2027-01-01'].map(date=>{
      fields.eventDate.value=date;
      fields.eventDate.dispatchEvent(new Event('input',{bubbles:true}));
      fields.eventDate.dispatchEvent(new Event('change',{bubbles:true}));
      const snap=getProposalSnapshot();
      return [snap.prices[0].preco1h,snap.privatizationRules[0].partial===1075,
        tariffValidUntil(snap.generalTerms),snap.prices.filter(p=>p.id===extra.id).map(p=>p.preco1h),snap.generalTerms.endsWith('Acordo específico.'),tariffApplicationNeeded()];
    });
  });
  const a=[100,false,'2026-12-31',[213],true,false],b=[107,true,'2027-12-31',[213],true,false];
  expect(results).toEqual([a,b,b,a,[...a.slice(0,-1),true],b]);
  await expect(page.locator('#eventRateHint')).toHaveText('Tarifário 2027 aplicado.');
  await expectNoHorizontalOverflow(page); await expectNoBrowserErrors(errors);
});
test('lead chooses annual rates and reopening a saved quote preserves the original commercial terms',async({page})=>{
  const errors=collectBrowserErrors(page);
  await open(page);
  const results=await page.evaluate(async()=>{
    const lead=state.quoteRequests[0];
    lead.data_evento='2027-05-01';
    await applyQuoteRequest(lead.id);
    const current=state.prices[0].preco1h;
    const old=state.proposals.find(x=>x.id==='qa-proposal-sem-resposta');
    old.snapshot=structuredClone(old.snapshot);
    old.snapshot.event.date='2027-06-01';old.snapshot.prices[0].preco1h=85;
    old.snapshot.generalTerms=loadGeneralTerms();
    openSavedProposal(old.id);
    fields.eventDate.value='2027-06-02';
    fields.eventDate.dispatchEvent(new Event('input',{bubbles:true}));
    const prior=[state.prices[0].preco1h,tariffValidUntil(fields.generalTerms.value),document.querySelector('#eventRateHint').textContent];
    startNewProposal();const reset=state.prices[0].preco1h;
    fields.eventDate.value='2027-05-01';syncEventRateCard();
    return [current,...prior,reset,state.prices[0].preco1h,old.snapshot.prices[0].preco1h];
  });
  expect(results).toEqual([107,85,'2026-12-31','Preços preservados da proposta salva.',100,107,85]);
  await expectNoBrowserErrors(errors);
});
test('unavailable annual table blocks a new online draft and cannot extend the base terms', async({page})=>{
  await open(page);
  const result=await page.evaluate(()=>{
    startNewProposal();
    state.eventRateCards={};state.supabase.__qa=false;
    fields.eventDate.value='2027-02-10';syncEventRateCard();
    return [eventRateCardUnavailable(),tariffValidUntil(fields.generalTerms.value),state.prices[0].preco1h];
  });
  expect(result).toEqual([true,'2026-12-31',100]);
});
test('rates page shows both products and venue terms without modifying the base',async({page})=>{
  await page.setViewportSize({width:375,height:812});
  await open(page,'valores.html');
  const data=await page.evaluate(()=>{
    renderAnnualRates();
    const panel=document.querySelector('#annualRatePanel'); panel.open=true;
    return [panel.hidden,panel.querySelectorAll('p strong').length,state.prices.length,state.prices[0].preco1h];
  });
  expect(data).toEqual([false,data[2]+7,data[2],100]);
  await expectNoHorizontalOverflow(page);
});
