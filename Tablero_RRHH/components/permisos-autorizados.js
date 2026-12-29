// Permisos y solicitudes → Autorizados.
// Historial de permisos ya decididos (aprobados/rechazados) — de solo lectura, sin
// acciones. Usa get_estadisticas_permisos, que trae un shape distinto al de
// "Pendientes" (empleados en plural, con estado) — ver data/nexo-permisos.js.

import { obtenerEstadisticasPermisos } from '../data/nexo-permisos.js';
import { sbTraerTodoCache } from '../data/supabase-rest.js';
import { obtenerClasificacionPuestos, tipoPuesto } from '../data/clasificacion-puestos.js';
import { crearOrdenTabla } from './tabla-ordenable.js';

const EMP_LABEL = { CIMOMET: 'Cimomet', COMOING: 'Co.mo.ing' };
const EMP_COLOR = { CIMOMET: 'var(--color-primario)', COMOING: '#0d9488' };
const TIPO_LABEL = {
  llegada_tarde:     'Llegada tarde',
  salida_anticipada: 'Salida anticipada',
  ausencia:          'Ausencia',
};
const TIPO_PUESTO_LABEL = { mensual: 'Mensual', quincenal: 'Quincenal', sin_asignar: 'Sin asignar' };
const ESTADO_CFG = {
  aprobado:  { cls: 'sol__badge--auto', txt: 'Aprobado' },
  rechazado: { cls: 'sol__badge--cerr', txt: 'Rechazado' },
  pendiente: { cls: 'sol__badge--pend', txt: 'Pendiente' },
};

// Nexo no informa el puesto de cada persona — para clasificar Mensual/Quincenal hay que
// cruzar legajo+empresa contra la tabla local `empleados` (misma fuente que usa Plantel).
async function obtenerMapaTipoPuesto() {
  const mapa = new Map(); // "EMPRESA|legajo" -> { tipo: 'mensual' | 'quincenal' | 'sin_asignar', puesto }
  try {
    const [empleados, mapaClasif] = await Promise.all([
      sbTraerTodoCache('empleados?select=legajo,empresa,desc_puesto&order=id.asc'),
      obtenerClasificacionPuestos(),
    ]);
    empleados.forEach(emp => mapa.set(`${emp.empresa}|${emp.legajo}`, { tipo: tipoPuesto(emp.desc_puesto, mapaClasif), puesto: (emp.desc_puesto || '').trim() }));
  } catch (err) {
    // Dato secundario: si falla, todos quedan "sin_asignar" — el filtro sigue funcionando.
    console.warn('Permisos: no se pudo clasificar por tipo de puesto', err);
  }
  return mapa;
}

// Para buscar sin importar mayúsculas ni tildes.
function normalizar(s) { return (s ?? '').toString().normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase(); }

