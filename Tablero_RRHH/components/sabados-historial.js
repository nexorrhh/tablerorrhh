import { sbTraerTodo } from '../data/supabase-rest.js';
import { escaparHtml as esc } from './util.js';
import { cerrarConAnimacion } from './modal-animado.js';

// Historial de operativos de una persona (Sábados → Resumen → Por persona): qué días faltó y
// qué días vino. Lo pidió producción para ver si las ausencias se juntan en una época (ej. los
// últimos sábados o los primeros del año), cosa que el total de la tabla no deja ver.

const ULTIMOS = 5;
const DIAS = ['Domingo', 'Lunes', 'Martes', 'Miércoles', 'Jueves', 'Viernes', 'Sábado'];
const MESES = ['enero', 'febrero', 'marzo', 'abril', 'mayo', 'junio', 'julio', 'agosto',
  'septiembre', 'octubre', 'noviembre', 'diciembre'];

// Mismas situaciones que se marcan en Sábados → Marcar asistencia. "Convocado" es alguien
// citado al que todavía no se le marcó si vino.
const SITUACION = {
  'Presente':     { texto: 'Vino',          clase: 'pres' },
  'Ausente':      { texto: 'Faltó',         clase: 'aus' },
  'No convocado': { texto: 'Vino sin citar', clase: 'noc' },
  'Convocado':    { texto: 'Sin marcar',    clase: 'pend' },
};

// Igual que en Marcar asistencia: un operativo sin validar o rechazado todavía puede cambiar.
async function cargarHistorial(legajo, empresa) {
  const filas = await sbTraerTodo(
    `citacion_detalle?select=id,situacion,citaciones(fecha,tipo,dia_semana,estado)` +
    `&legajo=eq.${encodeURIComponent(legajo)}&empresa=eq.${encodeURIComponent(empresa)}&order=id.asc`
  );
  return filas
    .filter(f => f.citaciones && f.citaciones.estado !== 'pendiente_validacion' && f.citaciones.estado !== 'rechazada')
    .map(f => ({
      fecha: f.citaciones.fecha,
      tipo: f.citaciones.tipo,
      dia: f.citaciones.dia_semana || DIAS[new Date(f.citaciones.fecha + 'T00:00:00').getDay()],
      sit: SITUACION[f.situacion] || { texto: f.situacion || '—', clase: 'pend' },
    }))
    .sort((a, b) => b.fecha.localeCompare(a.fecha));
}

const fmtFecha = f => f.slice(0, 10).split('-').reverse().join('/');
const fmtCorta = f => f.slice(8, 10) + '/' + f.slice(5, 7);
const tipoTexto = t => (t === 'Sabado' ? 'Sábado' : t === 'Domingo' ? 'Domingo' : 'Feriado');

function htmlChip(op) {
  return `<span class="sabhist__chip sabhist__chip--${op.sit.clase}" title="${fmtFecha(op.fecha)} · ${esc(op.sit.texto)}">
    <span class="sabhist__chip-fecha">${fmtCorta(op.fecha)}</span>
    <span class="sabhist__chip-sit">${esc(op.sit.texto)}</span>
  </span>`;
}

// Una fila por mes, de más nuevo a más viejo, con un cuadradito por operativo en orden: así se ve
// de un vistazo en qué meses se concentran las faltas.
function htmlMeses(ops) {
  const porMes = new Map();
  [...ops].reverse().forEach(op => {
    const k = op.fecha.slice(0, 7);
    if (!porMes.has(k)) porMes.set(k, []);
    porMes.get(k).push(op);
  });
  return [...porMes.entries()].reverse().map(([k, lista]) => {
    const faltas = lista.filter(o => o.sit.clase === 'aus').length;
    return `<div class="sabhist__mes">
      <span class="sabhist__mes-nombre">${MESES[Number(k.slice(5, 7)) - 1]} ${k.slice(0, 4)}</span>
      <span class="sabhist__mes-cuadros">${lista.map(o =>
        `<span class="sabhist__cuadro sabhist__cuadro--${o.sit.clase}" title="${fmtFecha(o.fecha)} · ${esc(o.sit.texto)}"></span>`).join('')}</span>
      <span class="sabhist__mes-faltas">${faltas ? `${faltas} falta${faltas === 1 ? '' : 's'}` : ''}</span>
    </div>`;
  }).join('');
}

