-- ============================================================================
-- ETAPA 18 · Cobrar un turno con PROPINA y/o cambiando el servicio en el momento
-- ----------------------------------------------------------------------------
-- Qué hace (no borra ni modifica datos existentes):
--   · Reemplaza la función cobrar_turno por una versión con 2 datos opcionales:
--       p_servicios: lista de servicios realmente hechos (si el cliente cambió de idea).
--                    Si no se manda, cobra los del turno como siempre.
--       p_propina:   monto de la propina (si no se manda, no hay propina).
--   · La propina queda como un ingreso "Propina" del turno, con el medio de pago elegido,
--     y el 100% va a la comisión del barbero (se le paga en la liquidación semanal).
--   · Se puede ejecutar más de una vez sin problema. Llamadas viejas cobrar_turno(turno, medio) siguen andando.
-- Ejecutar en Supabase → SQL Editor (después de las etapas anteriores).
-- ============================================================================
do $$ begin
  if to_regclass('public.turno_items') is null or to_regclass('public.ingresos') is null then
    raise exception 'Faltan las etapas anteriores (turno_items / ingresos). Ejecutalas primero.';
  end if;
end $$;

drop function if exists public.cobrar_turno(uuid, text);

create or replace function public.cobrar_turno(
  p_turno uuid, p_medio text default 'efectivo', p_servicios uuid[] default null, p_propina numeric default 0)
returns int language plpgsql security definer set search_path=public as $$
declare t public.turnos%rowtype; r record; n int:=0; v_prop numeric(12,2):=round(coalesce(p_propina,0),2);
        v_lista uuid[]; v_primero uuid;
begin
  if auth.uid() is null then raise exception 'Necesitás iniciar sesión'; end if;
  if v_prop<0 or v_prop>10000000 then raise exception 'La propina no es válida'; end if;
  select * into t from turnos where id=p_turno for update;
  if not found then raise exception 'Turno inexistente'; end if;
  if not es_dueno() and t.barbero_id is distinct from mi_barbero() then raise exception 'Este turno no es tuyo'; end if;
  if t.estado='atendido' then raise exception 'Este turno ya fue cobrado'; end if;
  if t.estado in ('cancelado','ausente') then raise exception 'El turno está %',t.estado; end if;
  if t.barbero_id is null then raise exception 'Asigná un barbero al turno antes de cobrar'; end if;

  if p_servicios is not null and cardinality(p_servicios)>0 then
    select array_agg(distinct x) into v_lista from unnest(p_servicios) x;
    if cardinality(v_lista)>8 then raise exception 'Demasiados servicios'; end if;
    if (select count(*) from servicios where id=any(v_lista) and activo)<>cardinality(v_lista) then raise exception 'Servicio inválido'; end if;
    delete from turno_items where turno_id=t.id;
    insert into turno_items(turno_id,servicio_id) select t.id,unnest(v_lista);
    v_primero:=v_lista[1];
  else
    select array_agg(i.servicio_id) into v_lista from (
      select i.servicio_id from turno_items i where i.turno_id=t.id union select t.servicio_id where t.servicio_id is not null) i;
  end if;

  for r in select s.id,s.nombre,s.precio from servicios s where s.id=any(coalesce(v_lista,'{}')) loop
    insert into ingresos(op_id,fecha,tipo,concepto,servicio_id,cantidad,precio_unit,barbero_id,comision_pct,cliente,cliente_id,turno_id,medio_pago)
    values(gen_random_uuid(),t.inicio::date,'servicio',r.nombre,r.id,1,r.precio,t.barbero_id,pct_comision(t.barbero_id,r.id,null),t.cliente,t.cliente_id,t.id,p_medio);
    n:=n+1;
  end loop;
  if n=0 then raise exception 'El turno no tiene servicios cargados'; end if;
  if v_prop>0 then
    insert into ingresos(op_id,fecha,tipo,concepto,servicio_id,cantidad,precio_unit,barbero_id,comision_pct,cliente,cliente_id,turno_id,medio_pago)
    values(gen_random_uuid(),t.inicio::date,'servicio','Propina',null,1,v_prop,t.barbero_id,100,t.cliente,t.cliente_id,t.id,p_medio);
  end if;
  perform set_config('app.cobrando','1',true);
  update turnos set estado='atendido', servicio_id=coalesce(v_primero,servicio_id) where id=t.id;
  return n;
end $$;

revoke execute on function public.cobrar_turno(uuid,text,uuid[],numeric) from public, anon;
grant execute on function public.cobrar_turno(uuid,text,uuid[],numeric) to authenticated, service_role;

select (select count(*) from pg_proc where proname='cobrar_turno' and pronargs=4) as funcion_nueva_1,
       (select count(*) from pg_proc where proname='cobrar_turno') as versiones_total_1;
