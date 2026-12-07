-- Candidatos: fecha del último cambio de estado ("pasó a Rechazado el 24/11").
-- updated_at cambia con cualquier edición (una nota, una fecha de entrevista); estado_desde
-- solo cuando cambia el estado. La usa el detalle de búsqueda que ve Dirección.
-- Correr una vez en Supabase → SQL Editor. Se puede correr de nuevo sin problema.

alter table public.candidatos add column if not exists estado_desde timestamptz;

-- Para los que ya existen no se sabe cuándo cambiaron de estado: se toma la última
-- actualización (o el alta) como mejor aproximación.
update public.candidatos
   set estado_desde = coalesce(updated_at, created_at)
 where estado_desde is null;

-- Los candidatos nuevos (promovidos desde Revisados) arrancan con la fecha de alta.
alter table public.candidatos alter column estado_desde set default now();
