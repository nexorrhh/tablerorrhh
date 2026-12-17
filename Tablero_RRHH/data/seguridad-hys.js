import { sbGet } from './supabase-rest.js';
import { nivelDesdePromedioHyS, resumirHyS } from './desempeno-reglas.js';

// Resultado de seguridad para Desempeño, calculado desde las evaluaciones mensuales que carga
// Seguridad e Higiene en su propio tablero (tablero-hys → "Evaluación Preventiva"): así ni RRHH
// ni el evaluador tienen que calificar seguridad a mano.
//
// Se lee de la vista v_hys_seguridad_mensual (ver sql/v_hys_seguridad_mensual.sql), que expone
// solo legajo, empresa, mes, año y el promedio de cada mes — las tablas originales de HyS solo
// las pueden leer usuarios logueados en tablero-hys.

// La traducción 1-5 → 0-100 (nivelDesdePromedioHyS) y el promedio (resumirHyS) viven en
// data/desempeno-reglas.js: el cierre del año (Edge Function evaluaciones-avisos) usa los mismos.
export { nivelDesdePromedioHyS };

// Promedio de todas las evaluaciones mensuales de HyS de la persona entre `desde` y `hasta`
// (strings "YYYY-MM", ambos inclusive). Cada mes pesa lo mismo: 3 meses Excelente (5) y uno
// Malo (1) dan 4,0 → 75 (Muy bueno).
// Devuelve null si no hay ninguna evaluación en el período o si la vista no se puede leer (por
// ejemplo, si todavía no se creó en Supabase): en ese caso el formulario vuelve a la carga
// manual de siempre, así que nunca bloquea una evaluación.
export async function obtenerSeguridadHyS(legajo, empresa, desde, hasta) {
  try {
    // Filtrado por una persona: a lo sumo unas decenas de meses, no hace falta paginar.
    const filas = await sbGet(
      `v_hys_seguridad_mensual?legajo=eq.${encodeURIComponent(legajo)}&empresa=eq.${encodeURIComponent(empresa)}&select=anio,mes,promedio_general`,
    );
    return resumirHyS(filas, desde, hasta);
  } catch (e) {
    // Fallback intencional (ver arriba): sin dato de HyS se vuelve a la carga manual.
    console.warn('Seguridad HyS: no se pudo leer v_hys_seguridad_mensual', e);
    return null;
  }
}
