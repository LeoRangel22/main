drop view public.event_commercial_stage;
drop function event_private.sale_rows();
drop function event_private.sale_stage(jsonb);
drop function public.approve_sale_exception(uuid,bigint,text);
-- Keep the private audit trail.
create or replace function event_private.dashboard_proposal(p public.propostas) returns jsonb
language sql immutable set search_path='' as $$
 select (to_jsonb(p)-'snapshot'-'cliente_solicitacao')||jsonb_build_object(
  '_dashboard_summary',true,
  'cliente_solicitacao',event_private.dashboard_compact(p.cliente_solicitacao),
  'snapshot',event_private.dashboard_compact(coalesce(p.snapshot,'{}'::jsonb)-array['prices','generalTerms','proposalText','privatizationRules','sourceOverrides','sendReviewApproval'])||jsonb_build_object('_dashboard_summary',true)
 );
$$;
revoke all on function event_private.dashboard_proposal(public.propostas) from public,anon,authenticated;
-- Restore the prior dashboard manifest before dropping the helper it used only in this migration.
create or replace function public.get_event_dashboard_manifest() returns jsonb
language plpgsql stable security definer set search_path='' as $$
declare kind text; relation regclass; descriptors jsonb; records jsonb='{}'::jsonb; views jsonb; summary jsonb; identity_column text;
begin
 perform event_private.require_team();
 for kind in select unnest(array['propostas','solicitacoes_cotacao','oportunidades','event_messages','event_outbox','event_reservations','event_commercial_policy','event_provider_events','active_event_handoffs','active_event_handoff_tasks','active_event_handoff_changes']) loop
  relation=event_private.dashboard_relation(kind);
  identity_column=case when kind in ('event_reservations','active_event_handoffs') then 'opportunity_id' else 'id' end;
  if kind='propostas' then
   select coalesce(jsonb_agg(jsonb_build_object('id',id,'version',revision::text) order by id),'[]'::jsonb) into descriptors from public.propostas;
  elsif kind in ('solicitacoes_cotacao','oportunidades') then
   execute format('select coalesce(jsonb_agg(jsonb_build_object(''id'',id,''version'',updated_at::text) order by id),''[]''::jsonb) from %s',relation) into descriptors;
  else
   execute format('select coalesce(jsonb_agg(jsonb_build_object(''id'',%1$I::text,''version'',md5(to_jsonb(r)::text)) order by %1$I),''[]''::jsonb) from %2$s r',identity_column,relation) into descriptors;
  end if;
  records=records||jsonb_build_object(kind,descriptors);
 end loop;
 select coalesce(jsonb_agg(jsonb_build_object('id',proposal_id,'version',md5(to_jsonb(a)::text)) order by proposal_id),'[]'::jsonb) into descriptors from public.get_event_discount_approvals() a;
 records=records||jsonb_build_object('event_discount_approvals',descriptors);
 select coalesce(jsonb_agg(to_jsonb(v) order by v.proposta_id),'[]'::jsonb) into views from (
  select proposta_id,count(*) as view_count,min(created_at) as first_view_at,max(created_at) as created_at from public.proposta_visualizacoes group by proposta_id
 ) v;
 with scoped as (
  select o.*,o.status in ('novo','em_cotacao','qualificado','lead_recebido','proposta_pronta','proposta_enviada','negociacao') and (o.data_evento is null or o.data_evento >= (now() at time zone 'America/Sao_Paulo')::date) as open_sale
  from public.oportunidades o where coalesce(o.motivo_perda,'') !~* 'teste'
 ), reply as (
  select event_private.dashboard_reply_hours(metadata->>'first_reply_sent_at',created_at) as hours from scoped
  where event_private.dashboard_reply_hours(metadata->>'first_reply_sent_at',created_at) is not null
 )
 select jsonb_build_object(
  'open',count(*) filter(where open_sale),
  'unassigned',count(*) filter(where open_sale and nullif(trim(responsavel_email),'') is null),
  'unplanned',count(*) filter(where open_sale and (nullif(trim(proxima_acao),'') is null or proxima_acao_em is null)),
  'overdue',count(*) filter(where open_sale and proxima_acao_em<now()),
  'won_30d',count(*) filter(where ganho_em>=now()-interval '30 days'),
  'lost_30d',count(*) filter(where perdido_em>=now()-interval '30 days'),
  'created_30d',count(*) filter(where created_at>=now()-interval '30 days'),
  'reply_samples',(select count(*) from reply),
  'reply_median_hours',(select percentile_cont(.5) within group(order by hours) from reply),
  'reply_p90_hours',(select percentile_cont(.9) within group(order by hours) from reply),
  'records',jsonb_build_object('proposals',(select count(*) from public.propostas),'requests',(select count(*) from public.solicitacoes_cotacao),'opportunities',(select count(*) from public.oportunidades))
 ) into summary from scoped;
 return jsonb_build_object('version',1,'generated_at',now(),'records',records,'views',views,'summary',summary,'channel_health',public.get_event_channel_health());
end; $$;
revoke all on function public.get_event_dashboard_manifest() from public,anon;
grant execute on function public.get_event_dashboard_manifest() to authenticated;
drop function event_private.channel_recorded(public.propostas);
drop function public.save_event_response_policy(integer,text,integer,integer,integer,integer);
-- Keep response_policy for a future reinstall.
