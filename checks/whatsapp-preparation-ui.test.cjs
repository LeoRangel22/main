const {test} = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const source = fs.readFileSync(__dirname+'/../app.js','utf8');
const helpers = source.slice(source.indexOf('function whatsappPreparationExpiry('),source.indexOf('async function sendProposalWhatsAppViaZapi('));
const revisionGuard = source.slice(source.indexOf('function matchesReviewedProposalRevision('),source.indexOf('function confirmClientSend('));
const now = Date.parse('2026-12-24T15:00:00.000Z');
const expiry = new Date(now+3600000).toISOString();
const payload = {proposalId:'a0000000-0000-0000-0000-000000000001',reviewedRevision:4,approved:true,
  phone:'+55 (21) 99999-0000',message:'Mensagem sintética da proposta.',title:'Proposta comercial',proposalUrl:'https://example.invalid/proposta',reviewedResponseAt:null};
const fixture = (patch={}) => ({version:2,account:'bot:embaixada_urca',tenant:'embaixada_urca',id:'b0000000-0000-0000-0000-000000000001',
  contextId:payload.proposalId,revision:4,purpose:'event_proposal',destination:'5521999990000',body:payload.message,expiresAt:expiry,
  contentHash:'a'.repeat(64),reviewFingerprint:'b'.repeat(64),existingStatus:null,claimable:true,attempted:false,...patch});
function context(){
  const c = vm.createContext({Date:class extends Date {static now(){return now;}},getFunctionErrorMessage:async()=>''});
  vm.runInContext(helpers,c);
  vm.runInContext(revisionGuard,c);
  return c;
}

test('proposal review requires the exact positive persisted revision and the same editor record',()=>{
  const c=context(), id=payload.proposalId;
  assert.equal(c.matchesReviewedProposalRevision(id,{id,revision:1},{id,revision:1}),true);
  for(const revision of [undefined,null,0,-1,'invalid',1.5]){
    assert.equal(c.matchesReviewedProposalRevision(id,{id,revision},{id,revision}),false);
  }
  assert.equal(c.matchesReviewedProposalRevision(id,{id:'other',revision:1},{id,revision:1}),false);
  assert.equal(c.matchesReviewedProposalRevision(id,{id,revision:2},{id,revision:1}),false);
});

test('synthetic editor proposals include the same initial revision as the real non-null schema',()=>{
  const c=vm.createContext({createQaTimestamp:()=>expiry,createQaProposalSnapshot:()=>({totals:{subtotal:1,serviceFee:0,privatizationAmount:0,total:1}}),QA_USER_EMAIL:'qa@example.test'});
  vm.runInContext(source.slice(source.indexOf('function createQaProposal('),source.indexOf('function createQaRequest(')),c);
  assert.equal(c.createQaProposal({id:'synthetic'}).revision,1);
});

test('preparation expires within the transport limit and the current public link',()=>{
  const c=context();
  assert.equal(c.whatsappPreparationExpiry({public_token_expires_at:expiry}),expiry);
  assert.equal(c.whatsappPreparationExpiry({public_token_expires_at:new Date(now+48*3600000).toISOString()}),new Date(now+23*3600000).toISOString());
  assert.throws(()=>c.whatsappPreparationExpiry({public_token_expires_at:new Date(now).toISOString()}),/link venceu/);
});

test('the preparation request is read-only, bound to the reviewed revision and strips arbitrary fields from the result',async()=>{
  const c=context(), requests=[];
  const client={functions:{invoke:async (name,request)=>{requests.push([name,request.body]);return {data:{ok:true,mode:'preparation',preparation:fixture({unwanted:'discard'})}};}}};
  const result=await c.consultWhatsAppPreparation(client,payload,expiry,()=>true);
  assert.equal(requests.length,1);
  assert.equal(requests[0][0],'send-proposal-whatsapp');
  assert.deepEqual(JSON.parse(JSON.stringify(requests[0][1])),{...payload,prepare:true,preparationExpiresAt:expiry});
  assert.equal(result.attempted,false);
  assert.equal(result.unwanted,undefined);
});

