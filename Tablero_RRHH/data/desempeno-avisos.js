// Avisos por mail a los evaluadores y cierre del año de Desempeño — capa de datos.
// Las tablas son de sql/desempeno_avisos.sql y el envío lo hace la Edge Function
// "evaluaciones-avisos" de este mismo proyecto (no pasa por Nexo RRHH).
import { sbGet, sbPatch } from './supabase-rest.js';
import { SUPABASE_ANON_KEY, urlFuncion } from './fuentes.js';

// Las tablas todavía no están creadas en Supabase.
export class AvisosNoInstalados extends Error {}
const noInstalado = e => /PGRST205|42P01|Could not find the table|does not exist|Supabase 404/.test(e.message);

export async function leerConfigAvisos() {
  try {
    const [fila] = await sbGet('iso_desempeno_avisos_config?id=eq.1&select=*');
    return fila || null;
  } catch (e) {
    if (noInstalado(e)) throw new AvisosNoInstalados('Falta ejecutar sql/desempeno_avisos.sql en Supabase.');
    throw e;
  }
}

export const guardarConfigAvisos = (campos, usuario) =>
  sbPatch('iso_desempeno_avisos_config?id=eq.1', { ...campos, actualizado_en: new Date().toISOString(), actualizado_por: usuario || null });

export const leerUltimosEnvios = (cantidad = 15) =>
  sbGet(`iso_desempeno_avisos_log?select=*&order=enviado_en.desc&limit=${cantidad}`);

// Empresas con el año ya cerrado (Set de 'CIMOMET' | 'COMOING'). Si la tabla no existe todavía,
// nada está cerrado: el portal sigue funcionando como siempre.
export async function empresasCerradas(anio) {
  try {
    const filas = await sbGet(`iso_desempeno_cierres?anio=eq.${anio}&select=empresa`);
    return new Set(filas.map(f => f.empresa));
  } catch (e) {
    if (noInstalado(e)) return new Set();
    throw e;
  }
}

// Año que se está evaluando: el de la configuración de avisos (lo elige RRHH), así el portal no
// salta solo al año nuevo el 1 de enero mientras quedan evaluaciones del anterior por completar.
export async function anioEnEvaluacion(porDefecto) {
  try {
    const [fila] = await sbGet('iso_desempeno_avisos_config?id=eq.1&select=anio');
    return fila?.anio || porDefecto;
  } catch {
    return porDefecto;
  }
}

// Llama a la Edge Function. Devuelve el JSON; si responde con error lo lanza con su mensaje.
export async function llamarFuncionAvisos(accion, cuerpo = {}) {
  let r;
  try {
    r = await fetch(`${urlFuncion('evaluaciones-avisos')}?action=${accion}`, {
      method: 'POST',
      headers: { apikey: SUPABASE_ANON_KEY, Authorization: `Bearer ${SUPABASE_ANON_KEY}`, 'Content-Type': 'application/json' },
      body: JSON.stringify(cuerpo),
    });
  } catch {
    throw new Error('No se pudo conectar con la función evaluaciones-avisos (¿ya está creada en Supabase?).');
  }
  const datos = await r.json().catch(() => ({}));
  if (r.status === 404 && !datos.error) throw new Error('La función evaluaciones-avisos todavía no está creada en Supabase.');
  if (!r.ok || datos.error) throw new Error(datos.error || `La función respondió ${r.status}.`);
  return datos;
}
