-- Capacitaciones: plan anual de capacitación y entrenamiento (F-42), en el Tablero de RRHH.
--
-- Proyecto del TABLERO (bmueojeeexheprteavay) → SQL Editor → pegar todo → Run.
-- Se puede volver a ejecutar sin romper nada: la carga de 2025 y 2026 solo se hace si ese año
-- todavía no tiene capacitaciones.
--
-- Una fila = una capacitación del plan, igual que en la planilla: meses_plan son las X (meses en
-- que se planificó) y meses_real los meses en verde (en que se realizó). `actas` guarda las actas
-- escaneadas que se adjuntan (archivos en la carpeta privada "capacitaciones-actas").

-- Si quedó creada la versión anterior (con actas y asistentes, columna "mes"), se borra para
-- crear esta. Solo si está vacía: si tuviera datos, frena con un error y no toca nada.
do $$
begin
  if exists (select 1 from information_schema.columns
             where table_schema = 'public' and table_name = 'iso_cap_plan' and column_name = 'mes') then
    perform 1 from public.iso_cap_plan limit 1;
    if found then raise exception 'iso_cap_plan (versión anterior) tiene datos: no se borra.'; end if;
    drop table if exists public.iso_cap_asistentes;
    drop table if exists public.iso_cap_actas;
    drop table public.iso_cap_plan;
  end if;
end $$;

create table if not exists public.iso_cap_plan (
  id              bigserial primary key,
  anio            integer not null,
  orden           integer not null default 0,
  titulo          text not null,
  dirigido_a      text,
  objetivo        text,
  meses_plan      integer[] not null default '{}',
  meses_real      integer[] not null default '{}',
  eficacia        text check (eficacia in ('efectiva', 'no_efectiva')),
  actas           jsonb not null default '[]'::jsonb,   -- [{ "ruta": "...", "nombre": "acta.pdf" }]
  creado_por      text,
  creado_en       timestamptz not null default now(),
  actualizado_en  timestamptz not null default now()
);
create index if not exists iso_cap_plan_anio on public.iso_cap_plan (anio, orden);

alter table public.iso_cap_plan enable row level security;
drop policy if exists "cap plan todo" on public.iso_cap_plan;
create policy "cap plan todo" on public.iso_cap_plan for all to anon, authenticated using (true) with check (true);
grant select, insert, update, delete on public.iso_cap_plan to anon, authenticated;
grant usage, select on sequence public.iso_cap_plan_id_seq to anon, authenticated;

-- Carpeta privada para las actas escaneadas.
insert into storage.buckets (id, name, public)
values ('capacitaciones-actas', 'capacitaciones-actas', false)
on conflict (id) do nothing;
drop policy if exists "cap actas leer"   on storage.objects;
drop policy if exists "cap actas subir"  on storage.objects;
drop policy if exists "cap actas borrar" on storage.objects;
create policy "cap actas leer"   on storage.objects for select to anon, authenticated using (bucket_id = 'capacitaciones-actas');
create policy "cap actas subir"  on storage.objects for insert to anon, authenticated with check (bucket_id = 'capacitaciones-actas');
create policy "cap actas borrar" on storage.objects for delete to anon, authenticated using (bucket_id = 'capacitaciones-actas');

