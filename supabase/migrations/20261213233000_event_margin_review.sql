-- Financial estimates apply only to the exact saved proposal revision.
create table event_private.quote_margin_reviews (
 proposal_id uuid not null, revision bigint not null,
 assumptions jsonb not null, result jsonb not null,
 reviewed_by uuid not null, reviewed_at timestamptz not null default now(),
 primary key(proposal_id,revision)
);
revoke all on event_private.quote_margin_reviews from public,anon,authenticated;
alter table event_private.quote_margin_reviews enable row level security;
create function public.event_quote_margin(target_proposal uuid, expected_revision bigint, assumptions jsonb default null)
returns jsonb language plpgsql security definer set search_path='' as $$
declare p public.propostas; r event_private.quote_margin_reviews; finance boolean;
 rev numeric; cost numeric; mc numeric; displaced numeric; pct numeric; band text; k text;
begin
 perform event_private.require_team();
 finance:=event_private.journey_financial_operator() is true;
 if assumptions is not null and not finance then raise insufficient_privilege; end if;
 select * into p from public.propostas where id=target_proposal and revision=expected_revision for share;
 if not found then raise exception 'Reabra a versão salva.'; end if;
 if assumptions is not null then
   if jsonb_typeof(assumptions)<>'object' or (select count(*) from jsonb_object_keys(assumptions))<>10 then
     raise exception 'Informe todas as premissas.'; end if;
   foreach k in array array['food','crew','extras','tax','hours','hourly','share','hall','floor','target'] loop
     if jsonb_typeof(assumptions->k) is distinct from 'number' or (assumptions->>k)::numeric not between 0 and
       (case when k in ('tax','share','hall','floor','target') then 100 else 100000000 end)
       then raise exception 'Premissa inválida.'; end if;
   end loop;
   rev:=round((p.total-p.taxa_servico)::numeric,2);
   if rev is null or rev<=0 or coalesce(p.convidados,0)<=0 or (assumptions->>'floor')::numeric>(assumptions->>'target')::numeric
     then raise exception 'Revise total, grupo e limites.'; end if;
   cost:=round(p.convidados*(assumptions->>'food')::numeric+(assumptions->>'crew')::numeric+(assumptions->>'extras')::numeric,2);
   mc:=rev-round(rev*(assumptions->>'tax')::numeric/100,2)-cost;
   displaced:=round((assumptions->>'hourly')::numeric*(assumptions->>'hours')::numeric*(assumptions->>'share')::numeric*(assumptions->>'hall')::numeric/10000,2);
   pct:=100*mc/rev;
   band:=case when mc<displaced or pct<(assumptions->>'floor')::numeric then 'Exige revisão do gestor'
       when pct<(assumptions->>'target')::numeric then 'Abaixo da meta' else 'Dentro da meta' end;
   insert into event_private.quote_margin_reviews(proposal_id,revision,assumptions,result,reviewed_by)
    values(p.id,p.revision,assumptions,jsonb_build_object('band',band,'contribution',mc,'percent',round(pct,1),
      'displaced',displaced,'incremental',mc-displaced),auth.uid())
    on conflict do nothing;
   if not found then raise exception 'Já existe uma avaliação desta revisão. Consulte o parecer salvo.'; end if;
 end if;
 select * into r from event_private.quote_margin_reviews f where f.proposal_id=p.id and f.revision=p.revision;
 if not found then return jsonb_build_object('band','Sem parecer financeiro'); end if;
 if not finance then return jsonb_build_object('band',r.result->>'band'); end if;
 return r.result||jsonb_build_object('assumptions',r.assumptions,'reviewed_at',r.reviewed_at);
end $$;
revoke all on function public.event_quote_margin(uuid,bigint,jsonb) from public,anon;
grant execute on function public.event_quote_margin(uuid,bigint,jsonb) to authenticated;
