begin;
do $test$
begin
  assert not has_table_privilege('anon','public.event_rate_cards','SELECT');
  assert has_table_privilege('authenticated','public.event_rate_cards','SELECT');
  assert not has_table_privilege('authenticated','public.event_rate_cards','INSERT,UPDATE,DELETE,TRUNCATE');
  assert (select relrowsecurity from pg_class where oid='public.event_rate_cards'::regclass);
  assert exists(select 1 from pg_policies where tablename='event_rate_cards' and schemaname='public'
    and cmd='SELECT' and qual like '%is_team_member%');
end;
$test$;
insert into public.event_rate_cards(event_year,catalog,privatization,catalog_version,privatization_version)
values(2098,'[{"id":"fixture"}]','[{}, {}, {}, {}, {}, {}, {}]',1,1);
set local role authenticated;
select set_config('request.jwt.claims','{"role":"authenticated","email":"not-team@example.invalid"}',true);
do $test$ begin assert not exists(select 1 from public.event_rate_cards); end; $test$;
rollback;
