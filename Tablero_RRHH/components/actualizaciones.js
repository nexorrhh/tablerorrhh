// "Actualizaciones": bloque al pie del menú lateral con la versión actual del tablero, y la
// ventana con el registro de versiones (config/actualizaciones.js).
//
// Nada de lo cargado en la config se muestra hasta que lo aprueba la persona indicada en
// `aprobadorActualizaciones` (y solo ella, aunque haya otros administradores): al entrar,
// si hay cambios sin revisar, se le abre la revisión ("esto es lo que se actualizó, ¿lo
// mostramos?") y elige cuáles se publican. El resto de las personas solo ve lo aprobado, con
// un aviso rojo cuando hay una versión que todavía no abrieron (se recuerda por navegador).

import { actualizaciones, aprobadorActualizaciones } from '../config/actualizaciones.js';
import { cerrarConAnimacion } from './modal-animado.js';
import { obtenerUsuario } from '../data/usuario-activo.js';
import { leerAprobaciones, guardarAprobaciones, AprobacionNoInstalada } from '../data/actualizaciones-aprobadas.js';

const CLAVE_VISTA = 'rrhh_version_vista';
// La revisión se abre sola una vez por sesión; si elige "Más tarde" no vuelve a insistir
// hasta que cierre y abra el tablero.
const CLAVE_REVISION = 'rrhh_revision_mostrada';

let aprobaciones = null;   // Map version → { aprobados:Set, descartados:Set }
let errorCarga = null;
let carga = null;

