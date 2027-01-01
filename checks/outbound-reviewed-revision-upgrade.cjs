// Runs only inside the disposable database harness.
// No provider calls: fixtures represent already-finalized historical attempts.
const assert = require('node:assert/strict');
module.exports = async function(c, sql, file, fixtureOwner) {
  await c.query('begin');
  try {
    const actor=(await fixtureOwner(c)).id;
    const opp=(await c.query("insert into public.oportunidades(cliente_nome,status) values('Outbound upgrade fixture','proposta_pronta') returning id")).rows[0].id;
    const proposal=(await c.query("insert into public.propostas(oportunidade_id,cliente_nome,status,publication_status,snapshot) values($1,'Outbound upgrade fixture','proposta_pronta','ready','{}') returning id,revision",[opp])).rows[0];
    const cases=[
      {key:'exact',attempts:1,recorded:null,recordBody:'Fixture exact',body:'Fixture exact',fingerprint:'a'.repeat(64),expected:proposal.revision},
      {key:'retry',attempts:2,recorded:null,recordBody:'Fixture retry',body:'Fixture retry',fingerprint:'a'.repeat(64),expected:null},
      {key:'body-mismatch',attempts:1,recorded:null,recordBody:'Other content',body:'Fixture mismatch',fingerprint:'a'.repeat(64),expected:null},
      {key:'known',attempts:1,recorded:proposal.revision,recordBody:'Fixture known',body:'Fixture known',fingerprint:'a'.repeat(64),expected:proposal.revision},
      {key:'missing-fingerprint',attempts:1,recorded:null,recordBody:'Fixture unknown',body:'Fixture unknown',fingerprint:null,expected:null}
    ];
    const ids=[];
    for (const x of cases) {
      const send=(await c.query(`insert into public.event_outbox(proposal_id,opportunity_id,fingerprint,channel,destination,body,status,attempts,approved_by,reviewed_revision,reviewed_fingerprint)
        values($1,$2,gen_random_uuid()::text,'email','fixture@example.test',$3,'failed',$4,$5,$6,$7) returning id`,[proposal.id,opp,x.body,x.attempts,actor,proposal.revision,x.fingerprint])).rows[0].id;
      const message=(await c.query(`insert into public.event_messages(opportunity_id,proposal_id,proposal_revision,channel,direction,source,body,created_by,delivery_status,external_id)
        values($1,$2,$3,'email','outbound','provider',$4,$5,'failed','send:'||$6::uuid::text) returning id`,[opp,proposal.id,x.recorded,x.recordBody,actor,send])).rows[0].id;
      ids.push(message);
    }
    const read=async()=> (await c.query("select * from public.event_messages where id=any($1::uuid[]) order by array_position($1::uuid[],id)",[ids])).rows;
    const before=await read();
    const identity=async()=> (await c.query("select oid::text,proowner::text,proacl::text from pg_proc where oid='public.finish_event_send(uuid,text,text,text)'::regprocedure")).rows[0];
    const priorIdentity=await identity();
    const other=async()=> (await c.query("select id,revision,snapshot,status,publication_status,sent_at from public.propostas where id=$1",[proposal.id])).rows[0];
    const priorProposal=await other();
    const ledger=async()=> (await c.query("select * from public.event_outbox where opportunity_id=$1 order by id",[opp])).rows;
    const priorLedger=await ledger();
    await c.query(sql(file));
    const expected=before.map((row,i)=>({...row,proposal_revision:cases[i].expected}));
    assert.deepEqual(await read(),expected,'Only exact, single-attempt missing revisions are filled');
    assert.deepEqual(await identity(),priorIdentity,'Existing RPC identity, owner and ACL preserved');
    assert.deepEqual(await other(),priorProposal,'Proposal unchanged');
    assert.deepEqual(await ledger(),priorLedger,'Send ledger unchanged');
    await c.query(sql(file));
    assert.deepEqual(await read(),expected,'Reapplication is idempotent');
    console.log('PASS outbound review upgrade preserves exact history, skips ambiguous attempts and preserves permissions');
  } finally { await c.query('rollback'); }
};
