import { sbRpc } from './supabase-rest.js';

// Puestos que por su tarea nunca cargan horas a una OT (Mantenimiento, Camión, Pañol…). La lista
// vive en el Panel de Producción (tabla produccion_puestos_sin_ot, se edita en Planificación →
// Horas sin OT) para que las dos pantallas muestren lo mismo. Devuelve solo los activos.
export async function obtenerPuestosSinOT() {
  const filas = await sbRpc('produccion_listar_puestos_sin_ot', {}, { lectura: true });
  return (filas || []).filter(f => f.activo).map(f => f.puesto);
}