test('recovering an existing plan rechecks its exact id, expiry and both hashes without a claim',async()=>{
  const c=context(), prior=fixture(), requests=[];
  const client={functions:{invoke:async (_name,{body})=>{requests.push(body);return {data:{ok:true,mode:'preparation',preparation:fixture()}};}}};
  const result=await c.consultWhatsAppPreparation(client,payload,expiry,()=>true,prior);
  assert.equal(result.id,prior.id);
  assert.equal(requests.length,1);
  assert.equal(requests[0].prepare,true);
  assert.deepEqual(JSON.parse(JSON.stringify(requests[0].preparation)),{id:prior.id,expiresAt:expiry,contentHash:prior.contentHash,reviewFingerprint:prior.reviewFingerprint});
  await assert.rejects(c.consultWhatsAppPreparation(client,payload,expiry,()=>true,fixture({contextId:'another'})),/não corresponde/);
  assert.equal(requests.length,1);
  client.functions.invoke=async()=>({data:{ok:true,mode:'preparation',preparation:fixture({contentHash:'c'.repeat(64)})}});
  await assert.rejects(c.consultWhatsAppPreparation(client,payload,expiry,()=>true,prior),/anterior mudou/);
});

test('a response from another contact, changed message, wrong revision, expired scope or unexpected attempt is never displayed as a valid plan',()=>{
  const c=context();
  for(const patch of [{destination:'5521999990001'},{body:'Outra mensagem'},{revision:5},{contextId:'another'},{tenant:'another'},
    {attempted:true},{expiresAt:new Date(now).toISOString()},{contentHash:'bad'},{existingStatus:'accepted'},{existingStatus:'uncertain'}]){
    assert.throws(()=>c.validatedWhatsAppPreparation(fixture(patch),payload,expiry),/não corresponde/);
  }
  const accepted=c.validatedWhatsAppPreparation(fixture({existingStatus:'accepted',claimable:false}),payload,expiry);
  assert.equal(accepted.claimable,false);
  assert.equal(accepted.existingStatus,'accepted');
});

test('changing session, proposal or customer response during the consultation discards the result',async()=>{
  const c=context();let current=true, calls=0;
  const client={functions:{invoke:async()=>{calls++;current=false;return {data:{ok:true,mode:'preparation',preparation:fixture()}};}}};
  await assert.rejects(c.consultWhatsAppPreparation(client,payload,expiry,()=>current),/sessão ou a resposta/);
  await assert.rejects(c.consultWhatsAppPreparation(client,payload,expiry,()=>current),/sessão ou a resposta/);
  assert.equal(calls,1);
});

test('the commercial send handler submits the exact selected plan only after the second explicit confirmation',async()=>{
  const dispatch=source.slice(source.indexOf('async function sendProposalWhatsAppViaZapi('),source.indexOf('async function sendProposalEmailViaZepto('));
  const run=async choice=>{
    const calls=[];
    const client={functions:{invoke:async (name,{body})=>{calls.push([name,body]);return {data:{ok:false,deliveryStatus:'paused',message:'Canal pausado'}};}}};
    const state={supabase:client,session:{user:{id:'team'}},activeProposalId:payload.proposalId,editorProposalBase:{id:payload.proposalId,revision:4},sendLocks:{}};
    const c=vm.createContext({state,fields:{clientPhone:{value:payload.phone}},Date:class extends Date{static now(){return now;}},
      remoteProposalApprovalEnabled:async()=>false,proposalDispatchGuard:()=>null,hasPendingProposalWrite:()=>false,hasUnsavedEditorChanges:()=>false,
      appendBotWhatsAppNotice:x=>x,getOpportunityForItem:()=>({ultima_resposta_cliente_em:null}),getSendReviewSignature:()=> 'version-review',
      confirmClientSend:async()=> 'prepare',reviewWhatsAppPreparation:async()=>choice,whatsappPreparationExpiry:()=>expiry,
      acquireProposalDispatch:()=>({}),releaseProposalDispatch:()=>{},createIntegrationLog:()=> 'local',updateIntegrationLog:()=>{},
      captureProposalSendEditor:()=>({}),reportProposalSendOutcome:async()=>false,showToast:()=>{},console:{warn:()=>{}}});
    vm.runInContext(revisionGuard,c);
    vm.runInContext(dispatch,c);
    const outcome=await c.sendProposalWhatsAppViaZapi({proposal:{id:payload.proposalId,revision:4,oportunidade_id:'opportunity'},proposalUrl:payload.proposalUrl,message:payload.message,title:payload.title});
    assert.equal(outcome,false); // provider mock paused; never accepted
    return calls;
  };
  assert.equal((await run(null)).length,0);
  const choice=fixture();
  const calls=await run(choice);
  assert.equal(calls.length,1);
  assert.equal(calls[0][0],'send-proposal-whatsapp');
  assert.deepEqual(JSON.parse(JSON.stringify(calls[0][1])),{...payload,preparation:choice});
});
