// Horas y Presentismo → Horas por OT → Horas sin OT.
//
// La lista de puestos que no cargan OT NO está acá: vive en el Panel de Producción (tabla
// produccion_puestos_sin_ot) y se edita desde Planificación → Horas sin OT, así el Panel y el
// Tablero muestran lo mismo.
// mesesHistoria: cuántos meses de Capataz se muestran en "Mes a mes".
// mesesProyeccion: cuántos meses se proyectan, contando el mes en curso.

export const horasSinOTConfig = {
  mesesHistoria: 6,
  mesesProyeccion: 3,
};