function e(s) { return String(s ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;'); }
const fmtFecha = f => new Date(f + 'T00:00:00').toLocaleDateString('es-AR', { day: '2-digit', month: '2-digit', year: 'numeric' });

// El texto del cambio es su identidad: si se reescribe en la config, vuelve a pedir aprobación.
const claveCambio = c => `${c.modulo}|${c.texto}`;

const puedeAprobar = () => !!aprobadorActualizaciones && obtenerUsuario()?.nombre === aprobadorActualizaciones;

function versionVista() { try { return localStorage.getItem(CLAVE_VISTA); } catch { return null; } }
function marcarVista(version) { try { localStorage.setItem(CLAVE_VISTA, version); } catch { /* sin almacenamiento: el aviso vuelve a aparecer, nada más */ } }

// ── Qué se publica y qué falta revisar ──────────────────────────────────────

function publicadas() {
  if (!aprobaciones) return [];
  return actualizaciones
    .map(v => ({ ...v, cambios: v.cambios.filter(c => aprobaciones.get(v.version)?.aprobados.has(claveCambio(c))) }))
    .filter(v => v.cambios.length);
}

function revisado(v, c) {
  const r = aprobaciones?.get(v.version);
  return !!r && (r.aprobados.has(claveCambio(c)) || r.descartados.has(claveCambio(c)));
}

function cantidadPendientes() {
  if (!aprobaciones || errorCarga) return 0;
  return actualizaciones.reduce((n, v) => n + v.cambios.filter(c => !revisado(v, c)).length, 0);
}

// ── Bloque del menú ─────────────────────────────────────────────────────────

function contenidoPie() {
  const actual = publicadas()[0];
  const pendientes = puedeAprobar() ? cantidadPendientes() : 0;
  let aviso = '';
  let detalle = actual ? `Versión ${e(actual.version)} · ${fmtFecha(actual.fecha)}` : (aprobaciones || errorCarga ? 'Sin novedades publicadas' : '');
  if (errorCarga && puedeAprobar()) detalle = 'No se pudo leer qué está aprobado';
  if (pendientes) {
    aviso = `<span class="nav-act__aviso" aria-label="${pendientes} cambios para revisar">${pendientes}</span>`;
    detalle = `${pendientes} ${pendientes === 1 ? 'cambio' : 'cambios'} para revisar`;
  } else if (actual && versionVista() !== actual.version) {
    aviso = '<span class="nav-act__aviso">Nuevo</span>';
  }
  return `
    <span class="nav-act__titulo">Actualizaciones${aviso}</span>
    ${detalle ? `<span class="nav-act__version">${detalle}</span>` : ''}`;
}

function refrescarPie() {
  const btn = document.getElementById('nav-actualizaciones');
  if (btn) btn.innerHTML = contenidoPie();
}

export function htmlPieActualizaciones() {
  return `<button type="button" class="nav-act" id="nav-actualizaciones" aria-haspopup="dialog">${contenidoPie()}</button>`;
}

function cargar() {
  carga ??= leerAprobaciones()
    .then(m => { aprobaciones = m; })
    .catch(err => { errorCarga = err; aprobaciones = new Map(); console.warn('Actualizaciones:', err.message); });
  return carga;
}

export function conectarPieActualizaciones(nav) {
  nav.querySelector('#nav-actualizaciones')?.addEventListener('click', () => {
    if (puedeAprobar() && cantidadPendientes()) abrirRevision();
    else abrirActualizaciones();
  });
  cargar().then(() => {
    refrescarPie();
    abrirRevisionAlEntrar();
  });
}

function abrirRevisionAlEntrar() {
  if (!puedeAprobar() || !cantidadPendientes()) return;
  try {
    if (sessionStorage.getItem(CLAVE_REVISION)) return;
    sessionStorage.setItem(CLAVE_REVISION, '1');
  } catch { /* sin almacenamiento: se abre igual */ }
  // Si ya hay otra ventana abierta (ej. el login), no se le encima.
  if (document.querySelector('.sol__modal-overlay')) return;
  abrirRevision();
}

// ── Ventanas ────────────────────────────────────────────────────────────────

// Arma el overlay y su cierre (Escape, clic afuera, ✕). Devuelve { overlay, cerrar }.
function abrirVentana(id, html) {
  document.getElementById(id)?.remove();
  const overlay = document.createElement('div');
  overlay.id = id;
  overlay.className = 'sol__modal-overlay';
  overlay.innerHTML = html;
  document.body.appendChild(overlay);

  const sc = document.querySelector('.app-contenido');
  if (sc) sc.style.overflow = 'hidden';
  const alTeclado = ev => { if (ev.key === 'Escape') cerrar(); };
  // `despues`: abrir otra ventana recién cuando esta terminó de cerrarse (si no, el cierre
  // devolvería el scroll a la página con la ventana nueva abierta).
  function cerrar(despues) {
    document.removeEventListener('keydown', alTeclado);
    cerrarConAnimacion(overlay, () => {
      overlay.remove();
      if (sc) sc.style.overflow = '';
      if (typeof despues === 'function') despues();
    });
  }
  overlay.addEventListener('click', ev => { if (ev.target === overlay) cerrar(); });
  overlay.querySelectorAll('[data-cerrar]').forEach(b => b.addEventListener('click', cerrar));
  document.addEventListener('keydown', alTeclado);
  overlay.querySelector('.bsq-det__cerrar')?.focus();
  return { overlay, cerrar };
}

function agruparPorModulo(cambios) {
  const porModulo = new Map();
  cambios.forEach(c => { if (!porModulo.has(c.modulo)) porModulo.set(c.modulo, []); porModulo.get(c.modulo).push(c); });
  return [...porModulo];
}

function htmlVersion(v, i) {
  return `
    <details class="act__version" ${i === 0 ? 'open' : ''}>
      <summary>
        <span class="act__num">v${e(v.version)}</span>
        <span class="act__tit">${e(v.titulo)}</span>
        <span class="act__fecha">${fmtFecha(v.fecha)}</span>
        ${i === 0 ? '<span class="act__actual">Actual</span>' : ''}
      </summary>
      <div class="act__cuerpo">
        ${agruparPorModulo(v.cambios).map(([mod, cambios]) => `
          <p class="act__modulo">${e(mod)}</p>
          <ul class="act__lista">${cambios.map(c => `<li>${e(c.texto)}</li>`).join('')}</ul>`).join('')}
      </div>
    </details>`;
}

export function abrirActualizaciones() {
  const versiones = publicadas();
  if (versiones[0]) { marcarVista(versiones[0].version); refrescarPie(); }
  const aprobador = puedeAprobar();
  const cuerpo = versiones.length
    ? `<div class="act__versiones">${versiones.map(htmlVersion).join('')}</div>`
    : `<p class="act__vacio">${errorCarga && aprobador ? e(errorCarga.message) : 'Todavía no hay novedades publicadas.'}</p>`;
  const { overlay, cerrar } = abrirVentana('act-modal', `
    <div class="sol__modal act" role="dialog" aria-modal="true" aria-labelledby="act-titulo">
      <div class="act__head">
        <div>
          <h3 class="sol__modal-titulo" id="act-titulo">Actualizaciones del tablero</h3>
          <p class="sol__modal-desc">${versiones.length ? `Versión actual ${e(versiones[0].version)} · ${versiones.length} ${versiones.length === 1 ? 'versión registrada' : 'versiones registradas'}` : 'Registro de cambios del tablero'}</p>
        </div>
        <button type="button" class="bsq-det__cerrar" aria-label="Cerrar" data-cerrar>✕</button>
      </div>
      ${cuerpo}
      ${aprobador && !errorCarga ? '<div class="act__pie-admin"><button type="button" class="venc__btn-sec" id="act-revisar">Elegir qué se muestra</button></div>' : ''}
    </div>`);
  overlay.querySelector('#act-revisar')?.addEventListener('click', () => cerrar(() => abrirRevision({ todos: true })));
}

// Revisión de quien aprueba: tilda qué cambios ve todo el mundo. Por defecto muestra solo lo
// que falta revisar; con `todos` muestra todo para poder corregir algo ya aprobado o descartado.
export function abrirRevision({ todos = false } = {}) {
  if (errorCarga) { abrirActualizaciones(); return; }
  const versiones = actualizaciones
    .map(v => ({ v, cambios: v.cambios.filter(c => todos || !revisado(v, c)) }))
    .filter(x => x.cambios.length);
  if (!versiones.length) { abrirActualizaciones(); return; }

  const tildado = (v, c) => !aprobaciones.get(v.version)?.descartados.has(claveCambio(c));
  let n = 0;
  const filas = versiones.map(({ v, cambios }) => `
    <section class="act__rev-version">
      <p class="act__rev-cab"><span class="act__num">v${e(v.version)}</span> <span class="act__tit">${e(v.titulo)}</span> <span class="act__fecha">${fmtFecha(v.fecha)}</span></p>
      ${agruparPorModulo(cambios).map(([mod, cs]) => `
        <p class="act__modulo">${e(mod)}</p>
        ${cs.map(c => `
          <label class="act__rev-item">
            <input type="checkbox" data-version="${e(v.version)}" data-n="${n++}" ${tildado(v, c) ? 'checked' : ''}>
            <span>${e(c.texto)}${todos && !revisado(v, c) ? ' <span class="act__rev-nuevo">Sin revisar</span>' : ''}</span>
          </label>`).join('')}`).join('')}
    </section>`).join('');

  const { overlay, cerrar } = abrirVentana('act-revision', `
    <div class="sol__modal act" role="dialog" aria-modal="true" aria-labelledby="act-rev-titulo">
      <div class="act__head">
        <div>
          <h3 class="sol__modal-titulo" id="act-rev-titulo">${todos ? 'Qué se muestra en Actualizaciones' : 'Hay cambios nuevos en el tablero'}</h3>
          <p class="sol__modal-desc">${todos
            ? 'Tildá lo que querés que vean todos. Lo destildado queda oculto.'
            : 'Esto es lo que se actualizó. Tildá lo que querés que vean todos en Actualizaciones; lo que destildes queda oculto.'}</p>
        </div>
        <button type="button" class="bsq-det__cerrar" aria-label="Cerrar" data-cerrar>✕</button>
      </div>
      <div class="act__versiones">${filas}</div>
      <div class="act__msg" role="status"></div>
      <div class="sol__modal-footer">
        <button type="button" class="venc__btn-sec" data-cerrar>Más tarde</button>
        <button type="button" class="venc__btn-pri" id="act-publicar">Publicar lo tildado</button>
      </div>
    </div>`);

  // Mismo orden en que se numeraron los checkboxes.
  const lista = versiones.flatMap(({ v, cambios }) => agruparPorModulo(cambios).flatMap(([, cs]) => cs.map(c => ({ v, c }))));

  overlay.querySelector('#act-publicar').addEventListener('click', async ev => {
    const boton = ev.currentTarget;
    const msg = overlay.querySelector('.act__msg');
    // Se parte de lo ya guardado: lo que no estaba en pantalla queda como estaba.
    const nuevas = new Map();
    const de = version => {
      if (!nuevas.has(version)) {
        const r = aprobaciones.get(version);
        nuevas.set(version, { aprobados: new Set(r?.aprobados), descartados: new Set(r?.descartados) });
      }
      return nuevas.get(version);
    };
    overlay.querySelectorAll('input[data-n]').forEach(chk => {
      const { v, c } = lista[Number(chk.dataset.n)];
      const r = de(v.version);
      const k = claveCambio(c);
      r.aprobados.delete(k); r.descartados.delete(k);
      (chk.checked ? r.aprobados : r.descartados).add(k);
    });
    boton.disabled = true;
    msg.textContent = 'Guardando…';
    try {
      await guardarAprobaciones([...nuevas].map(([version, r]) => ({ version, aprobados: [...r.aprobados], descartados: [...r.descartados] })), obtenerUsuario()?.nombre);
      nuevas.forEach((r, version) => aprobaciones.set(version, r));
      refrescarPie();
      cerrar(abrirActualizaciones);
    } catch (err) {
      boton.disabled = false;
      msg.innerHTML = `<div class="vac__alerta vac__alerta--bloq">No se pudo guardar: ${e(err.message)}</div>`;
    }
  });
}
