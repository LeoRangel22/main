-- No historical updates. Exceptions are private, scoped to one immutable revision.
create table if not exists event_private.sale_exceptions (
 proposal_id uuid not null, revision bigint not null,
 approved_by uuid not null, approved_at timestamptz not null default now(),
 reason text not null check(length(trim(reason))>0),
 primary key(proposal_id,revision)
);
revoke all on event_private.sale_exceptions from public,anon,authenticated;

create function public.approve_sale_exception(proposal uuid, expected_revision bigint, reason text)
returns void language plpgsql security definer set search_path='' as $$
begin
 perform event_private.require_team();
 if public.is_super_admin() is not true then raise insufficient_privilege; end if;
 perform 1 from public.propostas p where p.id=proposal and p.revision=expected_revision
 and p.is_current and p.publication_status<>'draft' and p.status not in ('cancelado','perdido')
 and p.cliente_resposta='confirmar' and p.cliente_resposta_em<=now()
 and (p.sent_at is null or p.cliente_resposta_em>=p.sent_at) for update;
 if not found then raise exception 'Versão ou aceite inválido'; end if;
 insert into event_private.sale_exceptions values(proposal,expected_revision,auth.uid(),now(),reason);
end; $$;
revoke all on function public.approve_sale_exception from public,anon;
grant execute on function public.approve_sale_exception to authenticated;

create function event_private.sale_stage(e jsonb) returns text
language sql immutable set search_path='' as $$
select case
 when e->>'status' in ('cancelado','perdido') then 'perdida'
 when e->>'status'='sem_retorno' then 'sem_retorno'
 when e->>'draft' is distinct from 'true' and (e->>'audited'='true' or e->>'exception'='true') then 'ganha'
 when e->>'past'='true' then 'desfecho_a_apurar'
 when e->>'kind'='request' then 'entrada'
 when e->>'draft'='true' then case when e->>'revisionDraft'='true' then 'negociacao' else 'preparacao' end
 when e->>'accepted'='true' then 'aprovada'
 when e->>'negotiating'='true' then 'negociacao'
 when e->>'sent'='true' then 'enviada'
 else 'preparacao' end;
$$;
revoke all on function event_private.sale_stage from public,anon,authenticated;

create function event_private.channel_recorded(p public.propostas) returns boolean
language sql stable set search_path='' as $$
 select exists(select from public.event_messages m where m.proposal_id=p.id and m.direction='outbound'
 and m.channel in ('phone','email','whatsapp','link') and m.delivery_status in ('accepted','delivered','read','manual_sent'))
 or exists(select from jsonb_array_elements(case when jsonb_typeof(p.snapshot->'commercialHistory')='array'
 then p.snapshot->'commercialHistory' else '[]'::jsonb end) h
 where h->>'type' in ('whatsapp_envio','email_envio') or (h->>'type'='envio'
 and concat(h->>'channel',h->>'detail',h->>'title') ~* 'whatsapp|e-mail|email|telefone'));
$$;
revoke all on function event_private.channel_recorded from public,anon,authenticated;

create or replace function event_private.dashboard_proposal(p public.propostas) returns jsonb
language sql stable set search_path='' as $$
 select (to_jsonb(p)-'snapshot'-'cliente_solicitacao')||jsonb_build_object(
  '_dashboard_summary',true,
  'views_24h',(select count(*) from public.proposta_visualizacoes v where v.proposta_id=p.id and v.created_at between now()-interval '24 hours' and now()),
  'channel_recorded',event_private.channel_recorded(p),
  'signal_audited',event_private.audited_payment(p),
  'manager_exception',exists(select from event_private.sale_exceptions x where x.proposal_id=p.id and x.revision=p.revision),
  'cliente_solicitacao',event_private.dashboard_compact(p.cliente_solicitacao),
  'snapshot',event_private.dashboard_compact(coalesce(p.snapshot,'{}'::jsonb)-array['prices','generalTerms','proposalText','privatizationRules','sourceOverrides','sendReviewApproval'])||jsonb_build_object('_dashboard_summary',true)
 );
$$;

