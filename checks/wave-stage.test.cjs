const {test}=require('node:test');
const assert=require('node:assert/strict');
const {CommercialStage,normalizeProposalStatus}=require('../commercial-rules.js');
const now=Date.parse('2026-12-12T15:00Z');
const stage=item=>CommercialStage.of(item,null,now);
test('Aprovação datada, versão vigente e confirmação financeira são independentes',()=>{
 const sent={kind:'proposal',status:'proposta_enviada',sentAt:'2026-12-11T09:00Z',channelRecorded:true};
 const accepted={...sent,clientResponse:'confirmar',clientResponseAt:'2026-12-11T12:00Z'};
 assert.equal(stage({...accepted,clientResponseAt:null}).stage,'enviada');
 assert.equal(stage({...accepted,clientResponseAt:'2026-12-10'}).stage,'enviada');
 assert.equal(stage({...accepted,hasSignalProof:true}).stage,'aprovada');
 assert.ok(stage({...accepted,hasSignalProof:true}).flags.includes('sinal_em_conferencia'));
 assert.equal(stage({...accepted,auditedSignal:true}).stage,'ganha');
 assert.equal(stage({...accepted,approvedException:true}).stage,'ganha');
 assert.notEqual(stage({...accepted,auditedSignal:true,isCurrentVersion:false}).stage,'ganha');
 assert.equal(stage({...sent,channelRecorded:false}).stage,'preparacao');
 assert.equal(stage({...sent,status:'confirmado'}).stage,'enviada');
 assert.ok(stage({...sent,status:'confirmado'}).flags.includes('a_conferir'));
});
test('Legados sem envio exigem conferência',()=>{
 for (const status of ['rascunho','qualificado']){
   assert.notEqual(normalizeProposalStatus(status),'proposta_enviada');
   assert.equal(stage({status}).stage,'preparacao');
   assert.ok(stage({status}).flags.includes('a_conferir'));
 }
});
