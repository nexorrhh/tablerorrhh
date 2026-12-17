// Desempeño → Parametrización → Evaluadores → "Avisos por mail".
// Configura el mail de los lunes a los evaluadores (apagado / prueba / todos, con copia),
// muestra la vista previa de cómo le llega a cada uno, permite mandarlo en el momento y muestra
// el cierre del año (que pasa solo cuando Tango tiene diciembre completo).
// El envío lo hace la Edge Function evaluaciones-avisos (ver data/desempeno-avisos.js).
import {
  leerConfigAvisos, guardarConfigAvisos, leerUltimosEnvios, llamarFuncionAvisos, AvisosNoInstalados,
} from '../data/desempeno-avisos.js';
import { obtenerUsuario } from '../data/usuario-activo.js';
import { cerrarConAnimacion } from './modal-animado.js';
import { EMP_LABEL } from './desempeno-cargar.js';

const e = s => (s ?? '').toString().replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
// "3 pendientes (2 anuales, 1 de período de prueba)". Si la función es anterior y no manda el
// desglose, queda solo el total.
function desglose(x) {
  const total = `${x.pendientes} pendiente${x.pendientes === 1 ? '' : 's'}`;
  if (x.anual == null || x.periodoPrueba == null) return total;
  const partes = [];
  if (x.anual) partes.push(`${x.anual} anual${x.anual === 1 ? '' : 'es'}`);
  if (x.periodoPrueba) partes.push(`${x.periodoPrueba} de período de prueba`);
  return `${total} (${partes.join(', ')})`;
}
const fmtFecha = iso => (iso ? iso.slice(0, 10).split('-').reverse().join('/') : '—');
const fmtFechaHora = iso => (iso ? new Date(iso).toLocaleString('es-AR', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' }) : '—');
const MODOS = [
  { id: 'apagado', texto: 'Apagado', ayuda: 'No se manda ningún aviso.' },
  { id: 'prueba', texto: 'Prueba', ayuda: 'Solo les llega a los evaluadores marcados abajo, sin copia.' },
  { id: 'todos', texto: 'Todos', ayuda: 'Cada lunes le llega a cada evaluador que tenga pendientes, con copia a los mails de abajo.' },
];

export async function renderizarAvisosDesempeno(el, { evaluadores }) {
  el.innerHTML = '<p class="plantel__cargando">Cargando avisos…</p>';
  let cfg;
  try {
    cfg = await leerConfigAvisos();
  } catch (err) {
    el.innerHTML = `<div class="davi"><h3 class="pind__sec-tit">Avisos por mail</h3>
      <p class="davi__aviso">${err instanceof AvisosNoInstalados ? e(err.message) : `No se pudo leer la configuración de avisos: ${e(err.message)}`}</p></div>`;
    return;
  }
  if (!cfg) { el.innerHTML = '<div class="davi"><p class="davi__aviso">Falta la fila de configuración: volvé a ejecutar sql/desempeno_avisos.sql.</p></div>'; return; }

  const activos = evaluadores.filter(ev => ev.activo);
  const dePrueba = new Set(cfg.evaluadores_prueba || []);

  el.innerHTML = `
    <div class="davi">
      <h3 class="pind__sec-tit" style="margin-bottom:4px">Avisos por mail</h3>
      <p class="pres__subtitulo">Cada lunes, a cada evaluador con evaluaciones pendientes (anuales y de período de prueba)
        le llega un mail con la lista de personas y su link personal, que entra directo al portal (sin nombre ni DNI). Lo manda este Tablero, no Nexo.</p>

      <div class="davi__grid">
        <fieldset class="davi__campo">
          <legend>Modo</legend>
          ${MODOS.map(m => `
            <label class="davi__radio"><input type="radio" name="davi-modo" value="${m.id}" ${cfg.modo === m.id ? 'checked' : ''}>
              <span><strong>${m.texto}</strong> — ${m.ayuda}</span></label>`).join('')}
        </fieldset>

        <fieldset class="davi__campo" id="davi-prueba">
          <legend>Evaluadores de prueba</legend>
          <div class="davi__checks">
            ${activos.map(ev => `
              <label class="davi__check"><input type="checkbox" value="${e(ev.id)}" ${dePrueba.has(ev.id) ? 'checked' : ''}>
                ${e(ev.nombre)}${ev.email ? '' : ' <span class="davi__sin-mail">(sin email)</span>'}</label>`).join('')}
          </div>
        </fieldset>

        <label class="davi__campo">
          <span class="davi__etq">Con copia a (solo en modo Todos)</span>
          <input type="text" id="davi-copia" class="davi__input" placeholder="mail1@cimomet.com.ar, mail2@…" value="${e((cfg.emails_copia || []).join(', '))}">
        </label>
        <label class="davi__campo davi__campo--corto">
          <span class="davi__etq">Año que se evalúa</span>
          <input type="number" id="davi-anio" class="davi__input" min="2026" max="2100" value="${e(cfg.anio)}">
        </label>
      </div>
      <div class="davi__fila">
        <button type="button" class="pres__btn-confirmar" id="davi-guardar">Guardar</button>
        <span id="davi-guardado" class="davi__msg" role="status"></span>
      </div>

      <div class="davi__bloque">
        <h4 class="davi__tit">Probar</h4>
        <div class="davi__fila">
          <select id="davi-ev" class="davi__input davi__input--auto" aria-label="Evaluador">
            ${activos.map(ev => `<option value="${e(ev.id)}" ${ev.id === (cfg.evaluadores_prueba || [])[0] ? 'selected' : ''}>${e(ev.nombre)}</option>`).join('')}
          </select>
          <button type="button" class="venc__btn-sec" id="davi-vista">Vista previa</button>
          <button type="button" class="pres__btn-confirmar" id="davi-enviar">Enviar aviso ahora</button>
        </div>
        <div id="davi-resultado" class="davi__resultado" role="status"></div>
      </div>

      <div class="davi__bloque">
        <h4 class="davi__tit">Cierre del año</h4>
        <p class="pres__subtitulo">Las faltas y llegadas tarde se recalculan solas y la evaluación queda cerrada cuando Tango
          tiene cargado diciembre hasta el último día hábil. Después ya no se edita desde el portal (sí desde acá).</p>
        <div id="davi-cierre"><p class="plantel__cargando">Consultando…</p></div>
      </div>

      <div class="davi__bloque">
        <h4 class="davi__tit">Últimos envíos</h4>
        <div id="davi-log"><p class="plantel__cargando">Cargando…</p></div>
      </div>
    </div>`;

  const $ = s => el.querySelector(s);
  const modoActual = () => el.querySelector('input[name="davi-modo"]:checked')?.value || 'apagado';
  const mostrarPrueba = () => { $('#davi-prueba').hidden = modoActual() !== 'prueba'; };
  el.querySelectorAll('input[name="davi-modo"]').forEach(r => r.addEventListener('change', mostrarPrueba));
  mostrarPrueba();

  $('#davi-guardar').addEventListener('click', async () => {
    const msg = $('#davi-guardado');
    const copia = $('#davi-copia').value.split(/[,;\s]+/).map(s => s.trim().toLowerCase()).filter(Boolean);
    const malos = copia.filter(m => !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(m));
    if (malos.length) { msg.textContent = `Revisá estos mails: ${malos.join(', ')}`; msg.className = 'davi__msg davi__msg--error'; return; }
    const anio = Number($('#davi-anio').value);
    if (!Number.isInteger(anio) || anio < 2026) { msg.textContent = 'El año tiene que ser 2026 o posterior.'; msg.className = 'davi__msg davi__msg--error'; return; }
    const campos = {
      modo: modoActual(), anio, emails_copia: copia,
      evaluadores_prueba: [...el.querySelectorAll('#davi-prueba input:checked')].map(c => c.value),
    };
    if (campos.modo === 'todos' && cfg.modo !== 'todos'
      && !confirm('Con el modo "Todos", desde el próximo lunes el aviso les llega a todos los evaluadores que tengan pendientes. ¿Seguro?')) return;
    const btn = $('#davi-guardar');
    btn.disabled = true; msg.textContent = 'Guardando…'; msg.className = 'davi__msg';
    try {
      await guardarConfigAvisos(campos, obtenerUsuario()?.nombre);
      Object.assign(cfg, campos);
      msg.textContent = '✓ Guardado'; msg.className = 'davi__msg davi__msg--ok';
    } catch (err) {
      msg.textContent = `No se pudo guardar: ${err.message}`; msg.className = 'davi__msg davi__msg--error';
    } finally { btn.disabled = false; }
  });

  const resultado = $('#davi-resultado');
  $('#davi-vista').addEventListener('click', async () => {
    const btn = $('#davi-vista');
    btn.disabled = true; resultado.textContent = 'Armando la vista previa…'; resultado.className = 'davi__resultado';
    try {
      const vp = await llamarFuncionAvisos('vista_previa', { evaluador_id: $('#davi-ev').value });
      resultado.textContent = '';
      abrirVistaPrevia(vp);
    } catch (err) {
      resultado.textContent = err.message; resultado.className = 'davi__resultado davi__msg--error';
    } finally { btn.disabled = false; }
  });

  $('#davi-enviar').addEventListener('click', async () => {
    const ev = activos.find(x => x.id === $('#davi-ev').value);
    if (cfg.modo === 'apagado') { resultado.textContent = 'Los avisos están apagados: elegí Prueba o Todos y guardá.'; resultado.className = 'davi__resultado davi__msg--error'; return; }
    if (cfg.modo === 'prueba' && !(cfg.evaluadores_prueba || []).includes(ev?.id)) {
      resultado.textContent = `En modo Prueba solo se les manda a los evaluadores de prueba: marcá a ${ev?.nombre} y guardá.`;
      resultado.className = 'davi__resultado davi__msg--error'; return;
    }
    if (!confirm(`¿Mandar ahora el aviso a ${ev?.nombre} (${ev?.email || 'sin email'})${cfg.modo === 'todos' && cfg.emails_copia?.length ? `, con copia a ${cfg.emails_copia.join(', ')}` : ''}?`)) return;
    const btn = $('#davi-enviar');
    btn.disabled = true; resultado.textContent = 'Enviando…'; resultado.className = 'davi__resultado';
    try {
      const r = await llamarFuncionAvisos('enviar', { evaluador_id: ev.id });
      resultado.innerHTML = [
        ...r.enviados.map(x => `<p class="davi__msg--ok">✓ Enviado a ${e(x.evaluador)} (${e(x.email)}) · ${desglose(x)}${x.copia?.length ? ` · copia a ${e(x.copia.join(', '))}` : ''}</p>`),
        ...r.omitidos.map(x => `<p class="davi__msg--error">${x.evaluador ? `${e(x.evaluador)}: ` : ''}${e(x.motivo)}</p>`),
      ].join('') || '<p>No había nada para mandar.</p>';
      cargarLog();
    } catch (err) {
      resultado.textContent = err.message; resultado.className = 'davi__resultado davi__msg--error';
    } finally { btn.disabled = false; }
  });

  async function cargarCierre() {
    const caja = $('#davi-cierre');
    try {
      const est = await llamarFuncionAvisos('estado_cierre');
      caja.innerHTML = `<ul class="davi__cierres">${est.empresas.map(s => `
        <li>
          <strong>${e(EMP_LABEL[s.empresa] || s.empresa)} ${est.anio}:</strong>
          ${s.cierre
            ? `cerrado el ${fmtFecha(s.cierre.cerrado_en)} (${e(s.cierre.cerrado_por)}, ${s.cierre.evaluaciones ?? 0} evaluaciones, Tango hasta ${fmtFecha(s.cierre.tango_hasta)})`
            : `abierto · Tango cargado hasta ${fmtFecha(s.tangoHasta)} · cierra solo al llegar al ${fmtFecha(s.ultimoDiaHabil)}
               <button type="button" class="venc__btn-sec davi__btn-chico" data-cerrar="${e(s.empresa)}">Cerrar ahora</button>`}
        </li>`).join('')}</ul>`;
      caja.querySelectorAll('[data-cerrar]').forEach(b => b.addEventListener('click', async () => {
        const emp = EMP_LABEL[b.dataset.cerrar] || b.dataset.cerrar;
        if (!confirm(`¿Cerrar ${est.anio} de ${emp} con lo que Tango tiene cargado hoy? Se recalculan las faltas y llegadas tarde y las evaluaciones ya no se pueden cambiar desde el portal.`)) return;
        b.disabled = true;
        try {
          await llamarFuncionAvisos('cerrar', { empresa: b.dataset.cerrar, usuario: obtenerUsuario()?.nombre });
          cargarCierre();
        } catch (err) { alert(err.message); b.disabled = false; }
      }));
    } catch (err) {
      caja.innerHTML = `<p class="davi__aviso">${e(err.message)}</p>`;
    }
  }

  async function cargarLog() {
    const caja = $('#davi-log');
    try {
      const filas = await leerUltimosEnvios();
      caja.innerHTML = filas.length ? `
        <table class="davi__tabla">
          <thead><tr><th>Cuándo</th><th>Evaluador</th><th>Pendientes</th><th>Modo</th><th>Resultado</th></tr></thead>
          <tbody>${filas.map(f => `<tr>
            <td>${fmtFechaHora(f.enviado_en)}</td><td>${e(f.evaluador)}<br><span class="davi__sub">${e(f.email)}${f.copia ? ` · cc ${e(f.copia)}` : ''}</span></td>
            <td>${f.pendientes ?? '—'}</td><td>${e(f.modo)} · ${f.origen === 'lunes' ? 'lunes' : 'manual'}</td>
            <td>${f.ok ? '<span class="davi__msg--ok">Enviado</span>' : `<span class="davi__msg--error">Falló: ${e(f.error)}</span>`}</td></tr>`).join('')}</tbody>
        </table>` : '<p class="pres__vacio">Todavía no se mandó ningún aviso.</p>';
    } catch (err) {
      caja.innerHTML = `<p class="davi__aviso">${e(err.message)}</p>`;
    }
  }

  cargarCierre();
  cargarLog();
}

// La vista previa se muestra en un iframe aislado (sin scripts). El botón del mail abre el portal
// en otra pestaña con el link personal de ese evaluador: sirve para probar el ingreso directo.
function abrirVistaPrevia(vp) {
  document.getElementById('davi-modal')?.remove();
  const overlay = document.createElement('div');
  overlay.id = 'davi-modal';
  overlay.className = 'sol__modal-overlay';
  overlay.innerHTML = `
    <div class="sol__modal davi-vp" role="dialog" aria-modal="true" aria-labelledby="davi-vp-tit">
      <div class="bsq-det__head">
        <div>
          <h3 class="sol__modal-titulo" id="davi-vp-tit">${e(vp.asunto)}</h3>
          <p class="sol__modal-desc">Para: ${e(vp.evaluador)} (${e(vp.email || 'sin email')})${vp.copia?.length ? ` · Copia: ${e(vp.copia.join(', '))}` : ''}${vp.pendientes ? ` · ${desglose(vp)}` : ''}</p>
        </div>
        <button type="button" class="bsq-det__cerrar" aria-label="Cerrar" data-cerrar>✕</button>
      </div>
      ${vp.pendientes ? '' : '<p class="davi__aviso">Este evaluador no tiene evaluaciones pendientes: los lunes no le llega nada.</p>'}
      <iframe class="davi-vp__marco" title="Vista previa del mail" sandbox="allow-popups allow-popups-to-escape-sandbox"></iframe>
    </div>`;
  overlay.querySelector('iframe').srcdoc = `<!DOCTYPE html><html><head><meta charset="utf-8"><base target="_blank"></head><body style="margin:0;background:#fff">${vp.html}</body></html>`;
  document.body.appendChild(overlay);
  const sc = document.querySelector('.app-contenido');
  if (sc) sc.style.overflow = 'hidden';
  const alTeclado = ev => { if (ev.key === 'Escape') cerrar(); };
  function cerrar() {
    document.removeEventListener('keydown', alTeclado);
    cerrarConAnimacion(overlay, () => { overlay.remove(); if (sc) sc.style.overflow = ''; });
  }
  overlay.addEventListener('click', ev => { if (ev.target === overlay) cerrar(); });
  overlay.querySelector('[data-cerrar]').addEventListener('click', cerrar);
  document.addEventListener('keydown', alTeclado);
  overlay.querySelector('[data-cerrar]').focus();
}
