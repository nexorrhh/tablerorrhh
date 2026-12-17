// Reglas puras de Desempeño (F-84): quién corresponde evaluar, cómo se calcula el puntaje y
// cuándo un año queda cerrado. Sin imports ni acceso a la base ni al navegador A PROPÓSITO:
// este mismo archivo lo usan el Tablero, el portal de evaluadores y la Edge Function
// "evaluaciones-avisos" (que lo importa desde la URL publicada en GitHub Pages). Así la
// fórmula existe una sola vez.
//
// ⚠ Si cambiás algo acá, después de publicar el Tablero hay que volver a desplegar la función
// evaluaciones-avisos (Supabase → Edge Functions → evaluaciones-avisos → Deploy): Supabase
// guarda una copia de este archivo al momento del despliegue.

// ── Puestos ─────────────────────────────────────────────────────────────────
// Clave normalizada para comparar puestos sin distinguir mayúsculas/minúsculas ni espacios —
// el actualizador de Tango a veces reescribe el mismo puesto con otra capitalización (ej.
// "RRHH" pasa a "Rrhh"), y sin esto la clasificación de ese puesto se perdía silenciosamente
// en cada sincronización.
export function normPuesto(s) {
  return (s || '').trim().toUpperCase();
}

// mapa: Map de puesto normalizado → 'mensual' | 'quincenal' (tabla rrhh_puestos_config).
export function tipoPuesto(descPuesto, mapa) {
  return mapa.get(normPuesto(descPuesto)) || 'sin_asignar';
}

// ── Puntaje configurable ────────────────────────────────────────────────────
// Mensuales y quincenales evalúan los mismos aspectos con el mismo puntaje por default — la
// distinción ya no es por tipo de personal, sino por puesto (ver Personalizar por puesto): un
// puesto donde EPP o Reprocesos no aplican (ej. Administración) se personaliza ahí, no acá.
const CONFIG_DEFAULT_COMPARTIDO = {
  ausentismo_max: 10, ausentismo_dias_cero: 5,
  tardanzas_max: 5, tardanzas_cant_cero: 12.5,
  epp_max: 15, reprocesos_max: 10,
  evaluacion_max: 50,
};
export const CONFIG_DEFAULT = {
  mensual: { ...CONFIG_DEFAULT_COMPARTIDO },
  quincenal: { ...CONFIG_DEFAULT_COMPARTIDO },
};

// El puntaje de una persona: el de su puesto si RRHH lo personalizó, si no el de su tipo
// (mensual/quincenal), si no el default fijo.
export function resolverConfigPersona(persona, tipo, configGlobal, configPorPuesto) {
  const porPuesto = configPorPuesto?.get(normPuesto(persona?.desc_puesto));
  return porPuesto || configGlobal?.[tipo] || CONFIG_DEFAULT[tipo];
}

export function resultadoDe(puntaje) {
  if (puntaje < 40) return 'revision';
  if (puntaje < 60) return 'regular';
  return 'bueno';
}

// Fórmula F-84 (ver la explicación completa en components/desempeno-cargar.js). Un aspecto
// desactivado (epp_max/reprocesos_max en null) no suma ni resta.
export function calcularDesempeno({ ausentismo_dias, tardanzas_cant, epp_nivel, reprocesos_nivel, evaluacion_aptitudinal, evaluacion_operativa }, cfg = CONFIG_DEFAULT.quincenal) {
  const pAus    = Math.max(cfg.ausentismo_max * (1 - ausentismo_dias / cfg.ausentismo_dias_cero), 0);
  const pTard   = Math.max(cfg.tardanzas_max * (1 - tardanzas_cant / cfg.tardanzas_cant_cero), 0);
  const pEpp    = cfg.epp_max ? ((epp_nivel ?? 0) / 100 * cfg.epp_max) : 0;
  const pRepro  = cfg.reprocesos_max ? ((reprocesos_nivel ?? 0) / 100 * cfg.reprocesos_max) : 0;
  const evalProm = (evaluacion_aptitudinal + evaluacion_operativa) / 2;
  const pEval   = evalProm / 100 * cfg.evaluacion_max;
  const puntaje = pAus + pTard + pEpp + pRepro + pEval;
  return { puntaje, resultado: resultadoDe(puntaje), desglose: { pAus, pTard, pEpp, pRepro, pEval } };
}

// ── Seguridad (EPP) desde Higiene y Seguridad ───────────────────────────────
// HyS califica de 1 (Malo) a 5 (Excelente); Desempeño usa 0-100 con los mismos 5 niveles, así que
// la traducción es lineal: 1→0, 2→25, 3→50, 4→75, 5→100. Entero porque epp_nivel es entero.
export function nivelDesdePromedioHyS(promedio) {
  return Math.round((promedio - 1) / 4 * 100);
}