-- Plan 2025 (de la planilla "F-42 Plan de capacitación y entrenamiento 2025 Rev. 1").
insert into public.iso_cap_plan (anio, orden, titulo, dirigido_a, objetivo, meses_plan, meses_real, creado_por)
select 2025, v.orden, v.titulo, v.dirigido_a, v.objetivo, v.meses_plan, v.meses_real, 'Planilla F-42 2025'
from (values
  (1, 'Uso y cuidado de EPP', 'Empleados afectados a obras externas', 'Concientizar sobre riesgos y medias preventivas', '{2}'::int[], '{1,2,4,5,6}'::int[]),
  (2, 'Acopio seguro de materiales ( estable y accesible para eslingarlo)', 'Produccion', 'Concientizar sobre riesgos y medias preventivas', '{1}'::int[], '{1,4}'::int[]),
  (3, 'Riesgos propios de la tarea y difusion del programa de seguridad', 'Produccion', 'Concientizar sobre riesgos y medias preventivas', '{3}'::int[], '{3}'::int[]),
  (4, 'Cuidado de manos / uso de guantes de protección / Manipulacion de herramietas manuales y electricas / identificacion y prevencion en la linea de fuego.', 'Produccion', 'Concientizar sobre riesgos y medias preventivas', '{5}'::int[], '{2,5}'::int[]),
  (5, 'Orden y limpieza', 'Todo el personal', 'Concientizar sobre riesgos y medias preventivas', '{1}'::int[], '{3}'::int[]),
  (6, 'Procedimiento en trabajo seguro en confinamiento', 'Produccion', 'Concientizar sobre riesgos y medias preventivas', '{5}'::int[], '{5}'::int[]),
  (7, 'Trabajos en altura / Resolucion 61/23 / Riesgos y medidas preventivas.', 'Produccion', 'Concientizar sobre riesgos y medias preventivas', '{5}'::int[], '{5,11}'::int[]),
  (8, 'Conduccion Defensiva', 'Condutores', 'Concientizar sobre riesgos y medias preventivas', '{5,7}'::int[], '{5,7}'::int[]),
  (9, 'Izaje correcto de cargas / distancia de seguridad / chequeo de accesorios de izaje / Equipos moviles', 'Produccion', 'Concientizar sobre riesgos y medias preventivas', '{5}'::int[], '{5,6,7,8}'::int[]),
  (10, 'Uso de puente Grua / Riesgos y medidas preventivas', 'Sector movimiento', 'Concientizar sobre riesgos y medias preventivas', '{9}'::int[], '{9}'::int[]),
  (11, 'Riesgo y medidas preventivas en el uso de equipo oxicorte, EPP a utilizar', 'Sector corte', 'Concientizar sobre riesgos y medias preventivas', '{6}'::int[], '{6,10}'::int[]),
  (12, 'Productos quimicos / uso de EPP acorde al riesgo', 'Produccion', 'Concientizar sobre riesgos y medias preventivas', '{7}'::int[], '{7}'::int[]),
  (13, 'Plan de Emergencia', 'Todo el personal', 'Mejorar tiempo de respuesta', '{12}'::int[], '{12}'::int[]),
  (14, 'Trabajos en caliente - EPP e indumentaria a utilizar', 'Produccion', 'Concientizar sobre riesgos y medias preventivas', '{8}'::int[], '{8}'::int[]),
  (15, 'Ccontención de chispas - la importancia del uso de pantallas', 'Produccion', 'Concientizar sobre riesgos y medias preventivas', '{10}'::int[], '{10}'::int[]),
  (16, 'Configuracion, Automatizacion de sistema de Gestion Tango - modulos Sueldos y Control de personal', 'Eugenio Casola', 'Optimizar plazos de cumplimientos', '{10,11}'::int[], '{10,11}'::int[]),
  (17, 'Ensayos no destructivos y criterios de aceptacion', 'Sector de calidad', 'Afianzar y mejorar criterios de aceptacion de ensayos', '{10}'::int[], '{10}'::int[]),
  (18, 'Defectos en soldadura', 'Produccion', 'Concientizar sobre riesgos y medias preventivas', '{6}'::int[], '{6}'::int[]),
  (19, 'Defectologia y ensayo de probetas', 'Conduccion y Produccion', 'Concientizar sobre riesgos y medias preventivas', '{8}'::int[], '{8}'::int[]),
  (20, 'Capacitacion en sistema de Gestion Capataz', 'Diego Casadidio', 'Nivelacion de puesto', '{8,9,10}'::int[], '{8,9,10}'::int[]),
  (21, 'Curso de Auditoria Interna ISO9001:2015', 'Valentin Angulo', 'Auditoria interna', '{10,11}'::int[], '{10,11}'::int[]),
  (22, 'Packing List', 'Ingenieria', 'Definir datos de interes del packing listt', '{3}'::int[], '{3}'::int[]),
  (23, 'Induccion a la Seguridad', 'Ingresantes', 'Concientizar sobre riesgos y medidas preventivas', '{6,7}'::int[], '{6,7}'::int[]),
  (24, 'Conceptos Generales, Requisito del operador, Seguridad en la operación, Maipulacion de cargas', 'Operarios de autoelevador', 'Concientizar sobre riesgos y medias preventivas', '{9}'::int[], '{9}'::int[]),
  (25, 'Nombreclatura de soldadura', 'Ingenieria/Produccion', 'Nivelacion de puesto', '{4}'::int[], '{}'::int[])
) as v(orden, titulo, dirigido_a, objetivo, meses_plan, meses_real)
where not exists (select 1 from public.iso_cap_plan where anio = 2025);

