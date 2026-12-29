// Visor de actas de capacitación (F-37): muestra una o varias actas con sus asistentes, la
// evaluación de la eficacia y las fotos escaneadas. Lo usa el Plan anual para las actas de una
// fila y para el historial de una persona.

import { urlArchivo, abrirActa, horasActa } from '../data/capacitaciones.js';
import { cerrarConAnimacion } from './modal-animado.js';

const esc = s => String(s ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
export const fmtFechaCap = iso => (iso ? iso.slice(0, 10).split('-').reverse().join('/') : 'sin fecha');
const esPdf = ruta => /\.pdf$/i.test(ruta);

// items: [{ acta, capacitacion }] — `capacitacion` es el título de la fila del plan (se muestra
// cuando el tema del acta no lo dice). onEditar / onBorrar(item): botones por acta (opcionales).
export function abrirVisorActas(items, { titulo = '', subtitulo = '', onEditar = null, onBorrar = null } = {}) {
  const lista = [...items].sort((a, b) => String(a.acta.fecha || '').localeCompare(String(b.acta.fecha || '')));
  const modal = document.createElement('div');
  modal.className = 'venc__modal-overlay';
  modal.innerHTML = `
    <div class="venc__modal cap__visor" role="dialog" aria-modal="true" aria-labelledby="cap-v-tit">
      <div class="cap__visor-cab">
        <div>
          <h3 class="venc__modal-titulo" id="cap-v-tit">${esc(titulo || 'Actas de capacitación')}</h3>
          ${subtitulo ? `<p class="venc__ayuda">${esc(subtitulo)}</p>` : ''}
        </div>
        <button class="venc__btn-sec" id="cap-v-cerrar">Cerrar</button>
      </div>
      ${lista.length ? lista.map((it, i) => seccion(it, i, !!onEditar, !!onBorrar)).join('') : '<p class="venc__vacio">No hay actas cargadas.</p>'}
    </div>`;
  document.body.appendChild(modal);
  const cerrar = () => cerrarConAnimacion(modal, () => modal.remove());
  modal.addEventListener('click', ev => { if (ev.target === modal) cerrar(); });
  modal.addEventListener('keydown', ev => { if (ev.key === 'Escape') cerrar(); });
  modal.querySelector('#cap-v-cerrar').addEventListener('click', cerrar);
  modal.querySelector('#cap-v-cerrar').focus();

  // Las fotos están en una carpeta privada: se bajan con la clave al abrir el visor.
  modal.querySelectorAll('img[data-ruta]').forEach(img => {
    urlArchivo(img.dataset.ruta)
      .then(url => { img.src = url; img.closest('.cap__foto')?.classList.remove('cap__foto--cargando'); })
      .catch(() => { img.replaceWith(Object.assign(document.createElement('p'), { className: 'cap__error', textContent: 'No se pudo cargar la imagen.' })); });
  });
  modal.querySelectorAll('[data-ampliar]').forEach(b => b.addEventListener('click', () =>
    abrirActa(b.dataset.ampliar).catch(e => alert(e.message))));
  modal.querySelectorAll('[data-v-editar]').forEach(b => b.addEventListener('click', () => {
    cerrar(); onEditar(lista[Number(b.dataset.vEditar)]);
  }));
  modal.querySelectorAll('[data-v-borrar]').forEach(b => b.addEventListener('click', () => {
    cerrar(); onBorrar(lista[Number(b.dataset.vBorrar)]);
  }));
}

function seccion({ acta: a, capacitacion }, i, editar, borrar) {
  const asist = [...(a.asistentes || [])].sort((x, y) => String(x.nombre).localeCompare(String(y.nombre)));
  const tema = a.titulo || capacitacion || '';
  const ef = [
    a.eficacia_forma && `Forma de evaluación: <strong>${esc(a.eficacia_forma)}</strong>`,
    a.eficacia_resultado && `Eficacia: <strong>${esc(a.eficacia_resultado)}</strong>`,
    a.curso_resultado && `Curso: <strong>${esc(a.curso_resultado)}</strong>`,
    a.eficacia_responsable && `Evaluó: ${esc(a.eficacia_responsable)}`,
  ].filter(Boolean);
  return `
    <section class="cap__visor-acta">
      <div class="cap__visor-fila">
        <h4 class="cap__visor-h">${fmtFechaCap(a.fecha)}${tema ? ` · ${esc(tema)}` : ''}</h4>
        <div class="cap__visor-acc">
          ${editar ? `<button class="venc__btn-sec cap__btn-chico" data-v-editar="${i}">Editar</button>` : ''}
          ${borrar ? `<button class="venc__btn-sec cap__btn-chico cap__btn-peligro" data-v-borrar="${i}">Borrar</button>` : ''}
        </div>
      </div>
      ${capacitacion && a.titulo && a.titulo !== capacitacion ? `<p class="cap__visor-datos">Del plan: ${esc(capacitacion)}</p>` : ''}
      <p class="cap__visor-datos">
        ${a.minutos ? `${a.minutos} min · ` : ''}${asist.length} asistente${asist.length === 1 ? '' : 's'}${a.instructor ? ` · Dictó: ${esc(a.instructor)}` : ''}
      </p>
      ${a.objetivo ? `<p class="cap__visor-datos">Objetivo: ${esc(a.objetivo)}</p>` : ''}
      <p class="cap__visor-datos">${ef.length ? ef.join(' · ') : '<span class="cap__falta">Sin evaluación de la eficacia cargada</span>'}</p>
      ${a.observaciones ? `<p class="cap__visor-datos">${esc(a.observaciones)}</p>` : ''}
      ${asist.length ? `<ul class="cap__asist">${asist.map(p => `<li class="cap__asist-item ${p.legajo ? '' : 'cap__asist-item--ext'}" title="${esc(p.puesto || '')}">${esc(p.nombre)}${p.legajo ? '' : ' <small>(sin legajo)</small>'}</li>`).join('')}</ul>` : ''}
      ${(a.imagenes || []).map(im => esPdf(im.ruta)
        ? `<p><button class="venc__btn-sec" data-ampliar="${esc(im.ruta)}">Abrir ${esc(im.nombre || 'PDF')}</button></p>`
        : `<figure class="cap__foto cap__foto--cargando">
             <img data-ruta="${esc(im.ruta)}" alt="Acta escaneada del ${fmtFechaCap(a.fecha)}${tema ? `: ${esc(tema)}` : ''}">
             <figcaption>${esc(im.nombre || '')} · <button type="button" class="cap__link" data-ampliar="${esc(im.ruta)}">abrir en tamaño completo</button></figcaption>
           </figure>`).join('') || '<p class="cap__falta">Sin foto del acta.</p>'}
    </section>`;
}

// Horas de capacitación de una lista de actas.
export const horasDe = actas => actas.reduce((s, a) => s + horasActa(a), 0);
