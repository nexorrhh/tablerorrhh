// Capacitaciones → Plan anual: la planilla F-42 "Programa de capacitación y entrenamiento" dentro
// del Tablero, con las actas firmadas (F-37) de cada capacitación. Misma lógica que el Excel: una
// fila por capacitación, X en los meses planificados y el mes en verde cuando se realizó. Cada fila
// guarda sus actas (fecha, asistentes, eficacia y foto escaneada); al cargar un acta su mes queda
// en verde.

import {
  obtenerPlan, guardarPlan, borrarPlan, estadoMes, siguienteEstadoMes, resumenAnio,
  actasDe, guardarActasFila, obtenerPlantelCap, borrarArchivoActa, clavePersonaCap,
} from '../data/capacitaciones.js';
import { abrirVisorActas, horasDe, fmtFechaCap } from './capacitaciones-visor.js';
import { abrirFormularioActa, abrirPorPersona, f1 } from './capacitaciones-acta.js';
import { obtenerUsuario } from '../data/usuario-activo.js';
import { cerrarConAnimacion } from './modal-animado.js';
import { htmlError, MESES, MESES_CORTO } from './util.js';

const esc = s => String(s ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
const TXT_MES = { '': 'sin marcar', plan: 'planificada', 'plan-real': 'planificada y realizada', real: 'realizada' };

export async function renderizarCapacitacionesPlan(contenedor) {
  const aviso = crearAviso();
  let anio = new Date().getFullYear();
  let filas = [];
  let plantel = [];   // para elegir asistentes de las actas

  async function cargar() {
    contenedor.innerHTML = '<p class="plantel__cargando">Cargando plan de capacitación…</p>';
    try { [filas, plantel] = await Promise.all([obtenerPlan(), obtenerPlantelCap().catch(() => [])]); }
    catch (e) {
      contenedor.innerHTML = htmlError('No se pudo cargar el plan de capacitación.',
        /iso_cap_plan/.test(e.message) ? 'Falta crear la tabla: ejecutar sql/capacitaciones.sql en Supabase.' : e.message);
      return;
    }
    pintar();
  }

  const delAnio = () => filas.filter(f => f.anio === anio).sort((a, b) => a.orden - b.orden || a.id - b.id);

  // Actas de una lista de filas, cada una con el título de su capacitación y su posición.
  const itemsDe = lista => lista.flatMap(f => actasDe(f).map((acta, i) => ({ acta, capacitacion: f.titulo, fila: f, i })));

  function pintar() {
    const hoy = new Date();
    const anios = [...new Set([...filas.map(f => f.anio), hoy.getFullYear(), hoy.getFullYear() + 1, anio])].sort();
    const lista = delAnio();
    const r = resumenAnio(lista);
    const items = itemsDe(lista);
    const firmas = items.reduce((s, it) => s + (it.acta.asistentes || []).length, 0);
    const personas = new Set(items.flatMap(it => (it.acta.asistentes || []).map(clavePersonaCap))).size;

    contenedor.innerHTML = `
      <div class="venc cap">
        <div class="venc__toolbar">
          <label class="cap__anio">Año
            <select class="venc__input" id="cap-anio">${anios.map(a => `<option ${a === anio ? 'selected' : ''}>${a}</option>`).join('')}</select>
          </label>
          <div class="venc__btns">
            <button class="venc__btn-sec" id="cap-personas" ${items.length ? '' : 'disabled'}>Por persona</button>
            <button class="venc__btn-sec" id="cap-imprimir" ${lista.length ? '' : 'disabled'}>Imprimir F-42</button>
            <button class="venc__btn-pri" id="cap-nuevo">+ Agregar capacitación</button>
          </div>
        </div>

        <div class="venc__seccion">
          <h3 class="venc__seccion-h">Programa de capacitación y entrenamiento ${anio}</h3>
          ${lista.length ? `
          <p class="cap__resumen">${r.total} capacitaciones · <strong>${r.realizadas}</strong> realizadas${items.length ? ` · ${items.length} actas firmadas · ${firmas} firmas de ${personas} personas · ${f1(horasDe(items.map(it => it.acta)))} h dictadas` : ''}</p>
          <div class="venc__tabla-wrap"><table class="venc__tabla cap__grilla">
            <thead><tr>
              <th>N°</th><th>Capacitación / entrenamiento</th><th>Dirigido a</th>
              ${MESES_CORTO.map(m => `<th class="cap__mes">${m}</th>`).join('')}
              <th>Eficacia</th><th>Actas firmadas</th><th></th>
            </tr></thead>
            <tbody>${lista.map((f, i) => fila(f, i + 1)).join('')}</tbody>
          </table></div>
          <p class="venc__ayuda cap__leyenda">
            <span class="cap__celda cap__celda--plan">X</span> planificada
            <span class="cap__celda cap__celda--real"></span> realizada
            · Tocá un mes para cambiarlo: vacío → X → X en verde → verde → vacío. Se puede planificar en un mes y realizar en otro.
            · En "Actas firmadas" se ve quiénes asistieron y la foto de cada acta; "+ Acta" carga una nueva.
          </p>`
          : `<p class="venc__vacio">No hay capacitaciones cargadas para ${anio}. Agregalas con "+ Agregar capacitación".</p>`}
        </div>
      </div>`;

    contenedor.querySelector('#cap-anio').addEventListener('change', ev => { anio = Number(ev.target.value); pintar(); });
    contenedor.querySelector('#cap-nuevo').addEventListener('click', () => abrirFormulario());
    contenedor.querySelector('#cap-imprimir').addEventListener('click', () => imprimirF42(lista));
    contenedor.querySelector('#cap-personas').addEventListener('click', () => abrirPorPersona({ anio, items, plantel }));

    const porId = id => filas.find(f => String(f.id) === String(id));
    contenedor.querySelectorAll('[data-mes]').forEach(b => b.addEventListener('click', () =>
      cambiar(porId(b.dataset.id), siguienteEstadoMes(porId(b.dataset.id), Number(b.dataset.mes)))));
    contenedor.querySelectorAll('[data-eficacia]').forEach(s => s.addEventListener('change', () =>
      cambiar(porId(s.dataset.eficacia), { eficacia: s.value || null }, 'Eficacia guardada.')));
    contenedor.querySelectorAll('[data-editar]').forEach(b => b.addEventListener('click', () => abrirFormulario(porId(b.dataset.editar))));
    contenedor.querySelectorAll('[data-borrar]').forEach(b => b.addEventListener('click', () => borrar(porId(b.dataset.borrar))));
    contenedor.querySelectorAll('[data-ver-actas]').forEach(b => b.addEventListener('click', () => verActas(porId(b.dataset.verActas))));
    contenedor.querySelectorAll('[data-nueva-acta]').forEach(b => b.addEventListener('click', () => cargarActa(porId(b.dataset.nuevaActa))));
  }

  function verActas(f) {
    const items = itemsDe([f]);
    const firmas = items.reduce((s, it) => s + (it.acta.asistentes || []).length, 0);
    abrirVisorActas(items, {
      titulo: f.titulo,
      subtitulo: `${items.length} acta${items.length === 1 ? '' : 's'} · ${firmas} firma${firmas === 1 ? '' : 's'} · ${f1(horasDe(items.map(it => it.acta)))} h dictadas`,
      onEditar: it => cargarActa(it.fila, it.i),
      onBorrar: it => borrarActa(it.fila, it.i),
    });
  }

  // Alta (i sin definir) o edición del acta i de la fila. El mes del acta queda realizado.
  function cargarActa(f, i) {
    const actas = actasDe(f);
    abrirFormularioActa({
      fila: f, acta: i === undefined ? null : actas[i], plantel,
      guardar: async acta => {
        const nuevas = [...actas];
        if (i === undefined) nuevas.push(acta); else nuevas[i] = acta;
        nuevas.sort((x, y) => String(x.fecha || '').localeCompare(String(y.fecha || '')));
        const cambios = { actas: nuevas };
        const mes = Number(acta.fecha.slice(5, 7));
        if (Number(acta.fecha.slice(0, 4)) === f.anio && !(f.meses_real || []).includes(mes)) {
          cambios.meses_real = [...(f.meses_real || []), mes].sort((x, y) => x - y);
        }
        reemplazar(await guardarPlan({ id: f.id, ...cambios }));
        aviso(i === undefined ? 'Acta cargada.' : 'Acta actualizada.', 'ok');
      },
    });
  }

  async function borrarActa(f, i) {
    const actas = actasDe(f), a = actas[i];
    if (!confirm(`¿Borrar el acta del ${fmtFechaCap(a.fecha)} de "${f.titulo}"?\n\nTambién se borran sus fotos. El mes en verde no se toca.`)) return;
    try {
      reemplazar(await guardarActasFila(f, actas.filter((_, k) => k !== i)));
      (a.imagenes || []).forEach(im => borrarArchivoActa(im.ruta).catch(() => {}));
      aviso('Acta borrada.', 'ok');
    } catch (e) { aviso(`No se pudo borrar: ${e.message}`, 'error'); }
  }

  function fila(f, n) {
    const actas = actasDe(f);
    const firmas = actas.reduce((s, a) => s + (a.asistentes || []).length, 0);
    return `<tr>
      <td class="venc__td-muted">${n}</td>
      <td class="cap__titulo"><div class="venc__td-bold">${esc(f.titulo)}</div>${f.objetivo ? `<div class="venc__ayuda">${esc(f.objetivo)}</div>` : ''}</td>
      <td>${esc(f.dirigido_a) || '<span class="venc__td-muted">—</span>'}</td>
      ${MESES_CORTO.map((_, i) => {
        const m = i + 1, e = estadoMes(f, m);
        return `<td class="cap__mes"><button type="button" class="cap__celda ${e ? `cap__celda--${e}` : ''}" data-id="${f.id}" data-mes="${m}"
          aria-label="${MESES[i]}: ${TXT_MES[e]}" title="${MESES[i]}: ${TXT_MES[e]}">${e === 'plan' || e === 'plan-real' ? 'X' : ''}</button></td>`;
      }).join('')}
      <td><select class="venc__input cap__eficacia ${f.eficacia ? `cap__eficacia--${f.eficacia}` : ''}" data-eficacia="${f.id}" aria-label="Eficacia de ${esc(f.titulo)}">
        <option value="">—</option>
        <option value="efectiva" ${f.eficacia === 'efectiva' ? 'selected' : ''}>Efectiva</option>
        <option value="no_efectiva" ${f.eficacia === 'no_efectiva' ? 'selected' : ''}>No efectiva</option>
      </select></td>
      <td class="cap__actas">
        ${actas.length ? `<button type="button" class="cap__ver-actas" data-ver-actas="${f.id}" title="Ver las actas: quiénes asistieron y la foto escaneada">${actas.length} acta${actas.length === 1 ? '' : 's'}${firmas ? ` · ${firmas} firma${firmas === 1 ? '' : 's'}` : ''}</button>` : ''}
        <button type="button" class="cap__adjuntar" data-nueva-acta="${f.id}" title="Cargar un acta firmada de esta capacitación">+ Acta</button>
      </td>
      <td class="venc__td-acc cap__acc">
        <button class="venc__btn-icon" data-editar="${f.id}" title="Editar" aria-label="Editar ${esc(f.titulo)}"><svg width="13" height="13" fill="none" stroke="currentColor" stroke-width="2.2" viewBox="0 0 24 24"><path d="M11 4H4a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2v-7"/><path d="M18.5 2.5a2.121 2.121 0 0 1 3 3L12 15l-4 1 1-4z"/></svg></button>
        <button class="venc__btn-icon venc__btn-icon--danger" data-borrar="${f.id}" title="Borrar" aria-label="Borrar ${esc(f.titulo)}"><svg width="13" height="13" fill="none" stroke="currentColor" stroke-width="2.2" viewBox="0 0 24 24"><polyline points="3 6 5 6 21 6"/><path d="M19 6l-1 14a2 2 0 0 1-2 2H8a2 2 0 0 1-2-2L5 6"/></svg></button>
      </td>
    </tr>`;
  }

  function reemplazar(guardada) {
    if (!guardada) return;
    filas = filas.map(f => (f.id === guardada.id ? guardada : f));
    pintar();
  }

  async function cambiar(f, cambios, msg) {
    try { reemplazar(await guardarPlan({ id: f.id, ...cambios })); if (msg) aviso(msg, 'ok'); }
    catch (e) { aviso(`No se pudo guardar: ${e.message}`, 'error'); }
  }

  async function borrar(f) {
    const n = actasDe(f).length;
    if (!confirm(`¿Borrar "${f.titulo}" del plan ${anio}?${n ? `\n\nTambién se borran sus ${n} actas firmadas y sus fotos.` : ''}`)) return;
    try { await borrarPlan(f); filas = filas.filter(x => x.id !== f.id); pintar(); aviso('Capacitación borrada.', 'ok'); }
    catch (e) { aviso(`No se pudo borrar: ${e.message}`, 'error'); }
  }

  // Alta o edición: los mismos datos que una fila de la planilla.
  function abrirFormulario(f = null) {
    const plan = new Set(f?.meses_plan || []);
    const modal = document.createElement('div');
    modal.className = 'venc__modal-overlay';
    modal.innerHTML = `
      <div class="venc__modal cap__modal" role="dialog" aria-modal="true" aria-labelledby="cap-f-tit" style="max-width:560px">
        <h3 class="venc__modal-titulo" id="cap-f-tit">${f ? 'Editar capacitación' : `Agregar capacitación al plan ${anio}`}</h3>
        <label class="venc__label" for="cap-f-titulo">Capacitación / entrenamiento</label>
        <input class="venc__input" id="cap-f-titulo" value="${esc(f?.titulo)}">
        <label class="venc__label" for="cap-f-dirigido">Dirigido a</label>
        <input class="venc__input" id="cap-f-dirigido" value="${esc(f?.dirigido_a)}" placeholder="Ej.: Producción, Todo el personal, Ingeniería">
        <label class="venc__label" for="cap-f-objetivo">Objetivo de la capacitación</label>
        <input class="venc__input" id="cap-f-objetivo" value="${esc(f?.objetivo)}">
        <fieldset class="cap__meses-f"><legend class="venc__label">Meses planificados</legend>
          <div class="cap__meses-grid">${MESES_CORTO.map((m, i) => `<label class="cap__mes-check"><input type="checkbox" value="${i + 1}" ${plan.has(i + 1) ? 'checked' : ''}> ${m}</label>`).join('')}</div>
        </fieldset>
        <p class="cap__error" id="cap-f-error" role="alert" hidden></p>
        <div class="venc__modal-footer">
          <button class="venc__btn-sec" id="cap-f-cancelar">Cancelar</button>
          <button class="venc__btn-pri" id="cap-f-guardar">Guardar</button>
        </div>
      </div>`;
    document.body.appendChild(modal);
    const $ = s => modal.querySelector(s);
    const cerrar = () => cerrarConAnimacion(modal, () => modal.remove());
    modal.addEventListener('click', ev => { if (ev.target === modal) cerrar(); });
    modal.addEventListener('keydown', ev => { if (ev.key === 'Escape') cerrar(); });
    $('#cap-f-cancelar').addEventListener('click', cerrar);
    $('#cap-f-titulo').focus();
    $('#cap-f-guardar').addEventListener('click', async () => {
      const titulo = $('#cap-f-titulo').value.trim();
      const error = $('#cap-f-error');
      if (!titulo) { error.textContent = 'Escribí el nombre de la capacitación.'; error.hidden = false; return; }
      const datos = {
        titulo,
        dirigido_a: $('#cap-f-dirigido').value.trim() || null,
        objetivo: $('#cap-f-objetivo').value.trim() || null,
        meses_plan: [...modal.querySelectorAll('.cap__mes-check input:checked')].map(c => Number(c.value)),
      };
      if (!f) Object.assign(datos, { anio, orden: Math.max(0, ...delAnio().map(x => x.orden || 0)) + 1, creado_por: obtenerUsuario()?.nombre || 'Tablero' });
      $('#cap-f-guardar').disabled = true;
      try {
        const guardada = await guardarPlan(f ? { id: f.id, ...datos } : datos);
        if (f) reemplazar(guardada); else { filas = [...filas, guardada]; pintar(); }
        cerrar();
        aviso(f ? 'Capacitación actualizada.' : 'Capacitación agregada al plan.', 'ok');
      } catch (e) {
        error.textContent = `No se pudo guardar: ${e.message}`; error.hidden = false;
        $('#cap-f-guardar').disabled = false;
      }
    });
  }

  // Versión para imprimir con el formato de la planilla F-42 (A4 apaisada).
  function imprimirF42(lista) {
    const w = window.open('', '_blank');
    if (!w) { aviso('El navegador bloqueó la ventana de impresión.', 'error'); return; }
    const EF = { efectiva: 'Efectiva', no_efectiva: 'No efectiva' };
    const filasHtml = lista.map((f, i) => `<tr><td>${i + 1}</td><td>${esc(f.titulo)}</td><td>${esc(f.dirigido_a || '')}</td><td>${esc(f.objetivo || '')}</td>
      ${MESES_CORTO.map((_, k) => { const e = estadoMes(f, k + 1); return `<td class="m ${e.includes('real') ? 'r' : ''}">${e.startsWith('plan') ? 'x' : ''}</td>`; }).join('')}
      <td>${EF[f.eficacia] || ''}</td></tr>`).join('');
    w.document.write(`<!DOCTYPE html><html lang="es"><head><meta charset="utf-8"><title>F-42 Plan de capacitación ${anio}</title>
      <style>body{font-family:Arial,sans-serif;font-size:10.5px;margin:0}h1{font-size:14px;margin:0 0 8px;display:flex;justify-content:space-between}
      table{border-collapse:collapse;width:100%}th,td{border:1px solid #444;padding:3px 4px;vertical-align:top}th{background:#eee}
      td.m{text-align:center;width:20px}td.r{background:#92d050}*{-webkit-print-color-adjust:exact;print-color-adjust:exact}
      .ley{margin-top:8px;display:flex;gap:16px;align-items:center}.ley span{display:inline-block;width:18px;height:12px;border:1px solid #444;vertical-align:middle;margin-right:4px;text-align:center;line-height:12px}
      @page{size:A4 landscape;margin:12mm}</style></head><body>
      <h1><span>PROGRAMA DE CAPACITACIÓN Y ENTRENAMIENTO</span><span>AÑO: ${anio}</span></h1>
      <table><thead><tr><th>N°</th><th>Capacitación / Entrenamiento</th><th>Dirigido a</th><th>Objetivo de la capacitación</th>${MESES_CORTO.map((_, k) => `<th>${k + 1}</th>`).join('')}<th>Eficacia</th></tr></thead>
      <tbody>${filasHtml}</tbody></table>
      <div class="ley"><div><span>x</span>Indica cuándo fue planificada la capacitación</div><div><span style="background:#92d050"></span>Indica cuándo fue realizada</div></div>
      <script>window.onload=()=>window.print()</script></body></html>`);
    w.document.close();
  }

  await cargar();
}

// Aviso flotante (fuera del contenedor, así sobrevive al redibujo después de guardar).
function crearAviso() {
  let timer = null;
  return function aviso(msg, tipo = '') {
    let t = document.getElementById('cap-aviso');
    if (!t) { t = document.createElement('div'); t.id = 'cap-aviso'; t.setAttribute('role', 'status'); document.body.appendChild(t); }
    t.textContent = msg;
    t.className = `venc__toast venc__toast--show${tipo ? ' venc__toast--' + tipo : ''}`;
    clearTimeout(timer);
    timer = setTimeout(() => { t.className = 'venc__toast'; }, 3500);
  };
}
