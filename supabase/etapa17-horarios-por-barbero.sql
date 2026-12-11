-- =====================================================================
-- BARBER HOOD MANAGER · ETAPA 17 · Horario y días de trabajo POR BARBERO — PROPUESTA, NO EJECUTADA
-- Aditivo y re-ejecutable. No modifica ni borra datos existentes.
--
-- REQUISITO: haber ejecutado antes etapa16-negocio.sql (esta public_info incluye los datos del negocio).
--
-- Cómo funciona:
--   * Hoy hay UN horario para toda la barbería (tabla "horarios"). Eso NO cambia: sigue siendo el horario general.
--   * Cada barbero puede tener, además, un HORARIO PROPIO. Si se activa ("horario_propio"), ese barbero atiende
--     SOLO en los días y tramos que se carguen para él (un día sin tramos = ese día no trabaja).
--     Si no se activa, atiende en el horario general, igual que hasta ahora.
--
-- Qué agrega / cambia:
--   1. barberos.horario_propio (falso por defecto: todo sigue igual hasta que el dueño lo active).
--   2. Tabla horarios_barbero (barbero, día 0=domingo…6=sábado, desde, hasta). Todos con sesión la leen; solo el dueño escribe.
--   3. guardar_horarios_barbero(barbero, propio, tramos): solo el dueño; reemplaza los tramos de ese barbero.
--   4. public_info() devuelve también 'horarios_barbero' y si cada barbero tiene horario propio (la página de reservas
--      muestra solo los horarios de cada uno).
--   5. reservar_publico(): la misma función de siempre; lo ÚNICO que cambia es que el horario permitido es el propio
--      del barbero si lo tiene, y el general si no. La base valida igual aunque alguien intente saltearse la página.
--
-- VOLVER ATRÁS: desactivar "horario propio" de cada barbero en Ajustes (vuelven al horario general).
-- =====================================================================
do $$ begin
  if to_regclass('public.negocio') is null then raise exception 'Ejecutá primero supabase/etapa16-negocio.sql'; end if;
end $$;

-- 1. Marca de horario propio
alter table public.barberos add column if not exists horario_propio boolean not null default false;

-- 2. Horarios por barbero
create table if not exists public.horarios_barbero (
  id         uuid primary key default gen_random_uuid(),
  barbero_id uuid not null references public.barberos(id) on delete cascade,
  dia        smallint not null check (dia between 0 and 6),
  desde      time not null,
  hasta      time not null,
  check (hasta > desde)
);
create index if not exists i_horarios_barbero on public.horarios_barbero(barbero_id);
alter table public.horarios_barbero enable row level security;
drop policy if exists leer on public.horarios_barbero;
drop policy if exists escribir on public.horarios_barbero;
create policy leer     on public.horarios_barbero for select to authenticated using (true);
create policy escribir on public.horarios_barbero for all    to authenticated using (public.es_dueno()) with check (public.es_dueno());
revoke all on public.horarios_barbero from anon;
grant select, insert, update, delete on public.horarios_barbero to authenticated;

-- 3. Guardar el horario de un barbero (todo o nada)
create or replace function public.guardar_horarios_barbero(p_barbero uuid, p_propio boolean, p jsonb)
returns void language plpgsql security definer set search_path = public as $$
begin
  if not es_dueno() then raise exception 'Solo el dueño'; end if;
  if not exists (select 1 from barberos where id = p_barbero) then raise exception 'Barbero inexistente'; end if;
  if p is null or jsonb_typeof(p) <> 'array' or jsonb_array_length(p) > 70 then raise exception 'Horarios inválidos'; end if;
  delete from horarios_barbero where barbero_id = p_barbero;
  insert into horarios_barbero (barbero_id, dia, desde, hasta)
    select p_barbero, (x->>'dia')::smallint, (x->>'desde')::time, (x->>'hasta')::time from jsonb_array_elements(p) x;
  update barberos set horario_propio = coalesce(p_propio, false) where id = p_barbero;
end $$;
revoke execute on function public.guardar_horarios_barbero(uuid, boolean, jsonb) from public, anon;
grant execute on function public.guardar_horarios_barbero(uuid, boolean, jsonb) to authenticated, service_role;

-- Datos en vivo
do $$ begin
  begin execute 'alter publication supabase_realtime add table public.horarios_barbero'; exception when others then null; end;
end $$;

