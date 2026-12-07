-- Aprobación de "Actualizaciones": los cambios cargados en config/actualizaciones.js no los ve
-- nadie hasta que los revisa quien figura en aprobadorActualizaciones (config/actualizaciones.js)
-- y elige cuáles se publican. Acá queda, por versión, qué cambios se publicaron y cuáles se descartaron (cada cambio = "Módulo|Texto").
--
-- Cómo instalar: Supabase → SQL Editor → pegar → Run. Es idempotente.

create table if not exists public.app_versiones (
  version      text primary key,
  aprobados    jsonb not null default '[]'::jsonb,
  descartados  jsonb not null default '[]'::jsonb,
  revisado_por text,
  revisado_en  timestamptz not null default now()
);

alter table public.app_versiones enable row level security;
drop policy if exists app_versiones_lectura on public.app_versiones;
create policy app_versiones_lectura on public.app_versiones for select to anon, authenticated using (true);
drop policy if exists app_versiones_escritura on public.app_versiones;
create policy app_versiones_escritura on public.app_versiones for all to anon, authenticated using (true) with check (true);
grant select, insert, update, delete on public.app_versiones to anon, authenticated;

notify pgrst, 'reload schema';
