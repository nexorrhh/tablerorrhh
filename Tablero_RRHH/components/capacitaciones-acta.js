// Plan anual de capacitación: formulario de un acta firmada (F-37) de una fila del plan y el
// historial por persona. Las actas viven dentro de la fila del plan (campo `actas`).

import { obtenerUsuario } from '../data/usuario-activo.js';
import { subirArchivoActa, borrarArchivoActa, clavePersonaCap } from '../data/capacitaciones.js';
import { abrirVisorActas, fmtFechaCap, horasDe } from './capacitaciones-visor.js';
import { cerrarConAnimacion } from './modal-animado.js';

const esc = s => String(s ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
const norm = s => String(s ?? '').toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '');
export const f1 = n => (Math.round(n * 10) / 10).toLocaleString('es-AR');
export const nombrePlantel = e => {
  const [ap, no] = String(e.apellido_y_nombre || '').split(',');
  return [ap?.trim(), no?.trim()].filter(Boolean).join(', ');
};

// Alta o edición de un acta de la fila `fila`. guardar(actaNueva) devuelve una promesa; el
// formulario sube primero las fotos nuevas y, después de guardar, borra las que se quitaron.
export function abrirFormularioActa({ fila, acta = null, plantel = [], guardar }) {
  const asistentes = [...(acta?.asistentes || [])];
  const imagenes = [...(acta?.imagenes || [])];
  const quitadas = [], nuevas = [];
  const hoy = new Date().toISOString().slice(0, 10);
  const fechaInicial = acta?.fecha || (hoy.startsWith(String(fila.anio)) ? hoy : `${fila.anio}-01-01`);

  const modal = document.createElement('div');
  modal.className = 'venc__modal-overlay';
  modal.innerHTML = `
    <div class="venc__modal cap__modal cap__modal--acta" role="dialog" aria-modal="true" aria-labelledby="cap-af-tit">
      <h3 class="venc__modal-titulo" id="cap-af-tit">${acta ? 'Editar acta' : 'Cargar acta'}</h3>
      <p class="venc__ayuda">${esc(fila.titulo)}</p>
      <div class="cap__form-grid">
        <div><label class="venc__label" for="cap-af-fecha">Fecha en que se dictó</label>
          <input type="date" class="venc__input" id="cap-af-fecha" value="${esc(fechaInicial)}"></div>
        <div><label class="venc__label" for="cap-af-min">Duración (minutos)</label>
          <input type="number" min="0" class="venc__input" id="cap-af-min" value="${esc(acta?.minutos ?? 60)}"></div>
      </div>
      <label class="venc__label" for="cap-af-titulo">Tema (como figura en el acta)</label>
      <input class="venc__input" id="cap-af-titulo" value="${esc(acta?.titulo || fila.titulo)}">
      <div class="cap__form-grid">
        <div><label class="venc__label" for="cap-af-inst">Dictó</label>
          <input class="venc__input" id="cap-af-inst" value="${esc(acta?.instructor)}"></div>
        <div><label class="venc__label" for="cap-af-obj">Objetivo</label>
          <input class="venc__input" id="cap-af-obj" value="${esc(acta?.objetivo ?? fila.objetivo)}"></div>
        <div><label class="venc__label" for="cap-af-forma">Forma de evaluación de la eficacia</label>
          <input class="venc__input" id="cap-af-forma" value="${esc(acta?.eficacia_forma)}" placeholder="Ej.: Oral"></div>
        <div><label class="venc__label" for="cap-af-resp">Responsable de la evaluación</label>
          <input class="venc__input" id="cap-af-resp" value="${esc(acta?.eficacia_responsable)}"></div>
        <div><label class="venc__label" for="cap-af-ref">Resultado de la eficacia</label>
          <input class="venc__input" id="cap-af-ref" value="${esc(acta?.eficacia_resultado)}" placeholder="Ej.: Aprobado"></div>
        <div><label class="venc__label" for="cap-af-rcu">Resultado del curso</label>
          <input class="venc__input" id="cap-af-rcu" value="${esc(acta?.curso_resultado)}" placeholder="Ej.: Aprobado"></div>
      </div>
      <label class="venc__label" for="cap-af-obs">Observaciones</label>
      <input class="venc__input" id="cap-af-obs" value="${esc(acta?.observaciones)}">

      <fieldset class="cap__fs"><legend class="venc__label">Asistentes (<span id="cap-af-n">0</span>)</legend>
        <div class="cap__chips" id="cap-af-chips"></div>
        <div class="cap__buscador">
          <input class="venc__input" id="cap-af-buscar" placeholder="Buscar en el plantel por nombre o legajo…" autocomplete="off" aria-label="Buscar persona para agregar">
          <ul class="cap__sugerencias" id="cap-af-sug" role="listbox" hidden></ul>
        </div>
        <button type="button" class="cap__link" id="cap-af-externo">+ Agregar a alguien que no está en el plantel (externo)</button>
      </fieldset>

      <fieldset class="cap__fs"><legend class="venc__label">Fotos o PDF del acta</legend>
        <ul class="cap__archivos" id="cap-af-archivos"></ul>
        <label class="cap__adjuntar">Agregar fotos<input type="file" accept="application/pdf,image/*" multiple id="cap-af-file" hidden></label>
      </fieldset>

      <p class="cap__error" id="cap-af-error" role="alert" hidden></p>
      <div class="venc__modal-footer">
        <button class="venc__btn-sec" id="cap-af-cancelar">Cancelar</button>
        <button class="venc__btn-pri" id="cap-af-guardar">Guardar</button>
      </div>
    </div>`;
  document.body.appendChild(modal);
  const $ = s => modal.querySelector(s);
  const cerrar = () => cerrarConAnimacion(modal, () => modal.remove());
  modal.addEventListener('click', ev => { if (ev.target === modal) cerrar(); });
  modal.addEventListener('keydown', ev => { if (ev.key === 'Escape' && $('#cap-af-sug').hidden) cerrar(); });
  $('#cap-af-cancelar').addEventListener('click', cerrar);
  $('#cap-af-fecha').focus();

  const pintarChips = () => {
    $('#cap-af-n').textContent = asistentes.length;
    $('#cap-af-chips').innerHTML = asistentes.length
      ? asistentes.map((p, i) => `<span class="cap__chip ${p.legajo ? '' : 'cap__chip--ext'}">${esc(p.nombre)}<button type="button" data-quitar-p="${i}" aria-label="Quitar a ${esc(p.nombre)}">×</button></span>`).join('')
      : '<span class="venc__ayuda">Todavía no agregaste a nadie.</span>';
  };
  $('#cap-af-chips').addEventListener('click', ev => {
    const b = ev.target.closest('[data-quitar-p]');
    if (b) { asistentes.splice(Number(b.dataset.quitarP), 1); pintarChips(); }
  });
  const yaEsta = k => asistentes.some(p => clavePersonaCap(p) === k);
  const agregar = p => { if (!yaEsta(clavePersonaCap(p))) { asistentes.push(p); pintarChips(); } };
  const desdePlantel = e => ({ legajo: Number(e.legajo), empresa: e.empresa, nombre: nombrePlantel(e), puesto: e.desc_puesto });

  const buscar = $('#cap-af-buscar'), sug = $('#cap-af-sug');
  let candidatos = [];
  buscar.addEventListener('input', () => {
    const q = norm(buscar.value.trim());
    if (q.length < 2) { sug.hidden = true; candidatos = []; return; }
    candidatos = plantel
      .filter(e => norm(`${e.apellido_y_nombre} ${e.legajo}`).includes(q) && !yaEsta(`${Number(e.legajo)}|${e.empresa}`))
      .sort((x, y) => Number(y.activo) - Number(x.activo))
      .slice(0, 8);
    sug.innerHTML = candidatos.length
      ? candidatos.map((e, i) => `<li role="option" data-i="${i}">${esc(nombrePlantel(e))} <small>· ${esc(e.desc_puesto || '')} · ${esc(e.empresa)} ${esc(e.legajo)}${e.activo ? '' : ' · inactivo'}</small></li>`).join('')
      : '<li class="cap__sug-vacio">No está en el plantel. Usá "Agregar a alguien que no está en el plantel".</li>';
    sug.hidden = false;
  });
  sug.addEventListener('mousedown', ev => {
    const li = ev.target.closest('li[data-i]');
    if (!li) return;
    ev.preventDefault();
    agregar(desdePlantel(candidatos[Number(li.dataset.i)]));
    buscar.value = ''; sug.hidden = true; buscar.focus();
  });
  buscar.addEventListener('keydown', ev => {
    if (ev.key === 'Escape') { sug.hidden = true; return; }
    if (ev.key === 'Enter' && candidatos.length && !sug.hidden) {
      ev.preventDefault();
      agregar(desdePlantel(candidatos[0]));
      buscar.value = ''; sug.hidden = true;
    }
  });
  buscar.addEventListener('blur', () => setTimeout(() => { sug.hidden = true; }, 150));
  $('#cap-af-externo').addEventListener('click', () => {
    const nombre = prompt('Nombre y apellido (externo o que no figura en el plantel):', buscar.value.trim());
    if (!nombre?.trim()) return;
    const puesto = prompt('Empresa o función (opcional):', '') || '';
    agregar({ legajo: null, empresa: null, nombre: nombre.trim(), puesto: puesto.trim() || null });
    buscar.value = '';
  });

  const pintarArchivos = () => {
    $('#cap-af-archivos').innerHTML = [
      ...imagenes.map((im, i) => `<li>${esc(im.nombre || im.ruta)} <button type="button" class="cap__x" data-quitar-img="${i}" aria-label="Quitar ${esc(im.nombre || '')}">×</button></li>`),
      ...nuevas.map((f, i) => `<li>${esc(f.name)} <small>(se sube al guardar)</small> <button type="button" class="cap__x" data-quitar-nueva="${i}" aria-label="Quitar ${esc(f.name)}">×</button></li>`),
    ].join('') || '<li class="venc__ayuda">Sin fotos.</li>';
  };
  $('#cap-af-archivos').addEventListener('click', ev => {
    const bi = ev.target.closest('[data-quitar-img]'), bn = ev.target.closest('[data-quitar-nueva]');
    if (bi) { quitadas.push(...imagenes.splice(Number(bi.dataset.quitarImg), 1)); pintarArchivos(); }
    if (bn) { nuevas.splice(Number(bn.dataset.quitarNueva), 1); pintarArchivos(); }
  });
  $('#cap-af-file').addEventListener('change', ev => { nuevas.push(...ev.target.files); ev.target.value = ''; pintarArchivos(); });
  pintarChips(); pintarArchivos();

  $('#cap-af-guardar').addEventListener('click', async () => {
    const error = $('#cap-af-error');
    const mostrar = m => { error.textContent = m; error.hidden = false; };
    const fecha = $('#cap-af-fecha').value;
    if (!fecha) return mostrar('Poné la fecha en que se dictó.');
    if (!asistentes.length) return mostrar('Agregá al menos un asistente.');
    const txt = id => $(id).value.trim() || null;
    $('#cap-af-guardar').disabled = true;
    try {
      const subidas = [];
      for (const f of nuevas) subidas.push(await subirArchivoActa(f));
      const nueva = {
        ...(acta || {}),
        fecha, minutos: Number($('#cap-af-min').value) || null,
        titulo: txt('#cap-af-titulo'), instructor: txt('#cap-af-inst'), objetivo: txt('#cap-af-obj'),
        eficacia_forma: txt('#cap-af-forma'), eficacia_responsable: txt('#cap-af-resp'),
        eficacia_resultado: txt('#cap-af-ref'), curso_resultado: txt('#cap-af-rcu'),
        observaciones: txt('#cap-af-obs'), asistentes, imagenes: [...imagenes, ...subidas],
      };
      if (!acta) nueva.cargada_por = obtenerUsuario()?.nombre || 'Tablero';
      await guardar(nueva);
      quitadas.forEach(im => borrarArchivoActa(im.ruta).catch(() => {}));
      cerrar();
    } catch (e) {
      mostrar(`No se pudo guardar: ${e.message}`);
      $('#cap-af-guardar').disabled = false;
    }
  });
}

