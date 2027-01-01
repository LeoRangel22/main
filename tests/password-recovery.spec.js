const {test,expect}=require('@playwright/test');

async function fixture(page,options={}) {
  await page.route('https://**',route=>route.abort());
  await page.route('**/vendor/supabase.js',route=>route.fulfill({contentType:'application/javascript',body:
    '('+function install(opts){
      const calls=window.recoveryCalls=[];
      const user={id:'synthetic-user',email:opts.unauthorized?'outside@example.test':'leorangel@gmail.com'};
      window.supabase={createClient:(url,key,config)=>{
        calls.push(['create',config?.auth]);
        return {auth:{
          getSession:async()=>({data:{session:null},error:null}),
          onAuthStateChange:()=>({data:{subscription:{unsubscribe(){}}}}),
          resetPasswordForEmail:async(email,options)=>{calls.push(['request',email,options]);return {error:opts.smtpFail?{status:500,message:'SMTP 535'}:null};},
          setSession:async(tokens)=>{calls.push(['session',tokens]);return opts.badSession?{error:{status:401},data:{}}:{data:{session:{user}},error:null};},
          getUser:async()=>{calls.push(['verify']);return {data:{user},error:null};},
          updateUser:async({password})=>{calls.push(['update',password]);return {error:opts.updateFail?{status:422}:null};},
          signOut:async(options)=>{calls.push(['signout',options]);return {error:null};},
        }};
      }};
    }.toString()+')('+JSON.stringify(options)+');'
  }));
}
const calls=page=>page.evaluate(()=>window.recoveryCalls);
const request=page=>page.getByRole('button',{name:'Enviar link de recuperação'});
const hash='#type=recovery&access_token=synthetic-access&refresh_token=synthetic-refresh';
test('forgot-password entry opens independent request form without sending automatically',async({page})=>{
  await fixture(page);
  await page.goto('/index.html');
  const link=page.getByRole('link',{name:'Esqueci minha senha'});
  await expect(link).toBeVisible();
  await expect(link).toHaveAttribute('href','./recuperar-senha.html');
  await link.click();
  await expect(page).toHaveURL(/\/recuperar-senha\.html$/);
  await expect(request(page)).toBeEnabled();
  await expect.poll(async()=>((await calls(page))||[]).map(x=>x[0])).toEqual(['create']);
  await page.getByLabel('E-mail da equipe').fill('outside@example.test');
  await request(page).click();
  await expect(page.getByRole('status')).toContainText('e-mail autorizado');
  expect((await calls(page)).map(x=>x[0])).toEqual(['create']);
  await page.getByLabel('E-mail da equipe').fill('LEORANGEL@gmail.com');
  await request(page).click();
  await expect(page.getByRole('status')).toContainText('Solicitação aceita');
  expect((await calls(page)).find(x=>x[0]==='request')).toEqual(['request','leorangel@gmail.com',{redirectTo:'https://leorangel22.github.io/main/recuperar-senha.html'}]);
  await expect(page.getByLabel('Nova senha',{exact:true})).toBeHidden();
});
test('SMTP rejection states link was not sent',async({page})=>{
  await fixture(page,{smtpFail:true});
  await page.goto('/recuperar-senha.html');
  await page.getByLabel('E-mail da equipe').fill('leorangel@gmail.com');
  await request(page).click();
  await expect(page.getByRole('status')).toContainText('não conseguiu enviar o link');
  await expect(request(page)).toBeEnabled();
  expect((await calls(page)).filter(x=>x[0]==='request')).toHaveLength(1);
});
test('root recovery fragment is routed away from dashboard and scrubbed; only verified session updates password',async({page})=>{
  await fixture(page);
  await page.goto('/index.html'+hash,{waitUntil:'commit'});
  await expect(page).toHaveURL(/\/recuperar-senha\.html$/);
  await expect(page.getByRole('heading',{name:'Definir nova senha'})).toBeVisible();
  expect((await calls(page))[0]).toEqual(['create',{persistSession:false,autoRefreshToken:false,detectSessionInUrl:false,flowType:'implicit',storageKey:'events-recovery-only-v1'}]);
  await expect(page.getByText('Conta: leorangel@gmail.com')).toBeVisible();
  await page.getByLabel('Nova senha',{exact:true}).fill('synthetic-password-123');
  await page.getByLabel('Confirme a nova senha').fill('different-password-123');
  await page.getByRole('button',{name:'Salvar nova senha'}).click();
  await expect(page.getByRole('status')).toContainText('confirme a mesma senha');
  expect((await calls(page)).filter(x=>x[0]==='update')).toHaveLength(0);
  await page.getByLabel('Confirme a nova senha').fill('synthetic-password-123');
  await page.getByRole('button',{name:'Salvar nova senha'}).click();
  await expect(page.getByRole('heading',{name:'Senha atualizada'})).toBeVisible();
  await expect(page.getByLabel('Nova senha',{exact:true})).toBeHidden();
  expect((await calls(page)).map(x=>x[0])).toEqual(['create','session','verify','verify','update','signout']);
  expect((await calls(page)).at(-1)).toEqual(['signout',{scope:'local'}]);
});
for(const [name,opts,fragment] of [
 ['malformed',{},'#type=recovery&access_token=only'],
 ['ordinary magic link',{},'#type=magiclink&access_token=one&refresh_token=two'],
 ['expired',{badSession:true},hash],
 ['provider-expired',{},'#error=access_denied&error_code=otp_expired'],
 ['unauthorized',{unauthorized:true},hash],
]){
 test(name+' callback cannot open password form',async({page})=>{
   await fixture(page,opts);
   await page.goto('/recuperar-senha.html'+fragment);
   await expect(page.getByRole('status')).toContainText('Link inválido ou expirado');
   await expect(request(page)).toBeVisible();
   await expect(page.getByLabel('Nova senha',{exact:true})).toBeHidden();
   expect((await calls(page)).some(x=>x[0]==='update')).toBe(false);
   if(name==='malformed'||name==='ordinary magic link') expect((await calls(page)).some(x=>x[0]==='session')).toBe(false);
   await expect(page).toHaveURL(/\/recuperar-senha\.html$/);
 });
}
test('password update rejected by provider never shows success',async({page})=>{
  await fixture(page,{updateFail:true});
  await page.goto('/recuperar-senha.html'+hash);
  await expect(page.getByRole('heading',{name:'Definir nova senha'})).toBeVisible();
  await page.getByLabel('Nova senha',{exact:true}).fill('synthetic-password-123');
  await page.getByLabel('Confirme a nova senha').fill('synthetic-password-123');
  await page.getByRole('button',{name:'Salvar nova senha'}).click();
  await expect(page.getByRole('status')).toContainText('Não foi possível alterar a senha');
  await expect(page.getByLabel('Nova senha',{exact:true})).toHaveValue('');
  await expect(page.getByRole('button',{name:'Salvar nova senha'})).toBeEnabled();
});
