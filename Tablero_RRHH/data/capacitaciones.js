// Capacitaciones: plan anual de capacitación y entrenamiento (F-42), tabla iso_cap_plan del
// proyecto del Tablero (ver sql/capacitaciones.sql). Una fila = una capacitación del plan, igual
// que en la planilla: meses_plan = las X, meses_real = los meses en verde.

import { sbTraerTodo, sbTraerTodoCache, sbPost, sbPatch, sbDelete } from './supabase-rest.js';
import { SUPABASE_URL, SUPABASE_ANON_KEY } from './fuentes.js';

const CARPETA_ACTAS = 'capacitaciones-actas';
const HDR = { apikey: SUPABASE_ANON_KEY, Authorization: `Bearer ${SUPABASE_ANON_KEY}` };

export function obtenerPlan() {
  return sbTraerTodo('iso_cap_plan?select=*&order=anio.asc,orden.asc,id.asc');
}

// Alta (sin id) o modificación (con id). Devuelve la fila guardada.
export async function guardarPlan(fila) {
  const { id, ...datos } = fila;
  if (id) {
    const r = await sbPatch(`iso_cap_plan?id=eq.${id}`, { ...datos, actualizado_en: new Date().toISOString() }, 'return=representation');
    return Array.isArray(r) ? r[0] : r;
  }
  const r = await sbPost('iso_cap_plan', datos, 'return=representation');
  return Array.isArray(r) ? r[0] : r;
}

export async function borrarPlan(fila) {
  const rutas = actasDe(fila).flatMap(a => (a.imagenes || []).map(i => i.ruta));
  await Promise.all(rutas.map(r => borrarArchivo(r).catch(() => {})));
  await sbDelete(`iso_cap_plan?id=eq.${fila.id}`);
}

// ── Archivos de las actas (carpeta privada de Storage) ──────────────────────
async function borrarArchivo(ruta) {
  const r = await fetch(`${SUPABASE_URL}/storage/v1/object/${CARPETA_ACTAS}/${ruta}`, { method: 'DELETE', headers: HDR });
  if (!r.ok && r.status !== 404) throw new Error(`No se pudo borrar el archivo (${r.status}).`);
}

// La carpeta es privada: se baja con la clave. Para mostrar una foto adentro de la página.
const urlsArchivo = new Map();
export async function urlArchivo(ruta) {
  if (urlsArchivo.has(ruta)) return urlsArchivo.get(ruta);
  const r = await fetch(`${SUPABASE_URL}/storage/v1/object/${CARPETA_ACTAS}/${ruta}`, { headers: HDR });
  if (!r.ok) throw new Error(`No se pudo abrir el archivo (${r.status}).`);
  const url = URL.createObjectURL(await r.blob());
  urlsArchivo.set(ruta, url);
  return url;
}

// La carpeta es privada: se baja con la clave y se abre en una pestaña nueva.
export async function abrirActa(ruta) {
  const ventana = window.open('', '_blank');
  const r = await fetch(`${SUPABASE_URL}/storage/v1/object/${CARPETA_ACTAS}/${ruta}`, { headers: HDR });
  if (!r.ok) { ventana?.close(); throw new Error(`No se pudo abrir el acta (${r.status}).`); }
  const url = URL.createObjectURL(await r.blob());
  if (ventana) ventana.location.href = url; else window.open(url, '_blank');
}

// ── Reglas de la grilla ─────────────────────────────────────────────────────
// Estado de un mes en la grilla: '' | 'plan' (X) | 'plan-real' (X en verde) | 'real' (verde sin X).
export function estadoMes(fila, mes) {
  const p = (fila.meses_plan || []).includes(mes), r = (fila.meses_real || []).includes(mes);
  return p && r ? 'plan-real' : p ? 'plan' : r ? 'real' : '';
}

// La X (planificada) y el verde (realizada) son independientes: se puede planificar en enero y
// realizar en febrero. Al tocar un mes: vacío → X → X en verde → verde sin X → vacío.
export function siguienteEstadoMes(fila, mes) {
  const plan = new Set(fila.meses_plan || []), real = new Set(fila.meses_real || []);
  const e = estadoMes(fila, mes);
  if (e === '') plan.add(mes);
  else if (e === 'plan') real.add(mes);
  else if (e === 'plan-real') plan.delete(mes);
  else real.delete(mes);
  const orden = s => [...s].sort((a, b) => a - b);
  return { meses_plan: orden(plan), meses_real: orden(real) };
}

export function resumenAnio(filas) {
  return { total: filas.length, realizadas: filas.filter(f => (f.meses_real || []).length).length };
}

// ── Actas de capacitación (F-37) dentro de cada fila del plan ──────────────
// `actas` de iso_cap_plan es una lista de actas firmadas:
//   { fecha, titulo, minutos, instructor, objetivo, eficacia_forma, eficacia_resultado,
//     curso_resultado, eficacia_responsable, observaciones,
//     asistentes: [{ legajo, empresa, nombre, puesto }],   (sin legajo = externo)
//     imagenes:   [{ ruta, nombre }] }                     (fotos o PDF en la carpeta privada)
// Las filas viejas tenían solo { ruta, nombre } (un archivo adjunto): se leen como un acta sin datos.
export function actasDe(fila) {
  return (fila?.actas || []).map(a => (a && a.imagenes ? a : { imagenes: a?.ruta ? [{ ruta: a.ruta, nombre: a.nombre }] : [], asistentes: [] }));
}

export function guardarActasFila(fila, actas) {
  return guardarPlan({ id: fila.id, actas });
}

// Plantel para elegir asistentes (activos e inactivos: un acta vieja puede tener gente que ya no está).
export function obtenerPlantelCap() {
  return sbTraerTodoCache('empleados?select=legajo,empresa,apellido_y_nombre,desc_puesto,activo&order=apellido_y_nombre.asc');
}

// Sube una foto o PDF del acta y devuelve { ruta, nombre } para guardarlo en `imagenes`.
export async function subirArchivoActa(archivo) {
  const ext = (archivo.name.split('.').pop() || 'jpg').toLowerCase().replace(/[^a-z0-9]/g, '');
  const ruta = `actas/${Date.now()}-${Math.random().toString(36).slice(2, 8)}.${ext}`;
  const r = await fetch(`${SUPABASE_URL}/storage/v1/object/${CARPETA_ACTAS}/${ruta}`, {
    method: 'POST',
    headers: { ...HDR, 'Content-Type': archivo.type || 'application/octet-stream', 'x-upsert': 'true' },
    body: archivo,
  });
  if (!r.ok) throw new Error(`No se pudo subir "${archivo.name}" (${r.status}).`);
  return { ruta, nombre: archivo.name };
}

export const borrarArchivoActa = borrarArchivo;

// Clave de una persona en las actas: legajo+empresa si es del plantel, si no el nombre escrito.
export const clavePersonaCap = a => (a.legajo ? `${a.legajo}|${a.empresa}` : `x|${(a.nombre || '').trim().toLowerCase()}`);

export const horasActa = a => (Number(a.minutos) || 0) / 60;
