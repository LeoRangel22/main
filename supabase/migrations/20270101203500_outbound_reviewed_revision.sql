-- Preserve the reviewed attempt revision in the outbound history, even when
-- finalizing the send increments the proposal revision. Existing RPC signature,
-- ownership, permissions, locking order, transport and receipt behavior remain.
create or replace function public.finish_event_send(send_id uuid,send_status text,external_message_id text default null,error_detail text default null) returns void language plpgsql security definer set search_path='' as $$
declare b public.event_outbox;
begin
  if send_status not in ('accepted','failed','uncertain','paused') then raise exception 'Estado de envio inválido'; end if;
  select * into b from public.event_outbox where id=send_id;
  if b.id is null then return; end if;
  perform 1 from public.propostas where id=b.proposal_id for update;
  perform 1 from public.oportunidades where id=b.opportunity_id for update;
  -- A last-moment pause is valid only for an unattempted claim. A receipt racing
  -- this finalization wins; never erase its provider/delivery evidence.
  if send_status='paused' then
    if external_message_id is not null then raise exception 'Pausa não admite identificação do provedor'; end if;
    update public.event_outbox set status='paused',detail=left(error_detail,1000),updated_at=now()
      where id=send_id and status='sending' and provider_id is null and provider_reference is null and delivery_status is null and engagement is null and delivery_updated_at is null and delivery_checked_at is null;
    return;
  end if;
  update public.event_outbox set status=send_status,provider_id=external_message_id,detail=left(error_detail,1000),updated_at=now() where id=send_id and status='sending' returning * into b;
  if b.id is null then return; end if;
  if b.opportunity_id is not null then
    insert into public.event_messages(opportunity_id,proposal_id,proposal_revision,channel,direction,source,body,created_by,delivery_status,external_id)
      values(b.opportunity_id,b.proposal_id,b.reviewed_revision,b.channel,'outbound','provider',left(b.body,6000),b.approved_by,send_status,'send:'||b.id::text) on conflict(channel,external_id) where external_id is not null do nothing;
    update public.event_messages set body=left(b.body,6000),delivery_status=send_status,occurred_at=now(),proposal_revision=b.reviewed_revision
      where channel=b.channel and external_id='send:'||b.id::text and proposal_id=b.proposal_id
        and opportunity_id=b.opportunity_id and direction='outbound' and source='provider';
    if not found then raise exception 'Vínculo do histórico de envio inconsistente'; end if;
    if send_status='accepted' then
      update public.propostas set snapshot=case when nullif(snapshot#>>'{event,signalDeadlineAt}','') is null then jsonb_set(coalesce(snapshot,'{}'),'{event}',coalesce(snapshot->'event','{}')||jsonb_build_object('signalDeadlineAt',now()+make_interval(hours=>coalesce((snapshot#>>'{event,signalDeadlineHours}')::integer,48)))) else snapshot end,publication_status='sent',sent_at=coalesce(sent_at,now()),status=case when status='proposta_pronta' then 'proposta_enviada' else status end where id=b.proposal_id;
      update public.oportunidades set ultimo_contato_em=now(),metadata=coalesce(metadata,'{}')||case when metadata->>'first_reply_sent_at' is null then jsonb_build_object('first_reply_sent_at',now(),'first_reply_channel',b.channel,'first_reply_source','provider_accepted') else '{}'::jsonb end where id=b.opportunity_id;
    end if;
  end if;
end; $$;

-- Recover only a missing field when the original single-attempt ledger and
-- outbound row agree on all identities, author and exact recorded content.
-- Do not associate inbound messages, ambiguous retry history or overwrite a
-- recorded revision. No transport, new records, or commercial status changes.
update public.event_messages m
set proposal_revision=o.reviewed_revision
from public.event_outbox o
where m.external_id='send:'||o.id::text
  and m.channel=o.channel
  and m.proposal_id=o.proposal_id
  and m.opportunity_id=o.opportunity_id
  and m.direction='outbound'
  and m.source='provider'
  and m.proposal_revision is null
  and o.reviewed_revision>0
  and o.reviewed_fingerprint is not null
  and o.attempts=1
  and o.status in ('accepted','failed','uncertain')
  and m.body=left(o.body,6000)
  and m.created_by is not distinct from o.approved_by;
