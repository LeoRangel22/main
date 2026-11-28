const {test,expect}=require('@playwright/test');
const {collectBrowserErrors,expectNoBrowserErrors,expectNoHorizontalOverflow}=require('./support');

async function openHealth(page,{stale=false,failed=false,held=false}={}){
 await page.goto('/index.html?qa=1');
 await page.evaluate(({stale,failed,held})=>{
  window.healthReadCalls=[];
  window.healthBusinessBefore=JSON.stringify([state.proposals,window.EventOperationsState.outbox,window.EventOperationsState.messages]);
  state.supabase.from=table=>({select:async()=>{
   window.healthReadCalls.push({kind:'table',name:table});
   if(held)await new Promise(resolve=>window.releaseHealth=resolve);
   return {error:null};
  }});
  state.supabase.functions.invoke=async(name,args)=>{window.healthReadCalls.push({kind:'function',name,args});return {data:{ok:true}};};
  state.supabase.rpc=async name=>{
   window.healthReadCalls.push({kind:'rpc',name});
   if(failed&&name==='get_event_channel_health')throw Error('Synthetic channel read failure');
   return {data:name==='get_event_channel_health'?[{provider:'zepto',enabled:false,account_configured:true,delivery_sync_ready:false}]:{
    state:'not_checked',runtime:{observed_at:new Date().toISOString(),
     mailbox:{state:'observed',enabled:true,last_success_at:new Date(Date.now()-(stale?4*86400000:0)).toISOString()},
     bridge:{state:'disabled',enabled:false,last_success_at:null,quarantined_total:0,quarantined_recent:0}}}};
  };
 },{stale,failed,held});
 await page.getByText('Saúde do sistema',{exact:true}).click();
}

for(const width of [320,390,1440])test(`quick health shows delivery and stale reply blockers without business writes at ${width}px`,async({page})=>{
 const errors=collectBrowserErrors(page);await page.setViewportSize({width,height:900});
 await openHealth(page,{stale:true});
 await page.getByRole('button',{name:'Verificar agora',exact:true}).click();
 const grid=page.locator('#systemHealthGrid');
 await expect(grid).toContainText('Consulta automática ainda não habilitada');
 await expect(grid).toContainText('Consulta antiga; atualização necessária');
 await expect(grid).toContainText('Saída pelo ZeptoMail configurada');
 await expect(grid).toContainText('Retornos do WhatsApp');
 await expect(page.locator('#systemHealthSummary')).not.toContainText('Tudo pronto');
 const evidence=await page.evaluate(()=>({calls:window.healthReadCalls,unchanged:window.healthBusinessBefore===JSON.stringify([state.proposals,window.EventOperationsState.outbox,window.EventOperationsState.messages])}));
 expect(evidence.unchanged).toBe(true);
 expect(evidence.calls.filter(c=>c.kind==='function')).toHaveLength(3);
 expect(evidence.calls.filter(c=>c.kind==='function').every(c=>c.args.body.dryRun===true)).toBe(true);
 expect(evidence.calls.filter(c=>c.kind==='rpc').map(c=>c.name).sort()).toEqual(['event_channel_diagnostics_status','get_event_channel_health']);
 await expectNoHorizontalOverflow(page);await expectNoBrowserErrors(errors);
});

test('quick health failure stays explicit while independent recent mailbox evidence survives',async({page})=>{
 await openHealth(page,{failed:true});await page.getByRole('button',{name:'Verificar agora',exact:true}).click();
 const grid=page.locator('#systemHealthGrid');
 await expect(grid).toContainText('Consulta não comprovada');
 await expect(grid).toContainText('Consulta autenticada recente');
 await expect(grid).not.toContainText('Synthetic channel read failure');
});

test('keyboard activation disables repeat health checks until the same run finishes',async({page})=>{
 await openHealth(page,{held:true});const button=page.getByRole('button',{name:'Verificar agora',exact:true});
 await button.focus();await button.press('Enter');await expect(button).toBeDisabled();
 await page.evaluate(()=>runSystemHealthCheck());
 expect(await page.evaluate(()=>window.healthReadCalls.filter(c=>c.kind==='table').length)).toBe(1);
 await page.evaluate(()=>window.releaseHealth());await expect(button).toBeEnabled();
 await expect(page.locator('#systemHealthGrid')).toContainText('Entrega de propostas por e-mail');
});
