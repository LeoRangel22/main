-- Run after oportunidades_default_next_action. Never sweep historical plans.
create function event_private.guard_default_followup()
returns trigger language plpgsql set search_path='' as $$
declare starts_at timestamptz;
begin
  if new.status not in ('lead_recebido','proposta_pronta','proposta_enviada','negociacao')
     or new.metadata->>'next_action_source' is distinct from 'default'
     or new.proxima_acao_em is null or new.data_evento is null then
    return new;
  end if;
  if tg_op='UPDATE' and new.status is not distinct from old.status
    and new.data_evento is not distinct from old.data_evento
    and new.horario_evento is not distinct from old.horario_evento
    and new.proxima_acao_em is not distinct from old.proxima_acao_em then
    return new;
  end if;
  starts_at := (new.data_evento + coalesce(new.horario_evento,time '23:59')) at time zone 'America/Sao_Paulo';
  if new.proxima_acao_em >= starts_at then
    new.proxima_acao_em := now();
    new.proxima_acao := case when starts_at <= now() then 'Apurar desfecho antes de contatar'
      else 'Conferir agenda e antecipar retorno' end;
  end if;
  return new;
end $$;
revoke all on function event_private.guard_default_followup() from public,anon,authenticated;
create trigger zz_guard_default_followup before insert or update on public.oportunidades
for each row execute function event_private.guard_default_followup();
