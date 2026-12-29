// Horas y Presentismo → Horas por OT → Horas sin OT.
// Separa las horas sin OT de los quincenales (Capataz) en dos: las "esperadas", de los puestos que
// por su tarea nunca cargan una OT (lista compartida con el Panel de Producción), y el resto, "a revisar", que es lo que
// preocupa porque son horas de puestos productivos sin asignar. Para los puestos sin OT proyecta
// además el mínimo de horas sin OT de los próximos meses, con la misma jornada y el mismo
// ausentismo que Planificación → Proyección de horas.
import { horasSinOTConfig } from '../config/horas-sin-ot.js';
import { sbTraerTodoCache } from '../data/supabase-rest.js';
import { obtenerPuestosSinOT } from '../data/puestos-sin-ot.js';
import { cargarDatosProyeccion } from '../data/proyeccion-horas-datos.js';
import { periodoActual, sumarMeses, diasHabilesDelMes, capacidadPorPuesto, horasEnDias } from '../data/proyeccion-horas.js';
import { escaparHtml as e, htmlError } from './util.js';

const MESES = ['Enero', 'Febrero', 'Marzo', 'Abril', 'Mayo', 'Junio', 'Julio', 'Agosto', 'Septiembre', 'Octubre', 'Noviembre', 'Diciembre'];
const MESES_CORTOS = ['Ene', 'Feb', 'Mar', 'Abr', 'May', 'Jun', 'Jul', 'Ago', 'Sep', 'Oct', 'Nov', 'Dic'];
const SIN_PUESTO = 'Sin puesto en Plantel';

