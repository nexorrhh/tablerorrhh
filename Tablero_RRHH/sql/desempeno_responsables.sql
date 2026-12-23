-- Desempeño: en los puestos de Responsable, ausentismo y llegadas tarde NO cuentan para el puntaje
-- (decisión de Dirección, 12/2026). Se siguen mostrando en la evaluación con la aclaración.
-- "No computa" = ausentismo_max / tardanzas_max en null (igual que EPP o el ítem específico
-- desactivados). Los 15 puntos que liberan pasan a la evaluación del superior (65 → 80).
-- Se puede volver a ajustar desde Configuración → Desempeño → Por puesto.

alter table iso_desempeno_config_puesto alter column ausentismo_max drop not null;
alter table iso_desempeno_config_puesto alter column tardanzas_max  drop not null;
alter table iso_desempeno_config        alter column ausentismo_max drop not null;
alter table iso_desempeno_config        alter column tardanzas_max  drop not null;

update iso_desempeno_config_puesto
   set ausentismo_max = null, tardanzas_max = null, evaluacion_max = 80, actualizado_en = now()
 where desc_puesto ilike 'Responsable%';

select desc_puesto, ausentismo_max, tardanzas_max, reprocesos_max, evaluacion_max
  from iso_desempeno_config_puesto where desc_puesto ilike 'Responsable%' order by desc_puesto;
