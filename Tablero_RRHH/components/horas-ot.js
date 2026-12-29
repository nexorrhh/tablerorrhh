// Horas y Presentismo → Horas por OT.
// Carga el reporte "Capataz" (Gestión Personalizada PCP) y arma un informe de horas
// con/sin Orden de Trabajo, con desglose Mes → OT → Tarea.

import { SUPABASE_URL, SUPABASE_ANON_KEY } from '../data/fuentes.js';
import { obtenerClasificacionPuestos, tipoPuesto } from '../data/clasificacion-puestos.js';
import { sbGet, sbRpc, sbTraerTodo, sbTraerTodoCache, invalidarCache } from '../data/supabase-rest.js';
import { renderizarHorasSinOT } from './horas-sin-ot.js';

const HDR    = { apikey: SUPABASE_ANON_KEY, Authorization: `Bearer ${SUPABASE_ANON_KEY}` };
const HDR_JSON = { ...HDR, 'Content-Type': 'application/json', Prefer: 'return=minimal' };

const MESES = ['Enero','Febrero','Marzo','Abril','Mayo','Junio','Julio','Agosto','Septiembre','Octubre','Noviembre','Diciembre'];
const MESES_CORTO = ['Ene','Feb','Mar','Abr','May','Jun','Jul','Ago','Sep','Oct','Nov','Dic'];
const SIN_OT = '__SIN_OT__';

