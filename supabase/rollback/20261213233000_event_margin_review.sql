-- Preserve reviewed financial records while disabling reads and writes.
revoke execute on function public.event_quote_margin(uuid,bigint,jsonb) from authenticated;
