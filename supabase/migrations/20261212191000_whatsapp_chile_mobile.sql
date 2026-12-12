-- Match the proposal sender for +56 9 followed by eight digits. No number is rewritten.
create or replace function event_private.whatsapp_canonical(destination text) returns boolean
language plpgsql immutable set search_path='' as $$
declare normalized text:=destination; local_number text; shorter text; area integer;
begin
 if destination is null or destination !~ '^[1-9][0-9]{10,14}$' or (length(destination)=11 and left(destination,1)<>'1' and left(destination,3)<>'569') then return false; end if;
 if left(destination,3)='521' and length(destination)=13 then normalized:='52'||substr(destination,4);
 elsif left(destination,2)='54' and length(destination)>=11 then
  local_number:=substr(destination,3); if left(local_number,1)='9' then local_number:=substr(local_number,2); end if;
  for area in 2..4 loop
   if length(local_number)>10 and substr(local_number,area+1,2)='15' then
    shorter:=left(local_number,area)||substr(local_number,area+3);
    if length(shorter) between 8 and 10 then local_number:=shorter;exit;end if;
   end if;
  end loop;
  normalized:='549'||local_number;
 elsif left(destination,2)='55' and length(destination)=12 then normalized:=left(destination,4)||'9'||substr(destination,5);
 end if;
 return destination=normalized;
end; $$;
revoke all on function event_private.whatsapp_canonical(text) from public,anon,authenticated,service_role;
