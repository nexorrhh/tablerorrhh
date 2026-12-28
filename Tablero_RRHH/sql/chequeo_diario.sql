-- Chequeo del día (Horas y Presentismo → Novedades → Chequeo del día).
-- Una fila por persona y por día con lo que quedó del chequeo de fichadas: si vino (fichó o RRHH
-- marcó que vino sin fichar, con su hora), si faltó, si no le correspondía venir o si estaba de
-- vacaciones. Es la base del informe de ausentismo diario que arma otro tablero.
-- Se puede correr más de una vez.

create table if not exists public.rrhh_chequeo_diario (
  id              bigserial primary key,
  fecha           date        not null,
  legajo          integer     not null,
  empresa         text        not null,
  apellido_y_nombre text,
  desc_puesto     text,
  tipo            text,                        -- 'mensual' | 'quincenal'
  estado          text        not null,        -- ver el check de abajo
  ficho           boolean     not null default false,  -- true = la hora salió del reloj
  hora_llegada    time,                        -- del reloj, o la que cargó RRHH si vino sin fichar
  tarde           boolean,                     -- llegó después del límite de su grupo
  motivo          text,                        -- por qué no le correspondía venir, u observación
  alerta          text,                        -- situación a revisar (ej. fichó estando de vacaciones)
  revisado_por    text,
  actualizado_en  timestamptz not null default now(),
  constraint rrhh_chequeo_diario_estado_check
    check (estado in ('vino', 'falto', 'no_corresponde', 'vacaciones', 'sin_revisar')),
  constraint rrhh_chequeo_diario_unico unique (fecha, legajo, empresa)
);

create index if not exists rrhh_chequeo_diario_fecha_idx on public.rrhh_chequeo_diario (fecha);

alter table public.rrhh_chequeo_diario enable row level security;
drop policy if exists rrhh_chequeo_diario_lectura on public.rrhh_chequeo_diario;
create policy rrhh_chequeo_diario_lectura on public.rrhh_chequeo_diario
  for select to anon, authenticated using (true);
drop policy if exists rrhh_chequeo_diario_escritura on public.rrhh_chequeo_diario;
create policy rrhh_chequeo_diario_escritura on public.rrhh_chequeo_diario
  for all to anon, authenticated using (true) with check (true);
grant select, insert, update, delete on public.rrhh_chequeo_diario to anon, authenticated;
grant usage, select on sequence public.rrhh_chequeo_diario_id_seq to anon, authenticated;

select 'listo' as resultado;
