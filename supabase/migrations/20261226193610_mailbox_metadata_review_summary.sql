-- Read-only aggregate; preserves the existing private snapshot identity and ACL.
CREATE OR REPLACE FUNCTION event_private.channel_diagnostics_snapshot()
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare batch event_private.channel_diagnostic_batch; b event_private.bot_bridge_state; m event_private.mailbox_sync_state; mailbox_channel event_private.channel_credentials;
 c event_private.channel_credentials; counts record; runtime jsonb; result jsonb;
 review_summary jsonb; review_since timestamptz;
begin
 select * into b from event_private.bot_bridge_state where singleton;
 select * into m from event_private.mailbox_sync_state where singleton;
 select * into c from event_private.channel_credentials where provider='zapi';
 select * into mailbox_channel from event_private.channel_credentials where provider='mailbox';
 select count(*) total,count(*) filter(where recorded_at>now()-interval '7 days') recent,max(recorded_at) latest
  into counts from event_private.bot_bridge_quarantine;
 -- Aggregate only the two metadata-only outcomes, within the current normal capture.
 -- This is not a list of client replies and does not admit or replay any historical message.
 if m.enabled and mailbox_channel.enabled and m.capture_mode='continuous' and
    m.account_id is not null and m.mailbox is not null and m.mailbox=mailbox_channel.expected_account and
    m.activated_at_ms is not null and m.activated_at_ms>0 then
  select greatest(to_timestamp(m.activated_at_ms/1000.0),v.started_at) into review_since
   from event_private.mailbox_continuous_control v
   where v.singleton and v.enabled and not v.test_only and v.account_id=m.account_id
    and v.started_at is not null and v.expires_at is null;
  if review_since<=now() then
   select jsonb_build_object('since',review_since,'total',count(*),
    'recent',count(*) filter(where r.recorded_at>=now()-interval '7 days'))
    into review_summary
    from event_private.mailbox_bound_receipts r
    where r.account_id=m.account_id and r.recorded_at>=review_since and r.recorded_at<=now()
     and r.state='review_required' and r.reason in ('no_thread','unmatched_thread')
     and r.send_id is null and r.message_id is null and r.body_sha256 is null;
  end if;
 end if;
 runtime:=jsonb_build_object('observed_at',now(),'bridge',jsonb_build_object(
  'state',case when b.singleton is null or c.provider is null then 'unknown' when not b.enabled or not c.enabled then 'disabled'
   when b.scope_id is null or c.expected_account is distinct from 'bot:embaixada_urca' then 'blocked' when b.last_success_at is null then 'not_observed'
   when b.last_success_at<now()-interval '15 minutes' then 'stale' when counts.recent>0 then 'degraded' else 'observed' end,
  'enabled',b.enabled and c.enabled,'scope_configured',b.scope_id is not null,'last_success_at',b.last_success_at,
  'quarantined_total',counts.total,'quarantined_recent',counts.recent,'last_quarantined_at',counts.latest),
  'mailbox',jsonb_build_object('state',case when m.singleton is null or mailbox_channel.provider is null then 'unknown' when not m.enabled or not mailbox_channel.enabled then 'disabled'
   when m.mailbox is null or m.mailbox is distinct from mailbox_channel.expected_account then 'blocked'
   when m.last_success_at is null then 'not_observed' when m.last_success_at<now()-interval '15 minutes' then 'stale' else 'observed' end,
   'enabled',m.enabled and mailbox_channel.enabled,'last_success_at',m.last_success_at,'metadata_review',review_summary));
 select * into batch from event_private.channel_diagnostic_batch where singleton;
 if not found then return jsonb_build_object('state','not_checked','runtime',runtime); end if;
 result:=jsonb_build_object('id',batch.id,'requested_at',batch.requested_at,'stale',batch.requested_at<now()-interval '15 minutes',
  'bridge',event_private.channel_probe_response(batch.bridge_request,batch.requested_at),
  'delivery',event_private.channel_probe_response(batch.delivery_request,batch.requested_at));
 return result||jsonb_build_object('runtime',runtime);
end; $function$
;