// Promedio de las evaluaciones mensuales de HyS de una persona entre `desde` y `hasta` ("AAAA-MM",
// ambos inclusive). `filas`: { anio, mes, promedio_general } de v_hys_seguridad_mensual. Cada mes
// pesa lo mismo. null si no hay ninguna (entonces el EPP se carga a mano).
export function resumirHyS(filas, desde, hasta) {
  const meses = filas
    .filter(f => f.promedio_general != null)
    .map(f => ({ clave: `${f.anio}-${String(f.mes).padStart(2, '0')}`, promedio: +f.promedio_general }))
    .filter(f => f.clave >= desde && f.clave <= hasta)
    .sort((a, b) => a.clave.localeCompare(b.clave));
  if (!meses.length) return null;
  const promedio = meses.reduce((s, f) => s + f.promedio, 0) / meses.length;
  return {
    promedio, nivel: nivelDesdePromedioHyS(promedio), cantidad: meses.length,
    primerMes: meses[0].clave, ultimoMes: meses[meses.length - 1].clave,
  };
}

// ── Quién corresponde ───────────────────────────────────────────────────────
// Reingresos: Tango le pisa `fecha_ingreso` con la fecha de la recontratación, pero la fila ya
// estaba en el sistema (`creado_en`) antes — no es una persona nueva. `manualSet` completa los
// casos que la detección automática no puede ver (ver data/reingresos-manuales.js).
export function esReingreso(persona, manualSet = null) {
  const automatico = !!(persona.fecha_ingreso && persona.creado_en && persona.fecha_ingreso > persona.creado_en.slice(0, 10));
  if (automatico) return true;
  return !!manualSet?.has(`${persona.legajo}|${persona.empresa}`);
}

// ¿Corresponde evaluación ese año? Activo, con ≥365 días de antigüedad al 31/12 de `anio`
// (PG-6.01: "personal indeterminado o mayores a 365 días"), puesto clasificado mensual/quincenal,
// y que el puesto no esté excluido de Desempeño puntualmente (ej. Gerencia).
// A quien reingresó se lo da directamente por cumplido: su antigüedad real es mayor a la que
// muestra `fecha_ingreso`.
export function corresponde(persona, anio, mapaClasif, manualSet = null, puestosExcluidos = null) {
  if (!persona.activo || !persona.fecha_ingreso) return false;
  const tipo = tipoPuesto(persona.desc_puesto, mapaClasif);
  if (tipo !== 'mensual' && tipo !== 'quincenal') return false;
  if (puestosExcluidos?.has(normPuesto(persona.desc_puesto))) return false;
  if (esReingreso(persona, manualSet)) return true;
  const cierre  = new Date(`${anio}-12-31T00:00:00`);
  const ingreso = new Date(`${persona.fecha_ingreso}T00:00:00`);
  return (cierre - ingreso) / 86400000 >= 365;
}

// ── Cierre del año ──────────────────────────────────────────────────────────
// Desde este año el ausentismo y las llegadas tarde salen solos de Tango. Antes (2025) se
// cargaron a mano: esos años nunca se recalculan ni se cierran automáticamente.
export const PRIMER_ANIO_CON_DATOS_TANGO = 2026;

// Las faltas y llegadas tarde de la evaluación salen de Tango, que se importa por partes
// (diciembre puede estar cargado hasta el 12 y completarse recién el 4 de enero). Por eso las
// evaluaciones no cierran en una fecha fija: cierran cuando la carga de diciembre llega al
// último día hábil del mes, que es cuando los números del año ya son los definitivos.

// Último día hábil de diciembre (lunes a viernes, sin feriados). `feriados`: Set de 'AAAA-MM-DD'.
export function ultimoDiaHabilDiciembre(anio, feriados = new Set()) {
  for (let d = 31; d >= 1; d--) {
    const iso = `${anio}-12-${String(d).padStart(2, '0')}`;
    const dia = new Date(`${iso}T12:00:00Z`).getUTCDay();
    if (dia !== 0 && dia !== 6 && !feriados.has(iso)) return iso;
  }
  return `${anio}-12-31`;
}

// ¿Ya están los números definitivos del año para una empresa?
//   tangoHasta: última fecha con detalle diario de Tango en diciembre de `anio` (o null).
//   hayEnero:   si ya se importó algún mes del año siguiente (entonces diciembre seguro está).
export function anioCompletoEnTango(anio, tangoHasta, hayEnero, feriados = new Set()) {
  if (hayEnero) return true;
  return !!tangoHasta && tangoHasta >= ultimoDiaHabilDiciembre(anio, feriados);
}