create function event_private.sale_rows() returns table(opportunity_id uuid,proposal_id uuid,stage text)
language plpgsql stable security definer set search_path='' as $$
begin
 perform event_private.require_team();
 return query
 select o.id,p.id,event_private.sale_stage(jsonb_build_object(
 'status',coalesce(p.status,o.status),
 'kind',case when p.id is null and s.id is not null then 'request' else 'proposal' end,
 'draft',p.publication_status='draft','revisionDraft',p.versao>1,
 'audited',p.is_current and event_private.audited_payment(p),
 'exception',p.is_current and exists(select from event_private.sale_exceptions x where x.proposal_id=p.id and x.revision=p.revision),
 'past',coalesce(p.data_evento,o.data_evento)<(now() at time zone 'America/Sao_Paulo')::date,
 'accepted',p.is_current and p.cliente_resposta='confirmar' and p.cliente_resposta_em<=now() and (p.sent_at is null or p.cliente_resposta_em>=p.sent_at),
 'sent',p.is_current and p.sent_at<=now() and event_private.channel_recorded(p),
 'negotiating',(draft.id is not null and p.id=live.id and p.status not in ('confirmado','pagamento_final','planejamento','evento_proximo','pos_venda'))
 or coalesce(p.cliente_resposta,p.snapshot#>>'{clienteResposta,acao}') not in ('','confirmar')
 or (m.direction='inbound' and (p.sent_at is null or m.occurred_at>=p.sent_at))
 or (p.status='negociacao' and h.entry->>'type'='etapa'
 and coalesce(h.entry->>'toStatus'='negociacao',h.entry->>'detail' ~* '→\s*Em negociação\.?$')
 and case when pg_catalog.pg_input_is_valid(h.entry->>'at','timestamp with time zone')
 then (h.entry->>'at')::timestamptz between coalesce(p.sent_at,'-infinity') and now() else false end)
 ))
 from public.oportunidades o
 left join lateral (select a.* from public.propostas a where a.oportunidade_id=o.id
 and a.publication_status is distinct from 'draft' order by a.is_current desc,a.updated_at desc,a.versao desc limit 1) live on true
 left join lateral (select d.* from public.propostas d where d.oportunidade_id=o.id
 and d.publication_status='draft' order by d.updated_at desc,d.versao desc limit 1) draft on true
 left join public.propostas p on p.id=case
   when draft.id is null then live.id
   when live.id is null then draft.id
   when live.journey_booked_locked or live.status in ('confirmado','pagamento_final','planejamento','evento_proximo','pos_venda')
     or draft.snapshot->>'amendmentOf' is not null then live.id
   when live.status in ('proposta_enviada','negociacao') and nullif(coalesce(live.cliente_resposta,live.snapshot#>>'{clienteResposta,acao}'),'') is not null
     and (coalesce(live.cliente_resposta,live.snapshot#>>'{clienteResposta,acao}') in ('confirmar','cancelar')
       or live.cliente_resposta_em is null or live.cliente_resposta_em>draft.created_at) then live.id
   else draft.id end
 left join lateral (select r.id from public.solicitacoes_cotacao r where r.oportunidade_id=o.id limit 1) s on true
 left join lateral (select b.direction,b.occurred_at from public.event_messages b
 where b.opportunity_id=o.id and b.direction in ('inbound','outbound') and b.occurred_at<=now()
 and b.source in ('manual','public','provider') and b.channel in ('email','whatsapp','phone','link')
 and trim(b.body)<>'' and (b.direction='inbound' or b.delivery_status in ('accepted','delivered','read','manual_sent','uncertain','sending'))
 order by b.occurred_at desc,b.direction desc limit 1) m on true
 left join lateral (select entry from jsonb_array_elements(case when jsonb_typeof(p.snapshot->'commercialHistory')='array'
 then p.snapshot->'commercialHistory' else '[]'::jsonb end) entry
 where entry->>'type' in ('etapa','envio','email_envio','whatsapp_envio') limit 1) h on true
 where p.id is not null or s.id is not null;
end; $$;
revoke all on function event_private.sale_rows from public,anon;
grant execute on function event_private.sale_rows to authenticated;
create view public.event_commercial_stage with (security_invoker=true) as select * from event_private.sale_rows();
revoke all on public.event_commercial_stage from public,anon;
grant select on public.event_commercial_stage to authenticated;

alter table public.event_commercial_policy add column if not exists response_policy jsonb;
create function public.save_event_response_policy(target_capacity integer,owner_email text,opening integer,closing integer,warning integer,deadline integer)
returns jsonb language plpgsql security definer set search_path='' as $$
begin
 perform event_private.require_team();
 if public.is_super_admin() is not true then raise insufficient_privilege; end if;
 if (opening between 0 and 23 and closing between 1 and 24 and opening<closing and warning>0 and deadline>warning and deadline<=1440) is not true
 then raise exception 'Confira o intervalo de atendimento, o alerta e o prazo'; end if;
 perform public.save_event_commercial_policy(target_capacity,owner_email);
 update public.event_commercial_policy set response_policy=jsonb_build_object('open',opening,'close',closing,'warningMinutes',warning,'replyMinutes',deadline) where id;
 return (select to_jsonb(p) from public.event_commercial_policy p where id);
end; $$;
revoke all on function public.save_event_response_policy from public,anon;
grant execute on function public.save_event_response_policy to authenticated;