const norm = s => String(s || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').trim().toUpperCase();
const clave = (empresa, legajo) => `${empresa}|${Number(legajo)}`;
const fmtMes = p => `${MESES[+p.slice(5, 7) - 1]} ${p.slice(0, 4)}`;
const fmtMesCorto = p => `${MESES_CORTOS[+p.slice(5, 7) - 1]} ${p.slice(2, 4)}`;
const fmtHs = v => `${Math.round(v || 0).toLocaleString('es-AR')} h`;
const pct = (a, b) => (b > 0 ? Math.round(a / b * 100) : 0);

// Suma un valor en un Map (crea la clave si no está).
function sumar(mapa, k, v) { mapa.set(k, (mapa.get(k) || 0) + v); }

// Totales por mes ('YYYY-MM'): cargadas, con OT, sin OT, esperadas (puestos sin OT) y a revisar,
// con el detalle por puesto de cada parte.
function agruparPorMes(filas, puestoDe, esPuestoSinOT) {
  const meses = new Map();
  filas.forEach(f => {
    const mes = String(f.periodo).slice(0, 7);
    if (!meses.has(mes)) meses.set(mes, { total: 0, conOT: 0, sinOT: 0, esperadas: 0, revisar: 0, esperadasPorPuesto: new Map(), revisarPorPuesto: new Map() });
    const m = meses.get(mes);
    const horas = +f.horas || 0;
    m.total += horas;
    if (f.ot != null) { m.conOT += horas; return; }
    m.sinOT += horas;
    const puesto = puestoDe.get(clave(f.empresa, f.legajo)) || SIN_PUESTO;
    if (esPuestoSinOT(puesto)) { m.esperadas += horas; sumar(m.esperadasPorPuesto, norm(puesto), horas); return; }
    m.revisar += horas;
    if (!m.revisarPorPuesto.has(puesto)) m.revisarPorPuesto.set(puesto, { horas: 0, tareas: new Map(), personas: new Map() });
    const p = m.revisarPorPuesto.get(puesto);
    p.horas += horas;
    sumar(p.tareas, f.operacion || 'Sin operación', horas);
    sumar(p.personas, f.nombre || `Legajo ${f.legajo}`, horas);
  });
  return meses;
}

// Horas sin OT proyectadas por puesto (clave normalizada) y mes: jornada × días hábiles, menos el
// ausentismo histórico del puesto. null si no se pudo leer lo que hace falta para proyectar.
function proyectar(proy, esPuestoSinOT, meses) {
  if (!proy) return null;
  const cap = capacidadPorPuesto({
    empleados: proy.empleados.filter(x => esPuestoSinOT(x.desc_puesto)),
    resolverJornada: proy.resolverJornada, ausentismo: proy.ausentismo, aplicarAusentismo: true,
  });
  const porPuesto = new Map(); // puesto normalizado → { personas, porMes: Map(mes → horas) }
  cap.forEach(g => {
    const k = norm(g.puesto);
    if (!porPuesto.has(k)) porPuesto.set(k, { personas: 0, porMes: new Map() });
    const x = porPuesto.get(k);
    x.personas += g.personas.length;
    meses.forEach(mes => sumar(x.porMes, mes, horasEnDias(g.porDiaDisponible, diasHabilesDelMes(mes, proy.feriadosSet))));
  });
  return porPuesto;
}

export async function renderizarHorasSinOT(contenedor, filas) {
  contenedor.innerHTML = '<div class="pres__loading">Cargando…</div>';
  let empleados, proy, listaSinOT;
  try {
    [empleados, proy, listaSinOT] = await Promise.all([
      sbTraerTodoCache('empleados?select=legajo,empresa,desc_puesto&order=id.asc'),
      // La proyección es un agregado: si falla, el resto del informe se muestra igual.
      cargarDatosProyeccion().catch(err => { console.warn('Horas sin OT: sin proyección', err); return null; }),
      obtenerPuestosSinOT().catch(err => { err.esLista = true; throw err; }),
    ]);
  } catch (err) {
    contenedor.innerHTML = err.esLista
      ? htmlError('No se pudo leer la lista de puestos que no cargan OT. Se crea con la migración 0019 del Panel de Producción.', err.message)
      : htmlError('No se pudo leer el plantel para separar las horas por puesto.', err.message);
    return;
  }

  const cfg = horasSinOTConfig;
  const puestosSinOT = new Map(listaSinOT.map(p => [norm(p), p])); // normalizado → nombre para mostrar
  const esPuestoSinOT = p => puestosSinOT.has(norm(p));
  const puestoDe = new Map(empleados.map(x => [clave(x.empresa, x.legajo), (x.desc_puesto || '').trim()]));

  const porMes = agruparPorMes(filas, puestoDe, esPuestoSinOT);
  const mesesConDatos = [...porMes.keys()].sort().slice(-cfg.mesesHistoria);
  if (!mesesConDatos.length) {
    contenedor.innerHTML = '<div class="pres__vacio">No hay horas de Capataz cargadas.</div>';
    return;
  }

  const actual = periodoActual();
  const mesesReales = [-3, -2, -1].map(n => sumarMeses(actual, n));
  const mesesProy = Array.from({ length: cfg.mesesProyeccion }, (_, i) => sumarMeses(actual, i));
  const proyeccion = proyectar(proy, esPuestoSinOT, mesesProy);
  let mesActivo = mesesConDatos[mesesConDatos.length - 1];

  const listaPuestos = [...puestosSinOT.values()].join(', ');

  contenedor.innerHTML = `
    <div class="ph hso">
      <p class="ph__leyenda">Solo personal quincenal, con las horas que se cargan en Capataz.
        <b>Esperadas</b>: horas sin OT de los puestos que por su tarea no cargan OT (${e(listaPuestos || 'ninguno')}).
        <b>A revisar</b>: horas sin OT del resto de los puestos, que deberían ir a una OT o tener un motivo.</p>
      <div class="ph__filtros">
        <label class="hso__mes">Mes
          <select id="hso-mes" class="pind__per-filtro">
            ${[...mesesConDatos].reverse().map(m => `<option value="${m}" ${m === mesActivo ? 'selected' : ''}>${fmtMes(m)}</option>`).join('')}
          </select>
        </label>
      </div>
      <div id="hso-panel-mes"></div>

      <h3 class="hso__titulo">Mes a mes</h3>
      ${tablaMesAMes(porMes, mesesConDatos)}

      <h3 class="hso__titulo">Mínimo de horas sin OT: puestos que no cargan OT</h3>
      ${tablaMinimo(porMes, puestosSinOT, proyeccion, mesesReales, mesesProy, actual)}
      <p class="ph__nota">Real: horas sin OT cargadas en Capataz por las personas de ese puesto (según su puesto actual en Plantel).
        Proyectado: personas activas hoy × jornada × días hábiles del mes, menos el ausentismo histórico del puesto
        (la misma regla que Planificación → Proyección de horas). La lista de puestos se edita en el Panel de Producción → Planificación → Horas sin OT.</p>
    </div>`;

  const pintarMes = () => { contenedor.querySelector('#hso-panel-mes').innerHTML = panelMes(porMes.get(mesActivo), mesActivo); };
  contenedor.querySelector('#hso-mes').addEventListener('change', ev => { mesActivo = ev.target.value; pintarMes(); });
  pintarMes();
}

function panelMes(m, mes) {
  const puestos = [...m.revisarPorPuesto.entries()].sort((a, b) => b[1].horas - a[1].horas);
  return `
    <div class="ph__kpis">
      <div class="ph__kpi"><span class="ph__kpi-lbl">Horas cargadas</span><b>${fmtHs(m.total)}</b><span class="ph__kpi-sub">${fmtHs(m.conOT)} con OT (${pct(m.conOT, m.total)}%)</span></div>
      <div class="ph__kpi"><span class="ph__kpi-lbl">Sin OT</span><b>${fmtHs(m.sinOT)}</b><span class="ph__kpi-sub">${pct(m.sinOT, m.total)}% de las horas cargadas</span></div>
      <div class="ph__kpi"><span class="ph__kpi-lbl">Esperadas (puestos sin OT)</span><b>${fmtHs(m.esperadas)}</b><span class="ph__kpi-sub">${pct(m.esperadas, m.sinOT)}% de las horas sin OT</span></div>
      <div class="ph__kpi ph__kpi--destacado"><span class="ph__kpi-lbl">A revisar</span><b>${fmtHs(m.revisar)}</b><span class="ph__kpi-sub">${pct(m.revisar, m.total)}% de las horas cargadas</span></div>
    </div>
    <h3 class="hso__titulo">A revisar en ${fmtMes(mes)}: horas sin OT por puesto</h3>
    ${puestos.length ? `<div class="hso__lista">${puestos.map(([puesto, p]) => {
      const tareas = [...p.tareas.entries()].sort((a, b) => b[1] - a[1]);
      const personas = [...p.personas.entries()].sort((a, b) => b[1] - a[1]);
      return `
        <details class="hso__puesto">
          <summary>
            <span class="hso__caret" aria-hidden="true">▸</span>
            <span class="hso__puesto-nombre">${e(puesto)}</span>
            <span class="hso__barra"><span style="width:${pct(p.horas, puestos[0][1].horas)}%"></span></span>
            <b>${fmtHs(p.horas)}</b><span class="ph__gris">${pct(p.horas, m.revisar)}%</span>
          </summary>
          <div class="hso__detalle">
            <p class="hso__sub">En qué tarea</p>
            <div class="hso__chips">${tareas.map(([t, h]) => `<span class="hso__chip">${e(t)} <b>${fmtHs(h)}</b></span>`).join('')}</div>
            <p class="hso__sub">Quién (${personas.length})</p>
            <div class="hso__chips">${personas.map(([n, h]) => `<span class="hso__chip">${e(n)} <b>${fmtHs(h)}</b></span>`).join('')}</div>
          </div>
        </details>`;
    }).join('')}</div>` : '<p class="ph__nota">Este mes no hay horas sin OT fuera de los puestos que no cargan OT.</p>'}`;
}

function tablaMesAMes(porMes, meses) {
  return `
    <div class="ph__scroll">
      <table class="ph__tabla">
        <thead><tr><th>Mes</th><th>Horas cargadas</th><th>Con OT</th><th>Sin OT</th><th>Esperadas</th><th>A revisar</th><th>% a revisar</th></tr></thead>
        <tbody>
          ${[...meses].reverse().map(mes => {
            const m = porMes.get(mes);
            return `<tr><td>${fmtMes(mes)}</td><td>${fmtHs(m.total)}</td><td>${fmtHs(m.conOT)}</td><td>${fmtHs(m.sinOT)}</td>
              <td>${fmtHs(m.esperadas)}</td><td><b>${fmtHs(m.revisar)}</b></td><td>${pct(m.revisar, m.total)}%</td></tr>`;
          }).join('')}
        </tbody>
      </table>
    </div>`;
}

function tablaMinimo(porMes, puestosSinOT, proyeccion, mesesReales, mesesProy, actual) {
  const real = (k, mes) => porMes.get(mes)?.esperadasPorPuesto.get(k) || 0;
  const proy = (k, mes) => proyeccion?.get(k)?.porMes.get(mes) || 0;
  const celdaProy = (k, mes) => {
    if (!proyeccion) return '—';
    const r = mes === actual ? real(k, mes) : null;
    return `${fmtHs(proy(k, mes))}${r != null ? `<br><span class="ph__gris">real hasta hoy ${fmtHs(r)}</span>` : ''}`;
  };
  const filas = [...puestosSinOT.entries()].map(([k, nombre]) => `
    <tr><td><b>${e(nombre)}</b> <span class="ph__gris">· ${proyeccion ? (proyeccion.get(k)?.personas || 0) : '?'} pers.</span></td>
      ${mesesReales.map(mes => `<td>${fmtHs(real(k, mes))}</td>`).join('')}
      ${mesesProy.map(mes => `<td class="ph__azul">${celdaProy(k, mes)}</td>`).join('')}</tr>`).join('');
  const claves = [...puestosSinOT.keys()];
  const sumaReal = mes => claves.reduce((s, k) => s + real(k, mes), 0);
  const sumaProy = mes => claves.reduce((s, k) => s + proy(k, mes), 0);
  return `
    <div class="ph__scroll">
      <table class="ph__tabla">
        <thead><tr><th>Puesto</th>
          ${mesesReales.map(mes => `<th>${fmtMesCorto(mes)}<span class="ph__tag ph__tag--col ph__tag--real">real</span></th>`).join('')}
          ${mesesProy.map(mes => `<th>${fmtMesCorto(mes)}<span class="ph__tag ph__tag--col ${mes === actual ? 'ph__tag--curso' : ''}">${mes === actual ? 'en curso' : 'proyectado'}</span></th>`).join('')}
        </tr></thead>
        <tbody>
          ${filas}
          <tr class="ph__fila-total"><td>Mínimo sin OT</td>
            ${mesesReales.map(mes => `<td>${fmtHs(sumaReal(mes))}</td>`).join('')}
            ${mesesProy.map(mes => `<td class="ph__azul">${proyeccion ? fmtHs(sumaProy(mes)) : '—'}</td>`).join('')}</tr>
        </tbody>
      </table>
    </div>
    ${proyeccion ? '' : '<p class="ph__nota">No se pudo calcular la proyección (falló la lectura del plantel o de los feriados); se muestran solo los meses reales.</p>'}`;
}
