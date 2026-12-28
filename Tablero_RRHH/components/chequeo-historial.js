// Horas y Presentismo → Novedades → Chequeo del día: si el chequeo de hoy ya se cargó y el
// historial de los últimos días hábiles, con el detalle de quién vino y quién faltó cada día.
// Lee lo guardado en rrhh_chequeo_diario; no escribe nada.

import { obtenerChequeosDesde, feriadosSet, ChequeoNoInstalado } from '../data/chequeo-diario.js';
import { cerrarConAnimacion } from './modal-animado.js';

const DIAS_HABILES = 15;
const DIAS = ['domingo', 'lunes', 'martes', 'miércoles', 'jueves', 'viernes', 'sábado'];
const VISTAS = [
  ['falto',          'Faltaron'],
  ['vino',           'Vinieron'],
  ['no_corresponde', 'No les correspondía'],
  ['vacaciones',     'De vacaciones'],
];

const esc = s => String(s ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
const isoLocal = d => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
const fechaCorta = iso => { const [, m, d] = iso.split('-'); return `${DIAS[new Date(`${iso}T00:00:00`).getDay()].slice(0, 3)} ${d}/${m}`; };
const fechaLarga = iso => { const [a, m, d] = iso.split('-'); return `${DIAS[new Date(`${iso}T00:00:00`).getDay()]} ${d}/${m}/${a}`; };
const horaCorta = ts => new Date(ts).toLocaleTimeString('es-AR', { hour: '2-digit', minute: '2-digit', hour12: false });
const fechaHora = ts => new Date(ts).toLocaleString('es-AR', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit', hour12: false });

// Últimos `n` días hábiles hasta hoy inclusive (lunes a viernes sin feriados), del más reciente al más viejo.
function ultimosHabiles(hoy, n, feriados) {
  const dias = [];
  const d = new Date(`${hoy}T00:00:00`);
  while (dias.length < n) {
    const iso = isoLocal(d);
    if (d.getDay() >= 1 && d.getDay() <= 5 && !feriados.has(iso)) dias.push(iso);
    d.setDate(d.getDate() - 1);
  }
  return dias;
}

function resumir(filas) {
  const r = { vino: 0, falto: 0, no_corresponde: 0, vacaciones: 0, sin_revisar: 0, tarde: 0, alertas: 0, ultima: null };
  filas.forEach(f => {
    r[f.estado] = (r[f.estado] || 0) + 1;
    if (f.estado === 'vino' && f.tarde) r.tarde++;
    if (f.alerta) r.alertas++;
    if (!r.ultima || f.actualizado_en > r.ultima.actualizado_en) r.ultima = f;
  });
  return r;
}

// `contenedor`: dónde se dibuja. Devuelve { refrescar } para volver a leer después de guardar.
export function montarHistorialChequeos(contenedor) {
  let porFecha = new Map();

  async function refrescar() {
    const hoy = isoLocal(new Date());
    try {
      const feriados = await feriadosSet();
      const dias = ultimosHabiles(hoy, DIAS_HABILES, feriados);
      const filas = await obtenerChequeosDesde(dias[dias.length - 1]);
      porFecha = new Map();
      filas.forEach(f => { if (!porFecha.has(f.fecha)) porFecha.set(f.fecha, []); porFecha.get(f.fecha).push(f); });
      const hoyHabil = dias[0] === hoy;
      contenedor.innerHTML = `${htmlHoy(hoy, hoyHabil)}${htmlHistorial(dias, hoy)}`;
    } catch (e) {
      contenedor.innerHTML = e instanceof ChequeoNoInstalado
        ? `<div class="pres__msg-error">${esc(e.message)}</div>`
        : `<div class="pres__msg-error">No se pudo leer el historial de chequeos: ${esc(e.message)}</div>`;
    }
  }

  function htmlHoy(hoy, hoyHabil) {
    const filas = porFecha.get(hoy);
    if (filas?.length) {
      const r = resumir(filas);
      return `<div class="chqh__hoy chqh__hoy--ok">
        <strong>Hoy (${esc(fechaLarga(hoy))}) ya está cargado.</strong>
        <span>${r.vino} vinieron · ${r.falto} faltaron · ${r.no_corresponde} no les correspondía · ${r.vacaciones} de vacaciones.
        Guardado a las ${horaCorta(r.ultima.actualizado_en)}${r.ultima.revisado_por ? ` por ${esc(r.ultima.revisado_por)}` : ''}.</span>
        <button type="button" class="chqh__ver" data-ver-fecha="${hoy}">Ver detalle</button>
      </div>`;
    }
    if (!hoyHabil) return `<div class="chqh__hoy"><strong>Hoy (${esc(fechaLarga(hoy))}) no es día hábil.</strong></div>`;
    return `<div class="chqh__hoy chqh__hoy--falta">
      <strong>Hoy (${esc(fechaLarga(hoy))}) todavía no cargaste el chequeo.</strong>
      <span>Subí el archivo del reloj de hoy, marcá a quienes no ficharon y guardalo.</span>
    </div>`;
  }

  function htmlHistorial(dias, hoy) {
    const sinCargar = dias.filter(d => d !== hoy && !porFecha.has(d)).length;
    const filas = dias.map(d => {
      const lista = porFecha.get(d);
      if (!lista) {
        return `<tr class="chqh__fila--falta"><td class="chqh__dia">${esc(fechaCorta(d))}</td><td><span class="chqh__estado chqh__estado--falta">Sin cargar</span></td>
          <td colspan="6"></td></tr>`;
      }
      const r = resumir(lista);
      return `<tr><td class="chqh__dia">${esc(fechaCorta(d))}</td><td><span class="chqh__estado chqh__estado--ok">Cargado</span></td>
        <td class="chqh__num">${r.vino}</td><td class="chqh__num chqh__num--mal">${r.falto}</td><td class="chqh__num">${r.tarde}</td>
        <td class="chqh__num">${r.no_corresponde + r.vacaciones}</td>
        <td class="chqh__quien">${esc(r.ultima.revisado_por || '')} · ${fechaHora(r.ultima.actualizado_en)}</td>
        <td><button type="button" class="chqh__ver" data-ver-fecha="${d}">Ver</button></td></tr>`;
    }).join('');
    return `<details class="chqh__hist">
      <summary>Historial: últimos ${dias.length} días hábiles${sinCargar ? ` — <span class="chqh__aviso">${sinCargar} sin cargar</span>` : ' — todos cargados'}</summary>
      <div class="pres__tabla-wrap">
        <table class="pres__tabla chqh__tabla">
          <thead><tr><th>Día</th><th>Chequeo</th><th>Vinieron</th><th>Faltaron</th><th>Llegaron tarde</th>
            <th title="No les correspondía venir o estaban de vacaciones">No se los esperaba</th><th>Guardado por</th><th></th></tr></thead>
          <tbody>${filas}</tbody>
        </table>
      </div>
    </details>`;
  }

  contenedor.addEventListener('click', ev => {
    const b = ev.target.closest('[data-ver-fecha]');
    if (b) abrirDetalle(b.dataset.verFecha, porFecha.get(b.dataset.verFecha) || []);
  });

  refrescar();
  return { refrescar };
}

function htmlLista(filas, estado) {
  if (!filas.length) return '<p class="sabhist__vacio">Nadie.</p>';
  const orden = [...filas].sort((a, b) => String(a.apellido_y_nombre).localeCompare(String(b.apellido_y_nombre)));
  const extra = f => {
    if (estado === 'vino') {
      const hora = f.hora_llegada ? String(f.hora_llegada).slice(0, 5) : '—';
      return `<td>${hora}${f.tarde ? ' <span class="fich__badge fich__badge--tarde">Tarde</span>' : ''}</td>
        <td>${f.ficho ? 'Fichó' : 'Sin fichar (marcado por RRHH)'}${f.alerta ? `<br><span class="chqh__alerta">${esc(f.alerta)}</span>` : ''}</td>`;
    }
    return `<td colspan="2">${esc(f.motivo || '')}</td>`;
  };
  const cab = estado === 'vino' ? '<th>Llegó</th><th>Cómo</th>' : `<th colspan="2">${estado === 'vacaciones' ? '' : 'Motivo / observación'}</th>`;
  return `<div class="pres__tabla-wrap"><table class="pres__tabla">
    <thead><tr><th class="pres__th--leg">Leg.</th><th>Nombre</th><th>Sector</th><th>Grupo</th>${cab}</tr></thead>
    <tbody>${orden.map(f => `<tr><td>${esc(f.legajo)}</td><td>${esc(f.apellido_y_nombre)}</td><td>${esc(f.desc_puesto || '')}</td>
      <td>${f.tipo === 'mensual' ? 'Mensual' : 'Quincenal'}${f.empresa === 'COMOING' ? ' · Co.mo.ing' : ''}</td>${extra(f)}</tr>`).join('')}</tbody>
  </table></div>`;
}

function abrirDetalle(fecha, filas) {
  const modal = document.createElement('div');
  modal.className = 'venc__modal-overlay';
  const cuenta = e => filas.filter(f => f.estado === e).length;
  modal.innerHTML = `
    <div class="venc__modal sabhist" role="dialog" aria-modal="true" aria-labelledby="chqh-tit">
      <div class="sabhist__cabecera">
        <div>
          <h3 class="venc__modal-titulo" id="chqh-tit">Chequeo del ${esc(fechaLarga(fecha))}</h3>
          <p class="sabhist__sub">${filas.length} personas en el chequeo</p>
        </div>
        <button class="sabhist__cerrar" aria-label="Cerrar">&times;</button>
      </div>
      <div class="sabhist__cuerpo">
        <div class="sabres__tabs">${VISTAS.map(([e, t], i) =>
          `<button class="sabres__tab${i === 0 ? ' sabres__tab--activo' : ''}" data-vista="${e}">${t} (${cuenta(e)})</button>`).join('')}</div>
        <div class="chqh__detalle"></div>
      </div>
    </div>`;
  document.body.appendChild(modal);
  const cerrar = () => cerrarConAnimacion(modal, () => modal.remove());
  modal.addEventListener('click', ev => { if (ev.target === modal) cerrar(); });
  modal.addEventListener('keydown', ev => { if (ev.key === 'Escape') cerrar(); });
  const btnCerrar = modal.querySelector('.sabhist__cerrar');
  btnCerrar.addEventListener('click', cerrar);
  btnCerrar.focus();

  const detalle = modal.querySelector('.chqh__detalle');
  const pintar = estado => { detalle.innerHTML = htmlLista(filas.filter(f => f.estado === estado), estado); };
  modal.querySelectorAll('[data-vista]').forEach(b => b.addEventListener('click', () => {
    modal.querySelectorAll('[data-vista]').forEach(x => x.classList.toggle('sabres__tab--activo', x === b));
    pintar(b.dataset.vista);
  }));
  pintar(VISTAS[0][0]);
}
