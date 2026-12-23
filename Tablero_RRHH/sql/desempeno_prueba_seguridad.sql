-- Período de prueba (F-101): el aspecto Seguridad sale del promedio de las evaluaciones de
-- Higiene y Seguridad cuando las hay, y ese promedio puede dar cualquier valor de 0 a 100
-- (ej. 95). La tabla solo aceptaba 0/25/50/75/100 y rechazaba el guardado con error 400.
-- Se deja el mismo rango que acepta la evaluación anual.
alter table iso_evaluaciones_periodo_prueba drop constraint if exists iso_evaluaciones_periodo_prueba_seguridad_check;
alter table iso_evaluaciones_periodo_prueba add constraint iso_evaluaciones_periodo_prueba_seguridad_check
  check (seguridad is null or seguridad between 0 and 100);
select 'listo' as resultado;
