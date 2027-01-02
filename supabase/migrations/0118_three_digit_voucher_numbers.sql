begin;
-- Keep the full sequence once it exceeds 999; only the minimum padding changes.
do $$
declare definition text; old_padding text:='lpad(v_sequence,greatest(6,length(v_sequence)),''0'')';
begin
  definition:=pg_get_functiondef('public.finance_create_payment_voucher(jsonb,uuid,uuid)'::regprocedure);
  if position(old_padding in definition)=0 then raise exception 'Unexpected payment voucher number generator'; end if;
  execute replace(definition,old_padding,'lpad(v_sequence,greatest(3,length(v_sequence)),''0'')');
end;$$;
notify pgrst,'reload schema';
commit;
