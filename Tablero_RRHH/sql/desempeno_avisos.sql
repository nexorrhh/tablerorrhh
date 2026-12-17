-- Evaluaciones de desempeño: avisos por mail a los evaluadores y cierre automático del año.
--
-- Todo vive en el proyecto del TABLERO (bmueojeeexheprteavay). No toca nada de Nexo RRHH.
-- Ejecutar en Supabase → SQL Editor de ese proyecto. Se puede volver a ejecutar sin romper nada.
--
-- Cómo funciona (ver supabase/functions/evaluaciones-avisos/index.ts):
--   · Todos los días a las 7:00 (hora de Argentina) la función revisa dos cosas:
--       1) si Tango ya tiene diciembre completo para cada empresa → cierra el año: recalcula
--          faltas y llegadas tarde con los números definitivos y deja la evaluación cerrada;
--       2) si es lunes → manda a cada evaluador el mail con sus evaluaciones pendientes y el
--          link personal para completarlas.
--   · Modo "prueba": el mail solo le llega a los evaluadores marcados como de prueba.

-- 1) Configuración (una sola fila). Se edita desde el Tablero: Desempeño → Parametrización →
--    Evaluadores → Avisos por mail.
create table if not exists public.iso_desempeno_avisos_config (
  id                  integer primary key default 1 check (id = 1),
  anio                integer not null default 2026,
  -- apagado: no se manda nada · prueba: solo a evaluadores_prueba · todos: a cada evaluador.
  modo                text not null default 'prueba' check (modo in ('apagado', 'prueba', 'todos')),
  evaluadores_prueba  uuid[] not null default '{}',
  -- Con copia (solo en modo "todos"), igual que los avisos de autorizaciones.
  emails_copia        text[] not null default '{}',
  actualizado_en      timestamptz not null default now(),
  actualizado_por     text
);

-- Arranca en prueba, con Valentín Angulo como único destinatario.
insert into public.iso_desempeno_avisos_config (id, anio, modo, evaluadores_prueba)
select 1, 2026, 'prueba', coalesce(array_agg(id), '{}')
  from public.iso_evaluadores
 where nombre = 'Angulo, Valentin Eduardo'
on conflict (id) do nothing;

-- 2) Cierre por año y empresa. Lo escribe solo la función (cuando detecta diciembre completo,
--    o cuando RRHH aprieta "Cerrar ahora"). Una evaluación de un año/empresa cerrado ya no se
--    puede cambiar desde el portal de evaluadores (sí desde el Tablero).
create table if not exists public.iso_desempeno_cierres (
  anio          integer not null,
  empresa       text not null,
  cerrado_en    timestamptz not null default now(),
  tango_hasta   date,           -- hasta qué día estaba cargado Tango al cerrar
  evaluaciones  integer,        -- cuántas evaluaciones se recalcularon
  cerrado_por   text not null,  -- 'automático' o el nombre de quien lo forzó
  primary key (anio, empresa)
);

-- 3) Registro de cada mail enviado (o fallido), para ver en el Tablero y no repetir avisos.
create table if not exists public.iso_desempeno_avisos_log (
  id              bigserial primary key,
  enviado_en      timestamptz not null default now(),
  evaluador_id    uuid,
  evaluador       text,
  email           text,
  copia           text,
  pendientes      integer,
  modo            text,
  origen          text,           -- 'lunes' (automático) o 'manual'
  ok              boolean not null,
  error           text
);
create index if not exists iso_desempeno_avisos_log_fecha on public.iso_desempeno_avisos_log (enviado_en desc);

-- Permisos: el Tablero (clave pública) lee todo y edita la configuración. Los cierres y el
-- registro de envíos solo los escribe la función (que usa la clave de servicio y no pasa por RLS).
alter table public.iso_desempeno_avisos_config enable row level security;
alter table public.iso_desempeno_cierres       enable row level security;
alter table public.iso_desempeno_avisos_log    enable row level security;

drop policy if exists "leer config avisos"     on public.iso_desempeno_avisos_config;
drop policy if exists "editar config avisos"   on public.iso_desempeno_avisos_config;
drop policy if exists "leer cierres desempeno" on public.iso_desempeno_cierres;
drop policy if exists "leer log avisos"        on public.iso_desempeno_avisos_log;
create policy "leer config avisos"     on public.iso_desempeno_avisos_config for select to anon, authenticated using (true);
create policy "editar config avisos"   on public.iso_desempeno_avisos_config for update to anon, authenticated using (true) with check (true);
create policy "leer cierres desempeno" on public.iso_desempeno_cierres       for select to anon, authenticated using (true);
create policy "leer log avisos"        on public.iso_desempeno_avisos_log    for select to anon, authenticated using (true);

grant select, update on public.iso_desempeno_avisos_config to anon, authenticated;
grant select on public.iso_desempeno_cierres    to anon, authenticated;
grant select on public.iso_desempeno_avisos_log to anon, authenticated;

notify pgrst, 'reload schema';

-- 4) Ejecución diaria a las 10:00 UTC (7:00 de Argentina).
--    ⚠ Ejecutar ESTE BLOQUE recién DESPUÉS de crear la función evaluaciones-avisos: si no, el
--    llamado diario falla (no rompe nada, pero no hace nada).
--    La clave que va en el encabezado es la anon (pública, la misma de data/fuentes.js): el
--    llamado diario no necesita más, porque solo manda los mails de los lunes (una vez por
--    evaluador) y cierra el año cuando diciembre ya está completo.
create extension if not exists pg_cron;
create extension if not exists pg_net;

select cron.unschedule('evaluaciones-avisos-diario')
 where exists (select 1 from cron.job where jobname = 'evaluaciones-avisos-diario');

select cron.schedule(
  'evaluaciones-avisos-diario',
  '0 10 * * *',
  $$
  select net.http_post(
    url     := 'https://bmueojeeexheprteavay.supabase.co/functions/v1/evaluaciones-avisos?action=diario',
    headers := jsonb_build_object(
      'Content-Type', 'application/json',
      'apikey', 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6ImJtdWVvamVlZXhoZXBydGVhdmF5Iiwicm9sZSI6ImFub24iLCJpYXQiOjE3ODA0MjEyMzQsImV4cCI6MjA5NTk5NzIzNH0.Rh_OGhhnWZwOil1Rp7261QETH9kFgSvylZVJS35e7-o',
      'Authorization', 'Bearer eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6ImJtdWVvamVlZXhoZXBydGVhdmF5Iiwicm9sZSI6ImFub24iLCJpYXQiOjE3ODA0MjEyMzQsImV4cCI6MjA5NTk5NzIzNH0.Rh_OGhhnWZwOil1Rp7261QETH9kFgSvylZVJS35e7-o'
    ),
    body    := '{}'::jsonb
  );
  $$
);
