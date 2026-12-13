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
drop function event_private.channel_recorded(public.propostas);
drop function public.save_event_response_policy(integer,text,integer,integer,integer,integer);
-- Keep response_policy for a future reinstall.