function e(s) { return (s ?? '').toString().replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;'); }

function fmtFecha(f) {
  if (!f) return '—';
  const [y, m, d] = f.slice(0, 10).split('-');
  return `${d}/${m}/${y}`;
}

// A diferencia de `fecha` (fecha pura del permiso), esto sí es un timestamp real con
// offset explícito (ej. "...T17:42:57+00:00") — convertir a huso local es lo correcto acá.
function fmtTimestamp(iso) {
  if (!iso) return '—';
  return new Date(iso).toLocaleString('es-AR', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' });
}

function nombreEmpleado(p) {
  const emp = p.empleados || {};
  const nombre = `${emp.apellido || ''}, ${emp.nombre || ''}`.trim().replace(/^,\s*/, '');
  return nombre || '—';
}

// Nexo RRHH no marca qué permisos cargó RRHH directamente: esos se insertan ya aprobados y
// sin observación (crearSolicitudAdmin), así que el alta y la aprobación caen en el mismo
// segundo. Un permiso pedido por el empleado tarda al menos minutos en ser autorizado (el
// más rápido registrado, ~3 min). 10s de margen alcanza de sobra para distinguirlos.
const MARGEN_CARGA_RRHH_MS = 10_000;
function cargadoPorRRHH(p) {
  if (p.estado !== 'aprobado' || !p.aprobado_at || !p.created_at) return false;
  return Math.abs(new Date(p.aprobado_at) - new Date(p.created_at)) <= MARGEN_CARGA_RRHH_MS;
}

function observacion(p) {
  if (!cargadoPorRRHH(p)) return p.observacion_rrhh || '';
  return p.observacion_rrhh ? `Cargada por RRHH — ${p.observacion_rrhh}` : 'Cargada por RRHH';
}

// Lo que escribió el empleado al pedir el permiso. Nexo lo manda como `motivo` solo desde que
// get_estadisticas_permisos lo incluye en el select: si no viene, queda la observación de RRHH sola.
function motivoEmpleado(p) { return (p.motivo || '').trim(); }

function celdaObservacion(p) {
  const motivo = motivoEmpleado(p), obs = observacion(p);
  if (!motivo) return e(obs) || '—';
  return `<span class="sol__area">Empleado:</span> ${e(motivo)}${obs ? `<br><span class="sol__area">${e(obs)}</span>` : ''}`;
}

function badgeEstado(s) {
  const cfg = ESTADO_CFG[s] || { cls: '', txt: e(s) };
  return `<span class="sol__badge ${cfg.cls}">${cfg.txt}</span>`;
}

export async function renderizarPermisosAutorizados(contenedor) {
  contenedor.innerHTML = `<p class="sol__cargando">Cargando historial…</p>`;

  const [{ items: permisos, fallos }, mapaTipoPuesto] = await Promise.all([
    obtenerEstadisticasPermisos().catch(err => { console.error(err); return { items: [], fallos: ['CIMOMET', 'COMOING'] }; }),
    obtenerMapaTipoPuesto(),
  ]);

  if (!permisos.length && fallos.length === 2) {
    contenedor.innerHTML = `
      <div class="estado-vacio">
        <h3 class="estado-vacio__titulo">Error al cargar</h3>
        <p class="estado-vacio__texto">No se pudo obtener el historial de ninguna de las dos empresas.</p>
      </div>`;
    return;
  }

  permisos.sort((a, b) => new Date(b.created_at) - new Date(a.created_at));
  permisos.forEach(p => {
    const emp = mapaTipoPuesto.get(`${p.empresa}|${p.empleados?.legajo}`);
    p.tipoPuesto = emp?.tipo || 'sin_asignar';
    p.puesto = emp?.puesto || '';
    p.textoBusqueda = normalizar([nombreEmpleado(p), p.empleados?.legajo, p.puesto, motivoEmpleado(p), observacion(p)].join(' '));
  });
  const puestos = [...new Set(permisos.map(p => p.puesto).filter(Boolean))].sort((a, b) => a.localeCompare(b, 'es'));
  const tipos = Object.keys(TIPO_LABEL).filter(t => permisos.some(p => p.tipo === t));

  let filtroEmpresa = '';
  let filtroEstado  = '';
  let filtroTipoPuesto = '';
  let busqueda = '', filtroPuesto = '', filtroTipo = '', fechaDesde = '', fechaHasta = '';

  const ordenPermisos = crearOrdenTabla(null);
  function valorPermiso(fila, clave) {
    switch (clave) {
      case 'empleado':   return nombreEmpleado(fila);
      case 'empresa':    return fila.empresa || '';
      case 'tipo':       return TIPO_LABEL[fila.tipo] || fila.tipo || '';
      case 'fecha':      return fila.fecha || '';
      case 'estado':     return fila.estado || '';
      case 'decidido':   return fila.aprobado_at || '';
      case 'observacion': return `${motivoEmpleado(fila)} ${observacion(fila)}`.trim();
      default:            return null;
    }
  }

  function filtrados() {
    return permisos
      .filter(p => !filtroEmpresa    || p.empresa === filtroEmpresa)
      .filter(p => !filtroEstado     || p.estado === filtroEstado)
      .filter(p => !filtroTipoPuesto || p.tipoPuesto === filtroTipoPuesto)
      .filter(p => !filtroPuesto || p.puesto === filtroPuesto)
      .filter(p => !filtroTipo   || p.tipo === filtroTipo)
      .filter(p => !fechaDesde   || (p.fecha || '').slice(0, 10) >= fechaDesde)
      .filter(p => !fechaHasta   || (p.fecha || '').slice(0, 10) <= fechaHasta)
      .filter(p => !busqueda     || normalizar(busqueda).split(/\s+/).every(t => p.textoBusqueda.includes(t)))
      .sort(ordenPermisos.comparador(valorPermiso));
  }

  function n(pred) { return permisos.filter(pred).length; }

  function filas(lista) {
    if (!lista.length) return `<tr><td colspan="7" class="sol__empty">No hay permisos para mostrar.</td></tr>`;
    return lista.map(p => `
      <tr class="sol__fila">
        <td class="sol__td-puesto">
          <strong>${e(nombreEmpleado(p))}</strong>
          <br><span class="sol__area">Legajo ${e(p.empleados?.legajo)}</span>
        </td>
        <td style="color:${EMP_COLOR[p.empresa] || 'var(--color-texto-sec)'};white-space:nowrap">${EMP_LABEL[p.empresa] || e(p.empresa)}</td>
        <td>${TIPO_LABEL[p.tipo] || e(p.tipo)}</td>
        <td class="sol__td-fecha">${fmtFecha(p.fecha)}</td>
        <td>${badgeEstado(p.estado)}</td>
        <td class="sol__td-fecha">${fmtTimestamp(p.aprobado_at)}</td>
        <td>${celdaObservacion(p)}</td>
      </tr>`).join('');
  }

  function renderTabla(lista) {
    return `
      <div class="sol__tabla-wrap">
        <table class="sol__tabla">
          <thead><tr>
            ${ordenPermisos.thHtml('empleado', 'Empleado')}
            ${ordenPermisos.thHtml('empresa', 'Empresa')}
            ${ordenPermisos.thHtml('tipo', 'Tipo')}
            ${ordenPermisos.thHtml('fecha', 'Fecha')}
            ${ordenPermisos.thHtml('estado', 'Estado')}
            ${ordenPermisos.thHtml('decidido', 'Decidido')}
            ${ordenPermisos.thHtml('observacion', 'Observación')}
          </tr></thead>
          <tbody>${filas(lista)}</tbody>
        </table>
      </div>`;
  }

  function render() {
    const tiposConGente = ['mensual', 'quincenal', 'sin_asignar'].filter(t => permisos.some(p => p.tipoPuesto === t));
    contenedor.innerHTML = `
      <div class="sol__wrap">
        ${fallos.length ? `<div class="pres__aviso-parcial" style="margin-bottom:var(--espacio-m)">No se pudo cargar ${fallos.map(x => EMP_LABEL[x]).join(' ni ')} — mostrando solo lo disponible.</div>` : ''}
        <div class="sol__topbar">
          <div class="sol__filtros" role="group" aria-label="Filtrar por empresa">
            <button class="sol__ftab ${filtroEmpresa === '' ? 'sol__ftab--activo' : ''}" data-emp="" type="button">Todas <span class="sol__ftab-count">${permisos.length}</span></button>
            <button class="sol__ftab ${filtroEmpresa === 'CIMOMET' ? 'sol__ftab--activo' : ''}" data-emp="CIMOMET" type="button">Cimomet <span class="sol__ftab-count">${n(p => p.empresa === 'CIMOMET')}</span></button>
            <button class="sol__ftab ${filtroEmpresa === 'COMOING' ? 'sol__ftab--activo' : ''}" data-emp="COMOING" type="button">Co.mo.ing <span class="sol__ftab-count">${n(p => p.empresa === 'COMOING')}</span></button>
          </div>
          <div class="sol__filtros" role="group" aria-label="Filtrar por estado">
            <button class="sol__ftab ${filtroEstado === '' ? 'sol__ftab--activo' : ''}" data-est="" type="button">Todos</button>
            <button class="sol__ftab ${filtroEstado === 'aprobado' ? 'sol__ftab--activo' : ''}" data-est="aprobado" type="button">Aprobados <span class="sol__ftab-count">${n(p => p.estado === 'aprobado')}</span></button>
            <button class="sol__ftab ${filtroEstado === 'rechazado' ? 'sol__ftab--activo' : ''}" data-est="rechazado" type="button">Rechazados <span class="sol__ftab-count">${n(p => p.estado === 'rechazado')}</span></button>
          </div>
          <div class="sol__filtros" role="group" aria-label="Filtrar por tipo de puesto">
            <button class="sol__ftab ${filtroTipoPuesto === '' ? 'sol__ftab--activo' : ''}" data-tipopuesto="" type="button">Todos <span class="sol__ftab-count">${permisos.length}</span></button>
            ${tiposConGente.map(t => `
            <button class="sol__ftab ${filtroTipoPuesto === t ? 'sol__ftab--activo' : ''}" data-tipopuesto="${t}" type="button">${TIPO_PUESTO_LABEL[t]} <span class="sol__ftab-count">${n(p => p.tipoPuesto === t)}</span></button>`).join('')}
          </div>
        </div>
        <div class="sol__filtros-extra" role="search">
          <input type="search" class="plantel__busqueda" id="perm-auth-busq" autocomplete="off" value="${e(busqueda)}"
                 placeholder="Buscar nombre, legajo, motivo, autorizante…" aria-label="Buscar permisos">
          <select class="plantel__select-puesto" id="perm-auth-puesto" aria-label="Filtrar por puesto">
            <option value="">Todos los puestos</option>
            ${puestos.map(x => `<option value="${e(x)}" ${x === filtroPuesto ? 'selected' : ''}>${e(x)}</option>`).join('')}
          </select>
          <select class="plantel__select-puesto" id="perm-auth-tipo" aria-label="Filtrar por tipo de permiso">
            <option value="">Todos los tipos</option>
            ${tipos.map(t => `<option value="${t}" ${t === filtroTipo ? 'selected' : ''}>${TIPO_LABEL[t]}</option>`).join('')}
          </select>
          <label class="sol__filtro-fecha">Desde <input type="date" id="perm-auth-desde" value="${fechaDesde}"></label>
          <label class="sol__filtro-fecha">Hasta <input type="date" id="perm-auth-hasta" value="${fechaHasta}"></label>
          <button type="button" class="sol__ftab" id="perm-auth-limpiar">Limpiar filtros</button>
          <span class="sol__filtro-cuenta" id="perm-auth-cuenta" aria-live="polite"></span>
        </div>
        <div id="perm-auth-tabla"></div>
      </div>`;
    actualizarTabla();

    // Buscador, puesto, tipo y fechas solo repintan la tabla: repintar todo haría perder el foco
    // del buscador en cada letra.
    const wrap = contenedor.querySelector('.sol__wrap');
    const enCambio = (id, ev, fn) => wrap.querySelector(id).addEventListener(ev, el => { fn(el.target.value); actualizarTabla(); });
    enCambio('#perm-auth-busq', 'input', v => { busqueda = v.trim(); });
    enCambio('#perm-auth-puesto', 'change', v => { filtroPuesto = v; });
    enCambio('#perm-auth-tipo', 'change', v => { filtroTipo = v; });
    enCambio('#perm-auth-desde', 'change', v => { fechaDesde = v; });
    enCambio('#perm-auth-hasta', 'change', v => { fechaHasta = v; });
    wrap.querySelector('#perm-auth-limpiar').addEventListener('click', () => {
      filtroEmpresa = filtroEstado = filtroTipoPuesto = busqueda = filtroPuesto = filtroTipo = fechaDesde = fechaHasta = '';
      render();
    });

    contenedor.querySelectorAll('[data-emp]').forEach(btn => btn.addEventListener('click', () => { filtroEmpresa = btn.dataset.emp; render(); }));
    contenedor.querySelectorAll('[data-est]').forEach(btn => btn.addEventListener('click', () => { filtroEstado = btn.dataset.est; render(); }));
    contenedor.querySelectorAll('[data-tipopuesto]').forEach(btn => btn.addEventListener('click', () => { filtroTipoPuesto = btn.dataset.tipopuesto; render(); }));
    // Se re-wirea sobre el `.sol__wrap` de ESTE render (nodo nuevo cada vez, ya que
    // contenedor.innerHTML se reemplaza entero) — wirear sobre `contenedor` en cambio
    // dejaría un listener pegado para siempre en el nodo persistente #contenido-principal,
    // que sigue vivo al navegar a otra pantalla y termina repintando esta por encima.
    ordenPermisos.wire(contenedor.querySelector('.sol__wrap'), render);
  }

  function actualizarTabla() {
    const lista = filtrados();
    contenedor.querySelector('#perm-auth-tabla').innerHTML = renderTabla(lista);
    contenedor.querySelector('#perm-auth-cuenta').textContent =
      lista.length === permisos.length ? `${permisos.length} permisos` : `Mostrando ${lista.length} de ${permisos.length}`;
  }

  render();
}
