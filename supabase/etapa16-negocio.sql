-- =====================================================================
-- BARBER HOOD MANAGER · ETAPA 16 · Datos del negocio para la página de reservas — PROPUESTA, NO EJECUTADA
-- Aditivo y re-ejecutable. No modifica ni borra datos existentes.
--
-- Qué agrega:
--   1. Tabla "negocio" (una sola fila): dirección, link de Google Maps y link para dejar reseñas.
--      Solo el DUEÑO la puede cambiar (desde Ajustes). Los links tienen que empezar con https://.
--   2. public_info() devuelve también esos tres datos. Es la MISMA función de hoy (con fotos de barberos) más un
--      dato ('negocio'); la página pública los muestra ("Dónde estamos" y "Dejanos tu reseña"). No expone nada más.
--
-- VOLVER ATRÁS: ejecutar de nuevo la definición anterior de public_info (supabase/etapa13-fotos-barberos.sql, sección 3).
-- =====================================================================
create table if not exists public.negocio (
  id             int primary key default 1 check (id = 1),
  direccion      text check (direccion is null or char_length(direccion) <= 200),
  maps_url       text check (maps_url   is null or (maps_url   ~* '^https://' and char_length(maps_url)   <= 500)),
  resena_url     text check (resena_url is null or (resena_url ~* '^https://' and char_length(resena_url) <= 500)),
  actualizado_at timestamptz not null default now()
);
insert into public.negocio (id) values (1) on conflict (id) do nothing;

alter table public.negocio enable row level security;
drop policy if exists leer on public.negocio;
drop policy if exists escribir on public.negocio;
create policy leer     on public.negocio for select to authenticated using (true);
create policy escribir on public.negocio for all    to authenticated using (public.es_dueno()) with check (public.es_dueno());
revoke all on public.negocio from anon;
grant select, insert, update on public.negocio to authenticated;

-- Datos en vivo (la app se actualiza sola al cambiarlos)
do $$ begin
  begin execute 'alter publication supabase_realtime add table public.negocio'; exception when others then null; end;
end $$;

-- public_info: la misma de siempre + los datos del negocio
create or replace function public.public_info() returns jsonb language sql stable security definer set search_path = public as $$
select jsonb_build_object(
  'barberos',(select coalesce(jsonb_agg(jsonb_build_object('id',id,'nombre',nombre,'slot_min',slot_min,'foto',foto)),'[]'::jsonb) from barberos where activo),
  'servicios',(select coalesce(jsonb_agg(jsonb_build_object('id',id,'nombre',nombre,'precio',precio,'dur',duracion_min)),'[]'::jsonb) from servicios where activo),
  'horarios',(select coalesce(jsonb_agg(jsonb_build_object('dia',dia,'desde',desde,'hasta',hasta)),'[]'::jsonb) from horarios),
  'ocupados',(select coalesce(jsonb_agg(jsonb_build_object('b',barbero_id,'i',inicio,'f',fin)),'[]'::jsonb) from turnos
              where estado in ('pendiente','confirmado','atendido')
                and inicio>=((now() at time zone 'America/Argentina/Salta')-interval '1 day')
                and inicio<((now() at time zone 'America/Argentina/Salta')+interval '61 days')),
  'negocio',(select jsonb_build_object('direccion',direccion,'maps_url',maps_url,'resena_url',resena_url) from negocio where id = 1))
$$;
grant execute on function public.public_info() to anon;

-- Verificación (debe dar: tabla=1, fila=1, politicas=2, negocio_en_public_info=true)
select (select count(*) from pg_tables where schemaname = 'public' and tablename = 'negocio') as tabla,
       (select count(*) from public.negocio) as fila,
       (select count(*) from pg_policies where schemaname = 'public' and tablename = 'negocio') as politicas,
       position('negocio' in pg_get_functiondef('public.public_info()'::regprocedure)) > 0 as negocio_en_public_info;
