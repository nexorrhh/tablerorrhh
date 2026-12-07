// Qué cambios de config/actualizaciones.js aprobó un administrador para mostrar (tabla
// app_versiones, ver sql/actualizaciones_aprobacion.sql).

import { sbGet, sbUpsert } from './supabase-rest.js';

const TABLA = 'app_versiones';

export class AprobacionNoInstalada extends Error {}

// Devuelve Map version → { aprobados:Set, descartados:Set }.
export async function leerAprobaciones() {
  try {
    const filas = await sbGet(`${TABLA}?select=version,aprobados,descartados`);
    return new Map(filas.map(f => [f.version, { aprobados: new Set(f.aprobados || []), descartados: new Set(f.descartados || []) }]));
  } catch (err) {
    if (/PGRST205|Supabase 404/.test(err.message)) throw new AprobacionNoInstalada('Falta correr sql/actualizaciones_aprobacion.sql');
    throw err;
  }
}

// filas = [{ version, aprobados:[...], descartados:[...] }]
export async function guardarAprobaciones(filas, revisadoPor) {
  const ahora = new Date().toISOString();
  await sbUpsert(TABLA, filas.map(f => ({ ...f, revisado_por: revisadoPor ?? null, revisado_en: ahora })));
}
