const assert=require('node:assert/strict');
const {CommercialStage}=require('../commercial-rules.js');
module.exports=async function(c,fixtureOwner,sql){
 const now=Date.parse('2026-12-12T12:00Z');
 const sentAt='2026-11-01T12:00Z';
 const cases=[
  [{kind:'request'},{kind:'request'}],
  [{status:'qualificado'},{}],
  [{status:'rascunho'},{}],
  [{sentAt},{sent:true}],
  [{sentAt,clientResponse:'alteracao'},{sent:true,negotiating:true}],
  [{clientResponse:'confirmar',clientResponseAt:sentAt},{accepted:true}],
  [{status:'confirmado',hasSignalProof:true},{}],
  [{status:'confirmado',auditedSignal:true},{audited:true}],
  [{approvedException:true},{exception:true}],
  [{isDraft:true,version:2,auditedSignal:true},{draft:true,revisionDraft:true,audited:true}],
  [{date:'2026-12-01'},{past:true}],
  [{status:'cancelado'},{status:'cancelado'}],
 ];
 for(const [row,evidence] of cases){
   const result=await c.query('select event_private.sale_stage($1::jsonb) as stage',[evidence]);
   assert.equal(result.rows[0].stage,CommercialStage.of(row,null,now).stage);
 }
 assert.equal((await c.query("select has_table_privilege('anon','public.event_commercial_stage','SELECT') allowed")).rows[0].allowed,false);
 await c.query('begin');
 try {
  const owner=await fixtureOwner(c);
  const claims=JSON.stringify({sub:owner.id,email:owner.email,role:'authenticated'});
  await c.query("select set_config('request.jwt.claims',$1,true)",[claims]);
  const id=(await c.query("insert into public.oportunidades(cliente_nome,status,data_evento) values('Stage fixture','proposta_enviada',current_date+20) returning id")).rows[0].id;
  const proposal=(await c.query(`insert into public.propostas(oportunidade_id,cliente_nome,status,publication_status,data_evento,sent_at,snapshot)
    values($1,'Stage fixture','proposta_enviada','sent',current_date+20,now(),'{"commercialHistory":[{"type":"envio","detail":"Canal: Outro. Confirmado pela equipe."}]}') returning id,revision`,[id])).rows[0];
  const manifestVersion=async()=>{const m=(await c.query('select public.get_event_dashboard_manifest() as data')).rows[0].data;return m.records.propostas.find(r=>r.id===proposal.id).version;};
  const beforeView=await manifestVersion();
  await c.query("insert into public.proposta_visualizacoes(proposta_id,public_token,user_agent) values($1,gen_random_uuid(),'fixture')",[proposal.id]);
  const afterView=await manifestVersion();assert.notEqual(afterView,beforeView,'recent proposal views invalidate dashboard row cache');
  await c.query('set local role authenticated');
  const view=await c.query('select stage from public.event_commercial_stage where opportunity_id=$1',[id]);
  assert.deepEqual(view.rows,[{stage:CommercialStage.of({sentAt,channelRecorded:true},null,now).stage}]);
  await c.query("reset role");
  await c.query("insert into event_private.sale_exceptions(proposal_id,revision,approved_by,reason) values($1,$2,$3,'fixture exception')",[proposal.id,proposal.revision,owner.id]);
  const afterException=await manifestVersion();assert.notEqual(afterException,afterView,'manager exceptions invalidate dashboard row cache');
  await c.query(sql('supabase/rollback/20261213030000_commercial_stage.sql'));
  await c.query('select public.get_event_dashboard_manifest()');
  await c.query(sql('supabase/migrations/20261213030000_commercial_stage.sql'));
  await c.query("select set_config('request.jwt.claims','{}',true)");
  await assert.rejects(c.query('select * from public.event_commercial_stage'),/Acesso exclusivo/);
 } finally {await c.query('rollback');}
 console.log('PASS commercial stage parity, restricted view');
};
