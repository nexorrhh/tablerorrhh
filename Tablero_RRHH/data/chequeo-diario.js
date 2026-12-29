import { sbTraerTodo, sbUpsert, sbRpc, sbGet } from './supabase-rest.js';
import { vacacionesConfig } from '../config/vacaciones.js';

// Chequeo del día (Horas y Presentismo → Novedades): lo que RRHH marcó para cada persona en un
// día (vino / faltó / no le correspondía / vacaciones). Tabla rrhh_chequeo_diario
// (sql/chequeo_diario.sql). De acá lo lee el informe de ausentismo de otros tableros.

export class ChequeoNoInstalado extends Error {}

// Lo guardado para esa fecha. Si la tabla todavía no existe, avisa con ChequeoNoInstalado para que
// la pantalla siga funcionando (sin guardar) y le diga a RRHH qué SQL falta correr.
export async function obtenerChequeo(fecha) {
  try {
    return await sbTraerTodo(`rrhh_chequeo_diario?fecha=eq.${fecha}&select=*&order=id.asc`);
  } catch (e) {
    if (/PGRST205/.test(e.message)) throw new ChequeoNoInstalado('Falta crear la tabla: ejecutá sql/chequeo_diario.sql en Supabase.');
    throw e;
  }
}

export async function guardarChequeo(filas) {
  await sbUpsert('rrhh_chequeo_diario?on_conflict=fecha,legajo,empresa', filas);
}

// Quién está de vacaciones ese día según la planificación OFICIAL de Vacaciones (solo los períodos
// firmes: aprobados, notificados o gozados; una propuesta todavía no cuenta). Set de "legajo|empresa".
export async function vacacionesDelDia(fecha) {
  const filas = await sbTraerTodo(
    `vac_periodos?escenario_id=is.null&estado=in.(${vacacionesConfig.estadosFirmes.join(',')})` +
    `&desde=lte.${fecha}&hasta=gte.${fecha}&select=legajo,empresa,desde,hasta&order=id.asc`
  );
  return new Map(filas.map(f => [`${Number(f.legajo)}|${f.empresa}`, { desde: f.desde, hasta: f.hasta }]));
}

// Períodos de la planificación OFICIAL (mismo criterio que vacacionesDelDia) que tocan el rango.
// Lo usa Novedades → Datos de Tango: a los quincenales Tango no les registra el día de vacaciones.
export async function vacacionesEntre(desde, hasta) {
  return sbTraerTodo(
    `vac_periodos?escenario_id=is.null&estado=in.(${vacacionesConfig.estadosFirmes.join(',')})` +
    `&desde=lte.${hasta}&hasta=gte.${desde}&select=legajo,empresa,desde,hasta&order=id.asc`
  );
}

// Días hábiles de vacaciones de una persona en un mes según la planificación oficial, para la ficha
// individual: a los quincenales Tango no les manda nada el día que están de vacaciones (ni horas
// ni ausencia), así que sin esto esos días directamente no aparecían. Solo hasta el último día que
// Tango ya tiene cargado para esa empresa en ese mes (más adelante todavía no se sabe si vino), y
// sin sábados, domingos ni feriados. `periodo`: 'AAAA-MM-01'. Devuelve un Set de 'AAAA-MM-DD'.
export async function diasVacacionesPlanificadas(legajo, empresa, periodo) {
  if (!legajo || !empresa || !periodo) return new Set();
  const [a, m] = periodo.split('-').map(Number);
  const desde = periodo.slice(0, 7) + '-01';
  const hasta = `${periodo.slice(0, 7)}-${String(new Date(a, m, 0).getDate()).padStart(2, '0')}`;
  const [plan, ultimo, feriados] = await Promise.all([
    sbTraerTodo(
      `vac_periodos?escenario_id=is.null&estado=in.(${vacacionesConfig.estadosFirmes.join(',')})` +
      `&legajo=eq.${Number(legajo)}&empresa=eq.${empresa}&desde=lte.${hasta}&hasta=gte.${desde}&select=desde,hasta&order=id.asc`
    ),
    sbGet(`rrhh_horas_detalle?empresa=eq.${empresa}&periodo=eq.${desde}&select=fecha&order=fecha.desc&limit=1`),
    feriadosSet(),
  ]);
  const tope = ultimo?.[0]?.fecha;
  const dias = new Set();
  if (!tope) return dias;
  plan.forEach(v => {
    for (let d = new Date(`${v.desde > desde ? v.desde : desde}T12:00:00Z`); ; d.setUTCDate(d.getUTCDate() + 1)) {
      const iso = d.toISOString().slice(0, 10);
      if (iso > hasta || iso > tope || iso > v.hasta) break;
      const dow = d.getUTCDay();
      if (dow !== 0 && dow !== 6 && !feriados.has(iso)) dias.add(iso);
    }
  });
  return dias;
}

// Lo guardado desde `desde` (inclusive), solo las columnas que hacen falta para el historial.
export async function obtenerChequeosDesde(desde) {
  try {
    return await sbTraerTodo(
      `rrhh_chequeo_diario?fecha=gte.${desde}&select=fecha,legajo,empresa,apellido_y_nombre,desc_puesto,tipo,estado,ficho,hora_llegada,tarde,motivo,alerta,revisado_por,actualizado_en&order=id.asc`
    );
  } catch (e) {
    if (/PGRST205/.test(e.message)) throw new ChequeoNoInstalado('Falta crear la tabla: ejecutá sql/chequeo_diario.sql en Supabase.');
    throw e;
  }
}

// Feriados (Set de 'AAAA-MM-DD'), para no reclamar chequeos de días no laborables. Si falla, sin
// feriados: a lo sumo un feriado figura como "sin cargar".
export async function feriadosSet() {
  try {
    const filas = await sbRpc('produccion_listar_feriados', {}, { lectura: true });
    return new Set((filas || []).map(f => String(f.fecha).slice(0, 10)));
  } catch (e) {
    console.warn('Chequeo del día: sin feriados', e);
    return new Set();
  }
}