-- 4. public_info: la de siempre + horarios de cada barbero
create or replace function public.public_info() returns jsonb language sql stable security definer set search_path = public as $$
select jsonb_build_object(
  'barberos',(select coalesce(jsonb_agg(jsonb_build_object('id',id,'nombre',nombre,'slot_min',slot_min,'foto',foto,'propio',horario_propio)),'[]'::jsonb) from barberos where activo),
  'servicios',(select coalesce(jsonb_agg(jsonb_build_object('id',id,'nombre',nombre,'precio',precio,'dur',duracion_min)),'[]'::jsonb) from servicios where activo),
  'horarios',(select coalesce(jsonb_agg(jsonb_build_object('dia',dia,'desde',desde,'hasta',hasta)),'[]'::jsonb) from horarios),
  'horarios_barbero',(select coalesce(jsonb_agg(jsonb_build_object('b',h.barbero_id,'dia',h.dia,'desde',h.desde,'hasta',h.hasta)),'[]'::jsonb)
                      from horarios_barbero h join barberos b on b.id = h.barbero_id where b.activo and b.horario_propio),
  'ocupados',(select coalesce(jsonb_agg(jsonb_build_object('b',barbero_id,'i',inicio,'f',fin)),'[]'::jsonb) from turnos
              where estado in ('pendiente','confirmado','atendido')
                and inicio>=((now() at time zone 'America/Argentina/Salta')-interval '1 day')
                and inicio<((now() at time zone 'America/Argentina/Salta')+interval '61 days')),
  'negocio',(select jsonb_build_object('direccion',direccion,'maps_url',maps_url,'resena_url',resena_url) from negocio where id = 1))
$$;
grant execute on function public.public_info() to anon;

-- 5. reservar_publico: igual que antes; el horario permitido es el propio del barbero (si lo tiene) o el general
create or replace function public.reservar_publico(p_nombre text, p_tel text, p_inicio timestamp, p_barbero uuid, p_servicios uuid[], p_notas text default null)
returns uuid language plpgsql security definer set search_path = public as $$
declare v_now timestamp := now() at time zone 'America/Argentina/Salta'; v_dur int; v_slot int; v_cli uuid; v_id uuid; v_propio boolean; v_ok boolean;
        v_t text := nullif(regexp_replace(coalesce(p_tel,''),'\D','','g'),''); v_fin timestamp;
begin
  if length(trim(coalesce(p_nombre,''))) < 2 or length(p_nombre) > 80 or v_t is null or length(v_t) < 8 or length(v_t) > 15 then
    raise exception 'Completá tu nombre y un teléfono válido'; end if;
  if p_servicios is null or cardinality(p_servicios) < 1 or cardinality(p_servicios) > 5 then raise exception 'Elegí al menos un servicio'; end if;
  select slot_min, horario_propio into v_slot, v_propio from barberos where id = p_barbero and activo;
  if not found then raise exception 'Barbero inválido'; end if;
  select sum(coalesce(duracion_min, v_slot)) into v_dur from servicios where id = any(p_servicios) and activo;
  if v_dur is null or (select count(*) from servicios where id = any(p_servicios) and activo) <> cardinality(p_servicios) then raise exception 'Servicio inválido'; end if;
  if p_inicio <= v_now or p_inicio > v_now + interval '60 days' then raise exception 'La fecha elegida no está disponible'; end if;
  v_fin := p_inicio + make_interval(mins => v_dur);
  if v_propio then
    v_ok := exists (select 1 from horarios_barbero where barbero_id = p_barbero and dia = extract(dow from p_inicio)::int and p_inicio::time >= desde and v_fin::time <= hasta and v_fin::date = p_inicio::date);
  else
    v_ok := exists (select 1 from horarios where dia = extract(dow from p_inicio)::int and p_inicio::time >= desde and v_fin::time <= hasta and v_fin::date = p_inicio::date);
  end if;
  if not v_ok then raise exception 'Ese horario está fuera del horario de atención'; end if;
  if (select count(*) from turnos t join clientes c on c.id = t.cliente_id where c.telefono = v_t and t.estado = 'pendiente' and t.inicio >= v_now) >= 3 then
    raise exception 'Ya tenés turnos pendientes de confirmar'; end if;
  select id into v_cli from clientes where telefono = v_t;
  if not found then insert into clientes(nombre, telefono) values (trim(p_nombre), v_t) returning id into v_cli; end if;
  insert into turnos(inicio, duracion_min, barbero_id, cliente, telefono, servicio_id, cliente_id, estado, notas)
  values (p_inicio, v_dur, p_barbero, trim(p_nombre), v_t, p_servicios[1], v_cli, 'pendiente', left(p_notas, 300)) returning id into v_id;
  insert into turno_items(turno_id, servicio_id) select v_id, unnest(p_servicios) on conflict do nothing;
  return v_id;
exception when exclusion_violation then
  raise exception 'Ese horario ya fue reservado, elegí otro';
end $$;
grant execute on function public.reservar_publico(text, text, timestamp, uuid, uuid[], text) to anon;

-- Verificación (debe dar: columna=1, tabla=1, funcion=1, public_info_ok=true, reservar_ok=true)
select (select count(*) from information_schema.columns where table_schema = 'public' and table_name = 'barberos' and column_name = 'horario_propio') as columna,
       (select count(*) from pg_tables where schemaname = 'public' and tablename = 'horarios_barbero') as tabla,
       (select count(*) from pg_proc where proname = 'guardar_horarios_barbero') as funcion,
       position('horarios_barbero' in pg_get_functiondef('public.public_info()'::regprocedure)) > 0 as public_info_ok,
       position('horario_propio' in pg_get_functiondef('public.reservar_publico(text,text,timestamp,uuid,uuid[],text)'::regprocedure)) > 0 as reservar_ok;