function htmlTabla(ops) {
  if (!ops.length) return `<p class="sabhist__vacio">No hay operativos para mostrar.</p>`;
  return `<table class="sabres__tabla sabhist__tabla">
    <thead><tr><th>Fecha</th><th>Día</th><th>Tipo</th><th>Situación</th></tr></thead>
    <tbody>${ops.map(o => `<tr>
      <td class="sabres__td--mono">${fmtFecha(o.fecha)}</td>
      <td>${esc(o.dia)}</td>
      <td>${tipoTexto(o.tipo)}</td>
      <td><span class="sabhist__sit sabhist__sit--${o.sit.clase}">${esc(o.sit.texto)}</span></td>
    </tr>`).join('')}</tbody>
  </table>`;
}

export function abrirHistorialPersona({ legajo, empresa, nombre }) {
  const modal = document.createElement('div');
  modal.className = 'venc__modal-overlay';
  modal.innerHTML = `
    <div class="venc__modal sabhist" role="dialog" aria-modal="true" aria-labelledby="sabhist-tit">
      <div class="sabhist__cabecera">
        <div>
          <h3 class="venc__modal-titulo" id="sabhist-tit">${esc(nombre)}</h3>
          <p class="sabhist__sub">Legajo ${esc(legajo)} · ${empresa === 'CIMOMET' ? 'Cimomet' : 'Co.mo.ing'}</p>
        </div>
        <button class="sabhist__cerrar" aria-label="Cerrar">&times;</button>
      </div>
      <div class="sabhist__cuerpo"><p class="plantel__cargando">Cargando historial…</p></div>
    </div>`;
  document.body.appendChild(modal);
  const cerrar = () => cerrarConAnimacion(modal, () => modal.remove());
  modal.addEventListener('click', ev => { if (ev.target === modal) cerrar(); });
  modal.addEventListener('keydown', ev => { if (ev.key === 'Escape') cerrar(); });
  const btnCerrar = modal.querySelector('.sabhist__cerrar');
  btnCerrar.addEventListener('click', cerrar);
  btnCerrar.focus();

  const cuerpo = modal.querySelector('.sabhist__cuerpo');
  cargarHistorial(legajo, empresa).then(ops => {
    if (!ops.length) { cuerpo.innerHTML = `<p class="sabhist__vacio">No figura en ningún operativo.</p>`; return; }
    const faltas = ops.filter(o => o.sit.clase === 'aus');
    let soloFaltas = false;
    cuerpo.innerHTML = `
      <h4 class="sabhist__titulo">Últimos ${Math.min(ULTIMOS, ops.length)} operativos</h4>
      <div class="sabhist__chips">${ops.slice(0, ULTIMOS).map(htmlChip).join('')}</div>
      <h4 class="sabhist__titulo">Mes por mes</h4>
      <div class="sabhist__meses">${htmlMeses(ops)}</div>
      <p class="sabhist__leyenda">
        <span><span class="sabhist__cuadro sabhist__cuadro--pres"></span> Vino</span>
        <span><span class="sabhist__cuadro sabhist__cuadro--aus"></span> Faltó</span>
        <span><span class="sabhist__cuadro sabhist__cuadro--noc"></span> Vino sin citar</span>
        <span><span class="sabhist__cuadro sabhist__cuadro--pend"></span> Sin marcar</span>
      </p>
      <div class="sabhist__barra">
        <h4 class="sabhist__titulo">Historial completo</h4>
        <div class="sabres__tabs">
          <button class="sabres__tab sabres__tab--activo" data-ver="todos">Todos (${ops.length})</button>
          <button class="sabres__tab" data-ver="faltas">Solo faltas (${faltas.length})</button>
        </div>
      </div>
      <div class="sabhist__tabla-wrap"></div>`;
    const wrap = cuerpo.querySelector('.sabhist__tabla-wrap');
    const pintar = () => { wrap.innerHTML = htmlTabla(soloFaltas ? faltas : ops); };
    cuerpo.querySelectorAll('[data-ver]').forEach(b => b.addEventListener('click', () => {
      cuerpo.querySelectorAll('[data-ver]').forEach(x => x.classList.toggle('sabres__tab--activo', x === b));
      soloFaltas = b.dataset.ver === 'faltas';
      pintar();
    }));
    pintar();
  }).catch(e => {
    console.error('Sábados: no se pudo cargar el historial', e);
    cuerpo.innerHTML = `<p class="sabhist__vacio">No se pudo cargar el historial. Probá de nuevo en un rato.</p>`;
  });
}