// Historial por persona del año: cuántas capacitaciones y horas tiene cada uno; al tocarlo se
// abren sus actas. items: [{ acta, capacitacion }] de todas las filas del año.
export function abrirPorPersona({ anio, items, plantel = [] }) {
  let busqueda = '', conSinCap = false;
  const modal = document.createElement('div');
  modal.className = 'venc__modal-overlay';
  modal.innerHTML = `
    <div class="venc__modal cap__visor" role="dialog" aria-modal="true" aria-labelledby="cap-pp-tit">
      <div class="cap__visor-cab">
        <div><h3 class="venc__modal-titulo" id="cap-pp-tit">Capacitaciones por persona · ${anio}</h3>
          <p class="venc__ayuda">Según las actas firmadas cargadas en el plan. Tocá una persona para ver sus actas.</p></div>
        <button class="venc__btn-sec" id="cap-pp-cerrar">Cerrar</button>
      </div>
      <div class="cap__filtros">
        <input type="search" class="venc__input cap__buscar" id="cap-pp-buscar" placeholder="Buscar persona o puesto…" aria-label="Buscar persona">
        <label class="cap__check"><input type="checkbox" id="cap-pp-sincap"> Mostrar también a las personas activas sin capacitaciones</label>
      </div>
      <div id="cap-pp-cuerpo"></div>
    </div>`;
  document.body.appendChild(modal);
  const $ = s => modal.querySelector(s);
  const cerrar = () => cerrarConAnimacion(modal, () => modal.remove());
  modal.addEventListener('click', ev => { if (ev.target === modal) cerrar(); });
  modal.addEventListener('keydown', ev => { if (ev.key === 'Escape') cerrar(); });
  $('#cap-pp-cerrar').addEventListener('click', cerrar);

  const datos = () => {
    const porClave = new Map();
    items.forEach(it => (it.acta.asistentes || []).forEach(p => {
      const k = clavePersonaCap(p);
      if (!porClave.has(k)) porClave.set(k, { ...p, items: [] });
      porClave.get(k).items.push(it);
    }));
    if (conSinCap) plantel.filter(e => e.activo).forEach(e => {
      const k = `${Number(e.legajo)}|${e.empresa}`;
      if (!porClave.has(k)) porClave.set(k, { legajo: Number(e.legajo), empresa: e.empresa, nombre: nombrePlantel(e), puesto: e.desc_puesto, items: [] });
    });
    // Puesto actual y si sigue activo, del plantel (el acta guarda los del momento).
    porClave.forEach(p => {
      const e = p.legajo && plantel.find(x => Number(x.legajo) === p.legajo && x.empresa === p.empresa);
      if (e) { p.puesto = e.desc_puesto; p.activo = e.activo; }
    });
    const q = norm(busqueda);
    return [...porClave.values()]
      .filter(p => !q || norm(`${p.nombre} ${p.puesto}`).includes(q))
      .sort((a, b) => horasDe(b.items.map(i => i.acta)) - horasDe(a.items.map(i => i.acta)) || String(a.nombre).localeCompare(String(b.nombre)));
  };
  let lista = [];
  const pintar = () => {
    lista = datos();
    const sin = lista.filter(p => !p.items.length).length;
    $('#cap-pp-cuerpo').innerHTML = lista.length ? `
      <p class="cap__resumen">${lista.length} personas${conSinCap ? ` · <span class="cap__falta">${sin} sin capacitaciones</span>` : ''}</p>
      <div class="venc__tabla-wrap"><table class="venc__tabla cap__tabla">
        <thead><tr><th>Persona</th><th>Puesto</th><th>Empresa</th><th class="cap__num">Capacitaciones</th><th class="cap__num">Horas</th><th>Última</th></tr></thead>
        <tbody>${lista.map((p, i) => {
          const actas = p.items.map(it => it.acta);
          const ult = actas.map(a => a.fecha).filter(Boolean).sort().pop();
          return `<tr class="cap__fila ${actas.length ? '' : 'cap__fila--sin'}" data-p="${i}" tabindex="0">
            <td class="venc__td-bold">${esc(p.nombre)}${p.legajo ? '' : ' <small class="venc__td-muted">(sin legajo)</small>'}${p.activo === false ? ' <small class="venc__td-muted">(inactivo)</small>' : ''}</td>
            <td>${esc(p.puesto) || '—'}</td><td>${esc(p.empresa) || '—'}</td>
            <td class="cap__num">${actas.length || '<span class="cap__falta">0</span>'}</td>
            <td class="cap__num">${f1(horasDe(actas))}</td>
            <td>${ult ? fmtFechaCap(ult) : '—'}</td>
          </tr>`;
        }).join('')}</tbody></table></div>` : '<p class="venc__vacio">No hay personas con actas cargadas.</p>';
  };
  const ver = i => {
    const p = lista[i];
    if (!p || !p.items.length) return;
    abrirVisorActas(p.items, { titulo: p.nombre, subtitulo: `${p.puesto ? `${p.puesto} · ` : ''}${p.items.length} capacitaciones · ${f1(horasDe(p.items.map(x => x.acta)))} h en ${anio}` });
  };
  $('#cap-pp-cuerpo').addEventListener('click', ev => { const tr = ev.target.closest('[data-p]'); if (tr) ver(Number(tr.dataset.p)); });
  $('#cap-pp-cuerpo').addEventListener('keydown', ev => { if (ev.key === 'Enter' && ev.target.dataset.p) ver(Number(ev.target.dataset.p)); });
  $('#cap-pp-buscar').addEventListener('input', ev => { busqueda = ev.target.value; pintar(); });
  $('#cap-pp-sincap').addEventListener('change', ev => { conSinCap = ev.target.checked; pintar(); });
  pintar();
  $('#cap-pp-buscar').focus();
}