function eP(s) { return (s || '').replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;'); }
function fmtPeriodo(p) { const [y, m] = p.split('-'); return `${MESES[+m - 1]} ${y}`; }
function fmtPeriodoCorto(p) { const [y, m] = p.split('-'); return `${MESES_CORTO[+m - 1]} ${y}`; }
// Fecha pura 'YYYY-MM-DD' (o null si Capataz no la trajo para esa fila) — partir a mano,
// new Date() puede correr el día para atrás por huso horario.
function diaCorto(fechaStr) {
  if (!fechaStr) return 'Sin fecha';
  const [, m, d] = fechaStr.split('-');
  return `${+d} ${MESES_CORTO[+m - 1]}`;
}
function fmtNum(n) { return Math.round(n || 0).toLocaleString('es-AR'); }
function pct(a, b) { return b > 0 ? Math.round(a / b * 100) : 0; }

// Convierte serial de fecha Excel a YYYY-MM-DD
function serialAFecha(serial) {
  const d = new Date(Date.UTC(1899, 11, 30) + serial * 86400000);
  return d.toISOString().slice(0, 10);
}


// Legajos de Capataz que en realidad son una entidad (empresa/vehículo) y no una persona:
// sus "horas" son costeo agregado, no tiempo de nadie. Se identifican porque el nombre no
// tiene el formato "Apellido, Nombre" (no tiene coma) — a diferencia de cualquier empleado real.
function esEntidadNoPersona(nombre) {
  return !String(nombre || '').includes(',');
}

// Ningún empleado puede trabajar más de este número de horas en un solo día. Por encima de
// esto, la fila de Capataz es una carga acumulada (costeo de proyecto, uso de vehículo, etc.),
// no horas de asistencia de ese día puntual — se guarda pero se excluye de los totales.
export const UMBRAL_HORAS_ANOMALAS = 16;

// Comoing usa en Capataz el mismo legajo que en Tango pero corrido +13000 (ej. legajo Tango 62
// = legajo Capataz 13062 = Riquelme, Víctor Hugo, verificado por nombre). Cimomet usa el mismo
// legajo en los dos sistemas. Sin este ajuste, el legajo de Comoing nunca matchea contra Tango.
function empresaYLegajo(legajoCapataz) {
  if (legajoCapataz >= 13000 && legajoCapataz <= 13999) {
    return { empresa: 'COMOING', legajo: legajoCapataz - 13000 };
  }
  return { empresa: 'CIMOMET', legajo: legajoCapataz };
}

// ── Parser del archivo "Capataz" ──────────────────────────────────────────────
// Recibe el workbook ya leído (no el buffer crudo) para que quien detecta el tipo de
// archivo (Cargar datos) pueda leerlo una sola vez y decidir a qué parser mandarlo.
export function parsearExcelOT(wb) {
  if (typeof XLSX === 'undefined') throw new Error('SheetJS no disponible. Recargá la página.');

  const ws = wb.Sheets[wb.SheetNames[0]];
  const filas = XLSX.utils.sheet_to_json(ws, { header: 1, defval: '' });
  if (filas.length < 2) throw new Error('El archivo no tiene datos suficientes');

  const headers = filas[0].map(h => String(h).trim());
  const col = name => headers.findIndex(h => h.toLowerCase() === name.toLowerCase());
  const C = {
    legajo: col('legajo'), nombre: col('nombre'), horas: col('HS'),
    fecha: col('fecha_ini'), mes: col('mes'), quin: col('Quin'),
    opCod: col('n_operacio'), operacion: col('opercacion'), productiva: col('productiva'),
    proyNum: col('num_proye'), proyNom: col('nom_proy'), cliente: col('cliente'),
    tComp: col('t_comp'), nOt: col('n_ot'),
  };
  const faltantes = Object.entries(C).filter(([, v]) => v === -1).map(([k]) => k);
  if (faltantes.length) throw new Error(`Columnas no encontradas: ${faltantes.join(', ')}`);
  // Observación (ej. "ot 1", "ot d"): opcional — los Excel viejos no la traen. Capataz
  // exporta el encabezado truncado ("observacio"), así que se busca por prefijo.
  const colObs = headers.findIndex(h => h.toLowerCase().startsWith('observ'));

  const filasOut = [];
  let entidadesExcluidas = 0;
  let anomalias = 0;
  for (let i = 1; i < filas.length; i++) {
    const f = filas[i];
    const nombreCapataz = String(f[C.nombre] ?? '').trim() || null;
    if (esEntidadNoPersona(nombreCapataz)) { entidadesExcluidas++; continue; }

    const legajoCapataz = +String(f[C.legajo] ?? '').trim() || null;
    const horas  = +f[C.horas] || 0;
    if (!horas || !legajoCapataz) continue;
    const { empresa, legajo } = empresaYLegajo(legajoCapataz);

    const mesRaw = String(f[C.mes] ?? '').trim();
    if (mesRaw.length < 6) continue;
    const anio = +mesRaw.slice(0, 4), mesNum = +mesRaw.slice(4, 6);
    if (!anio || !mesNum) continue;
    const periodo = `${anio}-${String(mesNum).padStart(2, '0')}-01`;

    const fechaSerial = f[C.fecha];
    const fecha = typeof fechaSerial === 'number' ? serialAFecha(fechaSerial) : null;

    const tComp = String(f[C.tComp] ?? '').trim();
    // n_ot viene con ceros a la izquierda (ej. "000000000550") — se recorta al número real de OT.
    const otRaw = String(f[C.nOt] ?? '').trim();
    const ot = tComp === 'O/T' ? (otRaw.replace(/^0+(?=\d)/, '') || null) : null;

    const anomalo = horas > UMBRAL_HORAS_ANOMALAS;
    if (anomalo) anomalias++;

    filasOut.push({
      periodo, fecha,
      quincena:          String(f[C.quin] ?? '').trim() || null,
      empresa,
      legajo,
      nombre:            nombreCapataz,
      operacion_codigo:  String(f[C.opCod] ?? '').trim() || null,
      operacion:         String(f[C.operacion] ?? '').trim() || 'SIN OPERACIÓN',
      productiva:        ['1', 'true'].includes(String(f[C.productiva] ?? '').trim().toLowerCase()),
      proyecto_num:      String(f[C.proyNum] ?? '').trim() || null,
      proyecto_nombre:   String(f[C.proyNom] ?? '').trim() || null,
      cliente:           String(f[C.cliente] ?? '').trim() || null,
      tipo_comprobante:  tComp || null,
      ot,
      horas,
      anomalo,
      // Viene con muchos espacios de relleno: se recorta y se colapsan los espacios.
      observacion:       colObs === -1 ? null : (String(f[colObs] ?? '').replace(/\s+/g, ' ').trim() || null),
    });
  }
  if (!filasOut.length) throw new Error('No se encontraron filas válidas en el archivo');
  return { filas: filasOut, entidadesExcluidas, anomalias };
}

export async function guardarEnSupabase(filas) {
  const periodos = [...new Set(filas.map(f => f.periodo))].sort();
  // Camino principal: un mes por vez, cada uno en su propia transacción
  // (sql/cargas_atomicas.sql). Antes se mandaba el archivo entero en una sola llamada y,
  // con ~16 meses (17.000+ filas), superaba el límite de 3 s de Supabase y se cancelaba.
  // Así cada mes queda reemplazado entero o no se toca; si uno falla, los anteriores ya
  // quedaron bien y "Reintentar" los vuelve a reemplazar sin duplicar.
  const guardados = [];
  try {
    for (const periodo of periodos) {
      await sbRpc('rrhh_cargar_horas_ot', { p_periodos: [periodo], p_filas: filas.filter(f => f.periodo === periodo) });
      guardados.push(periodo);
    }
    invalidarCache();
    return;
  } catch (e) {
    invalidarCache();
    // Solo se usa el método por lotes si la función todavía no está instalada.
    if (!guardados.length && /PGRST202|Supabase 404/.test(e.message)) {
      console.warn('rrhh_cargar_horas_ot no instalada; se usa la carga por lotes (no atómica).');
    } else {
      const fallo = periodos[guardados.length];
      const ok = guardados.length ? ` Se guardaron bien ${guardados.length} de ${periodos.length} meses (hasta ${fmtPeriodo(guardados[guardados.length - 1])}).` : ' No se guardó ningún mes.';
      throw new Error(`Falló al guardar ${fmtPeriodo(fallo)}: ${e.message}.${ok} Podés reintentar: lo ya guardado se reemplaza sin duplicar.`);
    }
  }
  // Si todavía no se corrió sql/horas_ot_observacion.sql, la columna no existe y el insert
  // fallaría DESPUÉS de borrar el período: se verifica antes y, si falta, se guarda sin ella.
  if (!(await existeColumnaObservacion())) {
    filas = filas.map(({ observacion, ...resto }) => resto);
  }
  // Reemplazar por período — no acumula duplicados si se vuelve a subir el mismo mes.
  const rDel = await fetch(`${SUPABASE_URL}/rest/v1/horas_ot_detalle?periodo=in.(${periodos.join(',')})`, {
    method: 'DELETE', headers: HDR,
  });
  if (!rDel.ok) throw new Error(`Error al reemplazar el período (HTTP ${rDel.status}); no se guardó nada.`);
  invalidarCache();
  const BATCH = 500;
  for (let i = 0; i < filas.length; i += BATCH) {
    const lote = filas.slice(i, i + BATCH);
    const r = await fetch(`${SUPABASE_URL}/rest/v1/horas_ot_detalle`, {
      method: 'POST', headers: HDR_JSON, body: JSON.stringify(lote),
    });
    if (!r.ok) throw new Error(`Error al guardar (HTTP ${r.status})`);
  }
}

// ¿Ya existe la columna "observacion" en horas_ot_detalle? (sql/horas_ot_observacion.sql)
let columnaObservacion = null;
export async function existeColumnaObservacion() {
  if (columnaObservacion === null) {
    try {
      await sbGet('horas_ot_detalle?select=observacion&limit=1');
      columnaObservacion = true;
    } catch (e) {
      // Solo "la columna no existe" significa que falta el SQL; cualquier otro error
      // (red, etc.) se propaga y no se guarda el resultado, para reintentar después.
      if (!/observacion/.test(e.message)) throw e;
      columnaObservacion = false;
    }
  }
  return columnaObservacion;
}

// Lee horas por OT incluyendo la observación si la columna ya existe en la base.
// `select` es la lista de columnas sin observación.
export async function traerHorasOT(filtro, select) {
  const conObs = await existeColumnaObservacion();
  return sbTraerTodo(`horas_ot_detalle?${filtro}&select=${select}${conObs ? ',observacion' : ''}&order=id.asc`);
}

const SELECT_OT = 'periodo,fecha,legajo,empresa,nombre,operacion,proyecto_nombre,cliente,ot,horas,anomalo';

// Las filas anómalas (>16h en un día, ver UMBRAL_HORAS_ANOMALAS) se guardan en la base para
// no perder el dato, pero se excluyen acá de todo el informe — no son horas de asistencia
// reales de ese día. Quedan visibles en Horas y Presentismo → Cruce de Horas.
//
// El personal mensual no usa Capataz como su forma habitual de registrar horas — a veces carga
// algo, a veces no, de forma inconsistente (mismo criterio que en Horas y Presentismo → Cruce de
// Horas). Esas cargas esporádicas no son horas de OT reales de ese puesto: se excluyen acá
// enteras para no ensuciar el informe con datos parciales.
async function cargarFilasOT() {
  // sbTraerTodo lanza error si una página falla: antes devolvía datos parciales como
  // si estuvieran completos, y si fallaba empleados se mezclaba el personal mensual.
  const [rows, empleados, mapaClasif] = await Promise.all([
    sbTraerTodo(`horas_ot_detalle?select=${SELECT_OT}&order=periodo.asc,id.asc`),
    sbTraerTodoCache('empleados?select=legajo,empresa,desc_puesto&order=id.asc'),
    obtenerClasificacionPuestos(),
  ]);
  const tipoPorClave = new Map(); // `${empresa}|${legajo}` -> 'mensual' | 'quincenal' | 'sin_asignar'
  empleados.forEach(e => tipoPorClave.set(`${e.empresa}|${e.legajo}`, tipoPuesto(e.desc_puesto, mapaClasif)));
  return rows.filter(f => !f.anomalo && tipoPorClave.get(`${f.empresa}|${f.legajo}`) !== 'mensual');
}

// ── Componente principal ──────────────────────────────────────────────────────
export async function renderizarHorasOT(contenedor) {
  contenedor.innerHTML = '<div class="pres__loading">Cargando…</div>';

  let filas = [];
  try {
    filas = await cargarFilasOT();
  } catch {
    contenedor.innerHTML = `<div class="pres__vacio">No se pudieron cargar los datos.</div>`;
    return;
  }

  let modo = 'ot'; // 'ot' = desglose por OT; 'sinot' = horas sin OT esperadas / a revisar
  let periodoActivo = null;
  let vistaOT       = null; // null = nivel "por OT"; string = nivel "por tarea" dentro de esa OT (o SIN_OT)
  let vistaTarea    = null; // null = sin entrar a una tarea; string = nivel "por persona" dentro de esa tarea
  // Declarado acá (no más abajo, junto a dibujarGrafico) porque el primer render() —un par
  // de líneas más abajo— ya puede llamar a dibujarGrafico si hay datos cargados, y una
  // declaración `let` más tardía en el mismo scope revienta con "no se puede acceder antes
  // de la inicialización" (temporal dead zone) apenas hay algún período con datos.
  let chartActivo = null;

  function periodos() { return [...new Set(filas.map(f => f.periodo))].sort(); }

  function filasDelPeriodo(p) { return filas.filter(f => f.periodo === p); }

  function totalesPeriodo(p) {
    const fs = filasDelPeriodo(p);
    const conOT = fs.filter(f => f.ot != null).reduce((s, f) => s + f.horas, 0);
    const total = fs.reduce((s, f) => s + f.horas, 0);
    return { total, conOT, sinOT: total - conOT };
  }

  function otsDelPeriodo(p) {
    const mapa = new Map(); // ot -> { horas, cliente, proyecto }
    filasDelPeriodo(p).filter(f => f.ot != null).forEach(f => {
      if (!mapa.has(f.ot)) mapa.set(f.ot, { horas: 0, cliente: f.cliente, proyecto: f.proyecto_nombre });
      const x = mapa.get(f.ot);
      x.horas += f.horas;
      if (!x.cliente && f.cliente) x.cliente = f.cliente;
      if (!x.proyecto && f.proyecto_nombre) x.proyecto = f.proyecto_nombre;
    });
    return [...mapa.entries()].map(([ot, v]) => ({ ot, ...v })).sort((a, b) => b.horas - a.horas);
  }

  function tareasDe(p, ot) {
    const fs = filasDelPeriodo(p).filter(f => (ot === SIN_OT ? f.ot == null : f.ot === ot));
    const mapa = new Map();
    fs.forEach(f => mapa.set(f.operacion, (mapa.get(f.operacion) || 0) + f.horas));
    return [...mapa.entries()].map(([operacion, horas]) => ({ operacion, horas })).sort((a, b) => b.horas - a.horas);
  }

  // Personas que cargaron horas en una tarea puntual (dentro de una OT o "Sin OT"), con el
  // desglose día a día de cada una — para no tener que abrir 1375h en una lista plana.
  function personasDeTarea(p, ot, operacion) {
    const fs = filasDelPeriodo(p).filter(f => (ot === SIN_OT ? f.ot == null : f.ot === ot) && f.operacion === operacion);
    const mapa = new Map(); // "empresa|legajo" -> { legajo, empresa, nombre, horas, dias: Map(fecha -> horas) }
    fs.forEach(f => {
      const key = `${f.empresa}|${f.legajo}`;
      if (!mapa.has(key)) mapa.set(key, { legajo: f.legajo, empresa: f.empresa, nombre: f.nombre, horas: 0, dias: new Map() });
      const x = mapa.get(key);
      x.horas += f.horas;
      x.dias.set(f.fecha, (x.dias.get(f.fecha) || 0) + f.horas);
    });
    return [...mapa.values()]
      .map(x => ({ ...x, dias: [...x.dias.entries()].sort((a, b) => a[0].localeCompare(b[0])) }))
      .sort((a, b) => b.horas - a.horas);
  }

  render();

  // ── Render principal ─────────────────────────────────────────────────────
  function render() {
    const pers = periodos();
    if (!periodoActivo || !pers.includes(periodoActivo)) periodoActivo = pers[pers.length - 1] || null;

    if (!pers.length) {
      contenedor.innerHTML = `<div class="pres__vacio">No hay datos de Capataz cargados. Usá la pestaña "Cargar datos" para importar el archivo.</div>`;
      return;
    }

    const totalGeneral = filas.reduce((s, f) => s + f.horas, 0);
    const conOTGeneral  = filas.filter(f => f.ot != null).reduce((s, f) => s + f.horas, 0);
    const sinOTGeneral  = totalGeneral - conOTGeneral;
    const otsActivas    = new Set(filas.filter(f => f.ot != null).map(f => f.ot)).size;

    contenedor.innerHTML = `
      <div class="pres-ficha__modo-switch" role="tablist" aria-label="Elegir vista">
        <button class="pres-ficha__modo-btn ${modo === 'ot' ? 'pres-ficha__modo-btn--activo' : ''}" data-hot-modo="ot" type="button" role="tab" aria-selected="${modo === 'ot'}">Desglose por OT</button>
        <button class="pres-ficha__modo-btn ${modo === 'sinot' ? 'pres-ficha__modo-btn--activo' : ''}" data-hot-modo="sinot" type="button" role="tab" aria-selected="${modo === 'sinot'}">Horas sin OT</button>
      </div>
      <div class="pres__personas-wrap" id="hot-vista">
        ${modo === 'ot' ? informeHtml(pers, totalGeneral, conOTGeneral, sinOTGeneral, otsActivas) : ''}
      </div>
    `;
    contenedor.querySelectorAll('[data-hot-modo]').forEach(btn => btn.addEventListener('click', () => {
      if (btn.dataset.hotModo === modo) return;
      modo = btn.dataset.hotModo;
      render();
    }));

    if (modo === 'sinot') {
      if (chartActivo) { chartActivo.destroy(); chartActivo = null; }
      renderizarHorasSinOT(contenedor.querySelector('#hot-vista'), filas);
      return;
    }
    wireInforme(pers);
    dibujarGrafico(pers);
  }

  // ── Informe visual ────────────────────────────────────────────────────────
  function informeHtml(pers, totalGeneral, conOTGeneral, sinOTGeneral, otsActivas) {
    return `
      <section class="pind__sec" style="margin-top:var(--espacio-m)">
        <div class="pind__kpis">
          <div class="pind__kpi">
            <span class="pind__kpi-num">${fmtNum(totalGeneral)}h</span>
            <span class="pind__kpi-lbl">Total de horas</span>
            <span class="pind__kpi-sub">${fmtPeriodoCorto(pers[0])} – ${fmtPeriodoCorto(pers[pers.length - 1])}</span>
          </div>
          <div class="pind__kpi">
            <span class="pind__kpi-num" style="color:#185FA5">${fmtNum(conOTGeneral)}h</span>
            <span class="pind__kpi-lbl">Con OT</span>
            <span class="pind__kpi-sub">${pct(conOTGeneral, totalGeneral)}% del total</span>
          </div>
          <div class="pind__kpi">
            <span class="pind__kpi-num" style="color:#E07B39">${fmtNum(sinOTGeneral)}h</span>
            <span class="pind__kpi-lbl">Sin OT</span>
            <span class="pind__kpi-sub">${pct(sinOTGeneral, totalGeneral)}% del total</span>
          </div>
          <div class="pind__kpi">
            <span class="pind__kpi-num">${otsActivas}</span>
            <span class="pind__kpi-lbl">OTs activas</span>
            <span class="pind__kpi-sub">en todo el período</span>
          </div>
        </div>

        <div class="hot__graf-wrap">
          <canvas id="hot-chart" height="90"></canvas>
        </div>

        <div class="pind__grupo-header" style="margin-top:var(--espacio-l)">
          <div class="pind__grupo-header-izq">
            <h2 class="pind__grupo-titulo">Desglose</h2>
          </div>
          <select class="pind__per-filtro" id="hot-per-sel">
            ${[...pers].reverse().map(p => `<option value="${p}" ${p === periodoActivo ? 'selected' : ''}>${fmtPeriodo(p)}</option>`).join('')}
          </select>
        </div>

        <div id="hot-panel">${panelHtml()}</div>
      </section>
    `;
  }

  function panelHtml() {
    if (!periodoActivo) return '';
    if (vistaOT == null) return panelOTsHtml();
    if (vistaTarea == null) return panelTareasHtml();
    return panelPersonasHtml();
  }

  function panelOTsHtml() {
    const { total, conOT, sinOT } = totalesPeriodo(periodoActivo);
    const ots = otsDelPeriodo(periodoActivo);
    const maxV = Math.max(sinOT, ...ots.map(o => o.horas), 1);

    const filaSinOT = sinOT > 0 ? `
      <div class="hot__row" data-ot="${SIN_OT}">
        <div class="hot__row-main">
          <span class="hot__pill hot__pill--sin">Sin OT</span>
          <div class="pind__bar-cell"><div class="pind__bar-fill" style="width:${pct(sinOT, maxV)}%;background:#E07B39"></div></div>
        </div>
        <div class="hot__row-val">
          <span class="hot__row-hs">${fmtNum(sinOT)}h</span>
          <span class="hot__row-pct">${pct(sinOT, total)}%</span>
        </div>
      </div>` : '';

    const filasOT = ots.map(o => `
      <div class="hot__row" data-ot="${eP(o.ot)}">
        <div class="hot__row-main">
          <span class="hot__pill hot__pill--ot">OT ${eP(o.ot)}</span>
          ${o.cliente || o.proyecto ? `<span class="hot__row-sub">${eP(o.proyecto || '')}${o.proyecto && o.cliente ? ' · ' : ''}${eP(o.cliente || '')}</span>` : ''}
          <div class="pind__bar-cell"><div class="pind__bar-fill" style="width:${pct(o.horas, maxV)}%;background:#185FA5"></div></div>
        </div>
        <div class="hot__row-val">
          <span class="hot__row-hs">${fmtNum(o.horas)}h</span>
          <span class="hot__row-pct">${pct(o.horas, total)}%</span>
        </div>
      </div>`).join('');

    return `
      <p class="hot__crumb"><span class="hot__crumb-activo">${fmtPeriodo(periodoActivo)}</span></p>
      <p class="hot__sec-hdr">Desglose por OT — clic para ver las tareas</p>
      ${filaSinOT}${filasOT}
      <div class="hot__pie">
        <span>${ots.length} OT${ots.length !== 1 ? 's' : ''} activa${ots.length !== 1 ? 's' : ''} este período</span>
        <span class="hot__pie-tot">Total ${fmtNum(total)}h</span>
      </div>
    `;
  }

  function panelTareasHtml() {
    const esSinOT = vistaOT === SIN_OT;
    const tareas = tareasDe(periodoActivo, vistaOT);
    const total = tareas.reduce((s, t) => s + t.horas, 0);
    const maxV = tareas[0]?.horas || 1;
    const { cliente, proyecto } = (() => {
      if (esSinOT) return {};
      const o = otsDelPeriodo(periodoActivo).find(x => x.ot === vistaOT);
      return { cliente: o?.cliente, proyecto: o?.proyecto };
    })();

    return `
      <p class="hot__crumb">
        <span class="hot__crumb-link" data-volver="raiz">${fmtPeriodo(periodoActivo)}</span>
        <span class="hot__crumb-sep">›</span>
        <span class="hot__crumb-activo">${esSinOT ? 'Sin OT' : 'OT ' + eP(vistaOT)}</span>
      </p>
      ${!esSinOT && (cliente || proyecto) ? `<p class="hot__sub">${eP(proyecto || '')}${proyecto && cliente ? ' · ' : ''}${eP(cliente || '')}</p>` : ''}
      <p class="hot__sec-hdr">Tareas que insumieron horas — clic para ver por persona</p>
      ${tareas.map((t, i) => `
        <div class="hot__row" data-tarea="${eP(t.operacion)}">
          <div class="hot__row-main">
            <span class="hot__dot" style="background:${DOT_COLORS[i % DOT_COLORS.length]}"></span>
            <span class="hot__row-txt">${eP(t.operacion)}</span>
            <div class="pind__bar-cell"><div class="pind__bar-fill" style="width:${pct(t.horas, maxV)}%;background:${DOT_COLORS[i % DOT_COLORS.length]}"></div></div>
          </div>
          <div class="hot__row-val">
            <span class="hot__row-hs">${fmtNum(t.horas)}h</span>
            <span class="hot__row-pct">${pct(t.horas, total)}%</span>
          </div>
        </div>`).join('')}
      <div class="hot__pie">
        <span>${tareas.length} tarea${tareas.length !== 1 ? 's' : ''}</span>
        <span class="hot__pie-tot">Total ${fmtNum(total)}h</span>
      </div>
    `;
  }

  // Horas por persona dentro de una tarea, ordenadas de mayor a menor — el detalle día a día
  // de cada una queda plegado (clic en la fila) para no volcar de entrada una lista enorme.
  function panelPersonasHtml() {
    const esSinOT = vistaOT === SIN_OT;
    const personas = personasDeTarea(periodoActivo, vistaOT, vistaTarea);
    const total = personas.reduce((s, p) => s + p.horas, 0);
    const maxV = personas[0]?.horas || 1;

    return `
      <p class="hot__crumb">
        <span class="hot__crumb-link" data-volver="raiz">${fmtPeriodo(periodoActivo)}</span>
        <span class="hot__crumb-sep">›</span>
        <span class="hot__crumb-link" data-volver="tareas">${esSinOT ? 'Sin OT' : 'OT ' + eP(vistaOT)}</span>
        <span class="hot__crumb-sep">›</span>
        <span class="hot__crumb-activo">${eP(vistaTarea)}</span>
      </p>
      <p class="hot__sec-hdr">Horas por persona — clic para ver el detalle día a día</p>
      ${personas.map((p, i) => `
        <div class="hot__row" data-persona-toggle="${i}">
          <div class="hot__row-main">
            <span class="hot__dot" style="background:${DOT_COLORS[i % DOT_COLORS.length]}"></span>
            <span class="hot__row-txt">${eP(p.nombre || ('Legajo ' + p.legajo))}</span>
            <span class="hot__row-sub">${p.empresa === 'CIMOMET' ? 'Cimomet' : 'Co.mo.ing'} · Leg. ${p.legajo}</span>
            <div class="pind__bar-cell"><div class="pind__bar-fill" style="width:${pct(p.horas, maxV)}%;background:${DOT_COLORS[i % DOT_COLORS.length]}"></div></div>
          </div>
          <div class="hot__row-val">
            <span class="hot__row-hs">${fmtNum(p.horas)}h</span>
            <span class="hot__row-pct">${pct(p.horas, total)}%</span>
          </div>
        </div>
        <div class="hot__dias-expand" id="hot-dias-${i}" hidden>
          ${p.dias.map(([fecha, horas]) => `<span class="hot__dia-chip">${diaCorto(fecha)} · ${fmtNum(horas)}h</span>`).join('')}
        </div>`).join('')}
      <div class="hot__pie">
        <span>${personas.length} persona${personas.length !== 1 ? 's' : ''}</span>
        <span class="hot__pie-tot">Total ${fmtNum(total)}h</span>
      </div>
    `;
  }

  // Duración del fundido al cambiar de mes en "Desglose" — tiene que coincidir con la
  // transición de opacidad definida en .hot__panel-fade (componentes.css).
  const DURACION_FADE_PANEL = 150;

  function wireInforme(pers) {
    const sel = contenedor.querySelector('#hot-per-sel');
    sel?.addEventListener('change', () => {
      periodoActivo = sel.value;
      vistaOT = null;
      vistaTarea = null;
      const panel = contenedor.querySelector('#hot-panel');
      panel.classList.add('hot__panel-fade');
      setTimeout(() => {
        panel.innerHTML = panelHtml();
        wirePanel();
        dibujarGrafico(pers);
        requestAnimationFrame(() => panel.classList.remove('hot__panel-fade'));
      }, DURACION_FADE_PANEL);
    });
    wirePanel();
  }

  function wirePanel() {
    const panel = contenedor.querySelector('#hot-panel');
    if (!panel) return;
    panel.querySelectorAll('[data-ot]').forEach(row => {
      row.addEventListener('click', () => {
        vistaOT = row.dataset.ot;
        vistaTarea = null;
        panel.innerHTML = panelHtml();
        wirePanel();
      });
    });
    panel.querySelectorAll('[data-tarea]').forEach(row => {
      row.addEventListener('click', () => {
        vistaTarea = row.dataset.tarea;
        panel.innerHTML = panelHtml();
        wirePanel();
      });
    });
    panel.querySelectorAll('[data-volver]').forEach(el => {
      el.addEventListener('click', () => {
        if (el.dataset.volver === 'raiz') { vistaOT = null; vistaTarea = null; }
        else if (el.dataset.volver === 'tareas') { vistaTarea = null; }
        panel.innerHTML = panelHtml();
        wirePanel();
      });
    });
    // Detalle día a día de una persona: solo se pliega/despliega, no navega de nivel.
    panel.querySelectorAll('[data-persona-toggle]').forEach(row => {
      row.addEventListener('click', () => {
        const expandEl = panel.querySelector(`#hot-dias-${row.dataset.personaToggle}`);
        if (!expandEl) return;
        const abriendo = expandEl.hidden;
        expandEl.hidden = !abriendo;
        row.classList.toggle('hot__row--activo', abriendo);
      });
    });
  }

  function dibujarGrafico(pers) {
    const canvas = contenedor.querySelector('#hot-chart');
    if (!canvas || typeof Chart === 'undefined') return;
    if (chartActivo) { chartActivo.destroy(); chartActivo = null; }

    const sinOT = pers.map(p => totalesPeriodo(p).sinOT);
    const conOT = pers.map(p => totalesPeriodo(p).conOT);
    const idxActivo = pers.indexOf(periodoActivo);

    chartActivo = new Chart(canvas.getContext('2d'), {
      type: 'bar',
      data: {
        labels: pers.map(fmtPeriodoCorto),
        datasets: [
          { label: 'Sin OT', data: sinOT, backgroundColor: pers.map((_, i) => i === idxActivo ? '#E07B39' : '#fce4a8'), stack: 's', borderSkipped: 'top' },
          { label: 'Con OT', data: conOT, backgroundColor: pers.map((_, i) => i === idxActivo ? '#185FA5' : '#b5d4f4'), stack: 's', borderRadius: 4, borderSkipped: 'bottom' },
        ],
      },
      options: {
        responsive: true, maintainAspectRatio: false,
        // mode:'index' + intersect:false: al pasar el mouse por cualquier punto de la columna de
        // un mes, el tooltip trae las DOS barras apiladas de ese mes (Sin OT y Con OT) juntas, no
        // solo el segmento puntual que está debajo del cursor.
        interaction: { mode: 'index', intersect: false },
        plugins: {
          legend: { position: 'top', labels: { boxWidth: 12 } },
          tooltip: {
            callbacks: {
              label: c => ` ${c.dataset.label}: ${fmtNum(c.parsed.y)}h`,
              footer: items => `Total: ${fmtNum(items.reduce((s, it) => s + it.parsed.y, 0))}h`,
            },
          },
        },
        scales: {
          x: { stacked: true, grid: { display: false } },
          y: { stacked: true, ticks: { callback: v => v >= 1000 ? (v / 1000) + 'K' : v }, grid: { color: 'rgba(0,0,0,0.06)' } },
        },
        onClick: (_, els) => {
          if (!els.length) return;
          periodoActivo = pers[els[0].index];
          vistaOT = null;
          vistaTarea = null;
          const sel = contenedor.querySelector('#hot-per-sel');
          if (sel) sel.value = periodoActivo;
          contenedor.querySelector('#hot-panel').innerHTML = panelHtml();
          wirePanel();
          dibujarGrafico(pers);
        },
      },
    });
  }
}

const DOT_COLORS = ['#185FA5', '#0F6E56', '#854F0B', '#4a3aa7', '#993C1D', '#028090', '#3B6D11', '#993556', '#5F5E5A'];
