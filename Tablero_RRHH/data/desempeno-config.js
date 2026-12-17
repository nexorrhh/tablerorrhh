// Puntaje configurable del F-84 (Evaluación de Desempeño Anual), por tipo de personal.
// Fuente única de verdad: tabla iso_desempeno_config. Estos DEFAULTS son exactamente los
// valores que estaban hardcodeados en components/desempeno-cargar.js antes de que el puntaje
// se pudiera configurar — se usan como red de seguridad si la tabla todavía no existe o la
// consulta falla, para que nada se rompa ni cambie de golpe.
import { sbGet, sbUpsert, sbDelete } from './supabase-rest.js';
import { CONFIG_DEFAULT, resolverConfigPersona, normPuesto } from './desempeno-reglas.js';

// Nombre genérico del aspecto "reprocesos" cuando el puesto no le puso uno propio (ver
// reprocesos_label en iso_desempeno_config / iso_desempeno_config_puesto y Personalizar por
// puesto) — "Calidad de trabajo (reprocesos)" tiene sentido en taller, pero no en puestos
// administrativos, donde conviene un nombre puntual (ej. "Calidad de registración contable").
export const REPROCESOS_LABEL_DEFAULT = 'Evaluación específica';

// CONFIG_DEFAULT (mismo puntaje por default para mensuales y quincenales) y
// resolverConfigPersona viven en data/desempeno-reglas.js.
export { CONFIG_DEFAULT, resolverConfigPersona };

// Devuelve { mensual: {...}, quincenal: {...} } — siempre las dos claves, completando con el
// default lo que falte en la base (fila no creada todavía, columna null, etc.).
export async function obtenerConfigDesempeno() {
  try {
    const filas = await sbGet('iso_desempeno_config?select=*');
    const porTipo = new Map(filas.map(f => [f.tipo, f]));
    return {
      mensual: { ...CONFIG_DEFAULT.mensual, ...(porTipo.get('mensual') || {}) },
      quincenal: { ...CONFIG_DEFAULT.quincenal, ...(porTipo.get('quincenal') || {}) },
    };
  } catch (e) {
    // Fallback intencional (ver comentario de arriba): con el puntaje default se puede seguir
    // evaluando aunque la tabla no exista o falle la consulta.
    console.warn('obtenerConfigDesempeno: se usa CONFIG_DEFAULT', e);
    return CONFIG_DEFAULT;
  }
}

export async function guardarConfigDesempeno(tipo, valores) {
  await sbUpsert('iso_desempeno_config?on_conflict=tipo', { tipo, ...valores, actualizado_en: new Date().toISOString() });
}

// ── Personalización por puesto (opcional, por encima del default de mensual/quincenal) ──────
// Un puesto sin fila en iso_desempeno_config_puesto sigue usando el default de su tipo — ver
// resolverConfigPersona() más abajo, que es la única función que el resto del código necesita
// llamar para saber qué puntaje usar.

export async function obtenerConfigPorPuesto() {
  try {
    const filas = await sbGet('iso_desempeno_config_puesto?select=*');
    return new Map(filas.map(f => [normPuesto(f.desc_puesto), f]));
  } catch (e) {
    // Fallback intencional: sin personalización por puesto cada uno usa el default de su tipo.
    console.warn('obtenerConfigPorPuesto: se usa el default por tipo', e);
    return new Map();
  }
}

export async function guardarConfigPuesto(descPuesto, valores) {
  await sbUpsert('iso_desempeno_config_puesto?on_conflict=desc_puesto', { desc_puesto: descPuesto, ...valores, actualizado_en: new Date().toISOString() });
}

export async function borrarConfigPuesto(descPuesto) {
  await sbDelete(`iso_desempeno_config_puesto?desc_puesto=eq.${encodeURIComponent(descPuesto)}`);
}