-- Plan 2026 (de la planilla "F-42 Plan de capacitación y entrenamiento 2026 Rev. 1").
insert into public.iso_cap_plan (anio, orden, titulo, dirigido_a, objetivo, meses_plan, meses_real, creado_por)
select 2026, v.orden, v.titulo, v.dirigido_a, v.objetivo, v.meses_plan, v.meses_real, 'Planilla F-42 2026'
from (values
  (1, 'Orden y limpieza en el lugar de trabajo', 'Todo el personal', 'Concientizar sobre riesgos y medias preventivas', '{1}'::int[], '{1}'::int[]),
  (2, 'Uso y cuidado de E.P.P basicos y especificos.', 'Produccion', 'Concientizar sobre riesgos y medias preventivas', '{2}'::int[], '{}'::int[]),
  (3, 'Cuidado de manos/ uso de guantes de protección / Manipulacion de herramietas manuales y electricas/ identificacion y prevencion en la linea de fuego.', 'Produccion', 'Concientizar sobre riesgos y medias preventivas', '{3}'::int[], '{}'::int[]),
  (4, 'Acopio seguro de materiales ( estable y accesible para eslingarlo)', 'Produccion', 'Concientizar sobre riesgos y medias preventivas', '{4}'::int[], '{}'::int[]),
  (5, 'Izaje correcto de cargas / distancia de seguridad / chequeo de accesorios de izaje / Equipos', 'Condutores', 'Concientizar sobre riesgos y medias preventivas', '{5}'::int[], '{}'::int[]),
  (6, 'Riesgo y medidas preventivas en el uso de equipo oxicorte , E.P.P A UTILIZAR.', 'Produccion', 'Concientizar sobre riesgos y medias preventivas', '{6}'::int[], '{}'::int[]),
  (7, 'Productos quimicos / uso de e.p.p acorde al riesgo', 'Todo el personal', 'Mejorar tiempo de respuesta', '{7}'::int[], '{}'::int[]),
  (8, 'Trabajos en caliente - E.P.P e indumentaria a utilizar', 'Produccion', 'Concientizar sobre riesgos y medias preventivas', '{8}'::int[], '{}'::int[]),
  (9, 'Uso de puente Grua/ Riesgos y medidas preventivas', 'Produccion', 'Concientizar sobre riesgos y medias preventivas', '{9}'::int[], '{}'::int[]),
  (10, 'Contención de chispas - la importancia del uso de pantallas', 'Produccion', 'Concientizar sobre riesgos y medias preventivas', '{10}'::int[], '{}'::int[]),
  (11, 'Trabajos en altura/ Resolucion 61/23 / Riesgos y medidas preventivas.', 'Produccion', 'Concientizar sobre riesgos y medias preventivas', '{11}'::int[], '{}'::int[]),
  (12, 'Plan de Emergencia', 'Todo el personal', 'Mejorar tiempo de respuesta', '{12}'::int[], '{}'::int[]),
  (13, 'Configuracion , automatizacion de sistema de gestion TANGO-modulos SUELDOS y control de personal', 'RRHH', 'Optimizar plazos de cumplimineto', '{1,2,3,4,5,6,7,8}'::int[], '{}'::int[]),
  (14, 'Uso correcto del pantografo', 'Produccion', 'Optimizar material', '{3}'::int[], '{}'::int[]),
  (15, 'Identificacion de materiales', 'Movimiento', 'Concientizar sobre manejo de mateirales', '{3}'::int[], '{3}'::int[]),
  (16, 'Bienas de capital del cliente', 'Calidad,Adm,y Rec y Despacho', 'Concientizar sobre manejo de mateirales', '{2}'::int[], '{}'::int[]),
  (17, 'Procedimiento de solicitud de materiales', 'Ingenieria', 'Concientizar sobre manejo de mateirales', '{4}'::int[], '{}'::int[]),
  (18, 'Nombreclatura de soldadura', 'Ingenieria/Produccion', 'Nivelacion de puesto', '{7}'::int[], '{}'::int[])
) as v(orden, titulo, dirigido_a, objetivo, meses_plan, meses_real)
where not exists (select 1 from public.iso_cap_plan where anio = 2026);
