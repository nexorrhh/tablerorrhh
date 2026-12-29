// Horas y Presentismo → Novedades → Chequeo del día.
// Lee el archivo de fichadas que se baja del reloj biométrico (.txt, formato
// "Nombre,Apellido;legajoReloj;DD/MM/AAAA;HH:MM", una línea por marcación) y arma el chequeo del
// día: quién fichó y a qué hora, quién está de vacaciones (planificación oficial de Vacaciones) y
// quién no fichó. Para los que no ficharon, RRHH marca si vino igual (y a qué hora), si faltó o si
// no le correspondía venir. Eso se guarda por día (rrhh_chequeo_diario) y es la base del informe
// de ausentismo diario. Si se vuelve a subir el archivo del mismo día, lo marcado se conserva.

import { sbTraerTodoCache } from '../data/supabase-rest.js';
import { obtenerClasificacionPuestos, tipoPuesto } from '../data/clasificacion-puestos.js';
import { obtenerExentosFichada } from '../data/fichadas-exentos.js';
import { obtenerChequeo, guardarChequeo, vacacionesDelDia, ChequeoNoInstalado } from '../data/chequeo-diario.js';
import { obtenerUsuario } from '../data/usuario-activo.js';
import { montarHistorialChequeos } from './chequeo-historial.js';

const TIPO_LABEL   = { quincenal: 'Quincenales — Personal de taller', mensual: 'Mensuales — Personal administrativo' };
const ESTADO_LABEL = { a_tiempo: 'A tiempo', tarde: 'Tarde', sin_fichar: 'No fichó' };
// Lo que RRHH marca para quien no fichó. Las claves son los estados que se guardan.
const MARCAS = [
  ['sin_revisar',    'Sin revisar'],
  ['vino',           'Vino sin fichar'],
  ['falto',          'Faltó'],
  ['no_corresponde', 'No le correspondía venir'],
];
const UMBRAL_KEY    = { quincenal: 'rrhh_fichadas_umbral_quincenal', mensual: 'rrhh_fichadas_umbral_mensual' };
const UMBRAL_DEFAULT = { quincenal: '07:00', mensual: '08:00' };

function eP(s) { return (s || '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;'); }
function normNombre(s) {
  return (s || '').toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '')
    .replace(/[^a-z\s]/g, '').split(/\s+/).filter(Boolean).sort().join(' ');
}

function leerUmbrales() {
  const u = { ...UMBRAL_DEFAULT };
  try {
    for (const tipo of ['quincenal', 'mensual']) {
      const v = localStorage.getItem(UMBRAL_KEY[tipo]);
      if (v && /^\d{2}:\d{2}$/.test(v)) u[tipo] = v;
    }
  } catch {}
  return u;
}
function guardarUmbral(tipo, valor) {
  try { localStorage.setItem(UMBRAL_KEY[tipo], valor); } catch {}
}

// ── Parseo del archivo del reloj ──────────────────────────────────────────────
function parsearFichadas(texto) {
  const eventos = [];
  texto.split(/\r?\n/).forEach(linea => {
    const l = linea.trim();
    if (!l) return;
    const partes = l.split(';');
    if (partes.length < 4) return;
    const nombreCrudo = partes[0].trim();
    const legajoReloj = partes[1].trim();
    const mFecha = partes[2].trim().match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})$/);
    const hora = partes[3].trim();
    if (!nombreCrudo || !legajoReloj || !mFecha || !/^\d{2}:\d{2}$/.test(hora)) return;
    const [, dd, mm, aaaa] = mFecha;
    eventos.push({ nombreCrudo, legajoReloj, fecha: `${aaaa}-${mm.padStart(2, '0')}-${dd.padStart(2, '0')}`, hora });
  });
  if (!eventos.length) throw new Error('No se encontró ninguna fichada reconocible en el archivo. Verificá que sea el .txt que exporta el reloj.');
  return eventos;
}

// El archivo normalmente trae un solo día, pero por las dudas nos quedamos con el que
// tiene más marcaciones (si hubiera alguna línea suelta de otro día, no lo arrastra).
function fechaPredominante(eventos) {
  const conteo = new Map();
  eventos.forEach(e => conteo.set(e.fecha, (conteo.get(e.fecha) || 0) + 1));
  return [...conteo.entries()].sort((a, b) => b[1] - a[1] || b[0].localeCompare(a[0]))[0][0];
}

// Pasado el mediodía ninguna marca puede ser una entrada real (nadie entra a las 16hs) — si
// la más temprana del día ya es de la tarde, es la salida y a la persona simplemente no le
// quedó registrada la entrada. Mejor tratarla como "no fichó" que mostrar una hora imposible.
const CORTE_MEDIODIA = '12:00';

// Primera marcación del día por legajo del reloj = hora de entrada (se ignoran las
// marcaciones de salida y los duplicados, que sólo importan para armar la hora mínima).
function primerasFichadas(eventos, fecha) {
  const porLegajoReloj = new Map();
  eventos.filter(e => e.fecha === fecha).forEach(e => {
    const actual = porLegajoReloj.get(e.legajoReloj);
    if (!actual || e.hora < actual.hora) porLegajoReloj.set(e.legajoReloj, e);
  });
  return [...porLegajoReloj.values()].filter(e => e.hora < CORTE_MEDIODIA);
}

// ── Matcheo contra el plantel ──────────────────────────────────────────────────
// El reloj numera a la gente de taller/planta con su legajo real de Tango (coincide
// directo), pero a buena parte del resto le asigna un ID propio que no tiene relación
// con el legajo de Tango — para esos, la única forma de identificarlos es por nombre.
function construirIndices(empleados) {
  const porLegajo = new Map();
  empleados.forEach(e => {
    const k = String(e.legajo);
    if (!porLegajo.has(k)) porLegajo.set(k, []);
    porLegajo.get(k).push(e);
  });
  const porNombre = new Map();
  empleados.forEach(e => {
    const k = normNombre(e.apellido_y_nombre);
    if (k && !porNombre.has(k)) porNombre.set(k, e);
  });
  return { porLegajo, porNombre };
}

function matchearPersona(ev, indices) {
  const candidatos = indices.porLegajo.get(ev.legajoReloj) || [];
  if (candidatos.length === 1) return candidatos[0];
  const nombreNorm = normNombre(ev.nombreCrudo.replace(',', ' '));
  if (candidatos.length > 1) {
    // Mismo legajo en Cimomet y Co.mo.ing (números repetidos entre empresas) — desempatar por nombre.
    return candidatos.find(e => normNombre(e.apellido_y_nombre) === nombreNorm) || candidatos[0];
  }
  // Co.mo.ing numera su reloj como 10000 + legajo real de Tango (legajo 361 → ID de reloj
  // 10361) — confirmado por RRHH. Se prueba ANTES del matcheo por nombre porque es más preciso:
  // el reloj trae errores de tipeo en varios nombres de Co.mo.ing ("Benitez" en vez de "Benito",
  // "Gonzales" en vez de "Gonzalez"), así que el nombre no siempre alcanza para identificarlos.
  if (/^10\d{3}$/.test(ev.legajoReloj)) {
    const candidatosComoing = (indices.porLegajo.get(String(+ev.legajoReloj - 10000)) || [])
      .filter(e => e.empresa === 'COMOING');
    if (candidatosComoing.length === 1) return candidatosComoing[0];
  }
  return indices.porNombre.get(nombreNorm) || null;
}

// ── Armado del informe ──────────────────────────────────────────────────────────
// `vacaciones`: Map "legajo|empresa" -> { desde, hasta } de quienes están de vacaciones ese día.
function construirInforme(primeras, empleadosActivos, mapaClasif, indices, umbrales, vacaciones) {
  const entradaPorClave = new Map(); // "legajo|empresa" -> { hora }
  const sinIdentificar = [];
  primeras.forEach(ev => {
    const emp = matchearPersona(ev, indices);
    if (!emp) { sinIdentificar.push(ev); return; }
    // `primeras` ya viene con el mínimo por ID de reloj, pero una misma persona puede
    // aparecer bajo DOS ID de reloj distintos el mismo día (su legajo real y el
    // transformado de Co.mo.ing, por ejemplo) — acá hay que quedarse con el más
    // temprano de los dos, no con el último que se procese.
    const key = `${emp.legajo}|${emp.empresa}`;
    const actual = entradaPorClave.get(key);
    if (!actual || ev.hora < actual.hora) entradaPorClave.set(key, { hora: ev.hora });
  });

  const grupos = { quincenal: [], mensual: [] };
  empleadosActivos.forEach(emp => {
    const tipo = tipoPuesto(emp.desc_puesto, mapaClasif);
    if (tipo !== 'quincenal' && tipo !== 'mensual') return; // sin clasificar: fuera de este informe
    const clave = `${emp.legajo}|${emp.empresa}`;
    const reg = entradaPorClave.get(clave);
    const estado = !reg ? 'sin_fichar' : reg.hora > umbrales[tipo] ? 'tarde' : 'a_tiempo';
    const vac = vacaciones.get(`${Number(emp.legajo)}|${emp.empresa}`) || null;
    grupos[tipo].push({ ...emp, clave, tipo, hora: reg ? reg.hora : null, estado, vac });
  });

  const orden = { tarde: 0, a_tiempo: 1, sin_fichar: 2 };
  Object.values(grupos).forEach(lista => lista.sort((a, b) =>
    orden[a.estado] - orden[b.estado]
    || (a.hora || '').localeCompare(b.hora || '')
    || (a.apellido_y_nombre || '').localeCompare(b.apellido_y_nombre || '')
  ));

  return { grupos, sinIdentificar };
}

const fmtCorta = iso => iso ? `${iso.slice(8, 10)}/${iso.slice(5, 7)}` : '';

export async function renderizarPresentismoFichadas(contenedor) {
  contenedor.innerHTML = '<p class="plantel__cargando">Cargando plantel…</p>';

  let empleados = [], mapaClasif = new Map(), exentos = [];
  try {
    const [emps, mc, ex] = await Promise.all([
      sbTraerTodoCache('empleados?select=legajo,apellido_y_nombre,empresa,desc_puesto,activo&order=id.asc'),
      obtenerClasificacionPuestos(),
      // Fallback intencional: sin la lista de exentos el informe sirve igual (solo muestra a
      // esas personas como "No fichó"), así que no se bloquea la pantalla.
      obtenerExentosFichada().catch(e => { console.warn('No se pudo leer la lista de exentos de fichada', e); return []; }),
    ]);
    empleados = emps;
    mapaClasif = mc;
    exentos = ex;
  } catch (e) {
    contenedor.innerHTML = `<div class="pres__vacio">Error al cargar el plantel: ${eP(e.message)}</div>`;
    return;
  }

  // Gente que nunca va a fichar (directores, o personas puntuales por algún motivo propio)
  // no debe ensuciar el "no fichó" del informe. La lista la administra RRHH desde
  // Parametrización → Fichadas — acá solo se respeta.
  const exentosSet = new Set(exentos.map(e => `${e.legajo}|${e.empresa}`));
  const empleadosActivos = empleados.filter(e => e.activo && !exentosSet.has(`${e.legajo}|${e.empresa}`));
  const indices = construirIndices(empleados);
  let umbrales = leerUmbrales();
  let ultimoResultado = null; // { primeras, fecha } — para recalcular sin releer el archivo
  let vacaciones = new Map();
  let avisoVacaciones = '';
  // Lo que RRHH marcó para quien no fichó: "legajo|empresa" -> { estado, hora, motivo }.
  let marcas = new Map();
  let avisoGuardado = '';   // texto de estado del guardado (o por qué no se puede guardar)
  let sePuedeGuardar = true;
  let cambiosSinGuardar = false;
  let personasDelDia = [];  // última lista armada, para guardar y para los totales

  contenedor.innerHTML = `
    <div class="pres__carga-wrap">
      <div class="pres__carga-cabecera">
        <h2 class="pres__titulo">Chequeo del día</h2>
        <p class="pres__subtitulo">
          Subí el archivo de fichadas que baja del reloj (.txt). Se arma quién llegó y a qué hora,
          quién está de vacaciones y quién no fichó. A los que no ficharon marcales si vinieron igual
          (con la hora), si faltaron o si no les correspondía venir, y guardá el chequeo: queda
          registrado por día para el informe de ausentismo. Se guarda recién cuando están todos
          marcados. Si volvés a subir el archivo del mismo día, lo que ya marcaste se mantiene.
        </p>
      </div>

      <div id="fich-historial" class="chqh"><p class="plantel__cargando">Revisando los chequeos guardados…</p></div>

      <div class="pres__carga-zona" id="fich-zona">
        <input type="file" id="fich-file" accept=".txt" class="pres__file-input">
        <label for="fich-file" class="pres__file-label">
          <svg width="32" height="32" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
            <path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"/>
            <polyline points="17 8 12 3 7 8"/><line x1="12" y1="3" x2="12" y2="15"/>
          </svg>
          <span>Hacé clic para seleccionar el archivo</span>
          <span class="pres__file-hint">.txt exportado del reloj</span>
        </label>
      </div>

      <div id="fich-estado" class="pres__estado" style="display:none"></div>
      <div id="fich-informe"></div>
    </div>
  `;

  const fileInput  = contenedor.querySelector('#fich-file');
  const zonaDiv    = contenedor.querySelector('#fich-zona');
  const estadoDiv  = contenedor.querySelector('#fich-estado');
  const informeDiv = contenedor.querySelector('#fich-informe');
  const historial  = montarHistorialChequeos(contenedor.querySelector('#fich-historial'));

  zonaDiv.addEventListener('dragover',  e => { e.preventDefault(); zonaDiv.classList.add('pres__carga-zona--drag'); });
  zonaDiv.addEventListener('dragleave', () => zonaDiv.classList.remove('pres__carga-zona--drag'));
  zonaDiv.addEventListener('drop', e => {
    e.preventDefault();
    zonaDiv.classList.remove('pres__carga-zona--drag');
    const f = e.dataTransfer.files[0];
    if (f) procesarArchivo(f);
  });
  fileInput.addEventListener('change', e => { if (e.target.files[0]) procesarArchivo(e.target.files[0]); });

  function procesarArchivo(file) {
    estadoDiv.style.display = 'block';
    estadoDiv.innerHTML = '<div class="pres__leyendo">Leyendo archivo...</div>';
    informeDiv.innerHTML = '';
    const reader = new FileReader();
    reader.onload = async () => {
      try {
        const eventos = parsearFichadas(String(reader.result));
        const fecha = fechaPredominante(eventos);
        const primeras = primerasFichadas(eventos, fecha);
        ultimoResultado = { primeras, fecha };
        await cargarDatosDelDia(fecha);
        estadoDiv.style.display = 'none';
        renderInforme();
      } catch (err) {
        estadoDiv.innerHTML = `<div class="pres__msg-error">Error al leer el archivo: ${eP(err.message)}</div>`;
      }
    };
    reader.onerror = () => {
      estadoDiv.innerHTML = '<div class="pres__msg-error">No se pudo leer el archivo.</div>';
    };
    reader.readAsText(file, 'utf-8');
  }

  // Vacaciones de ese día y lo que ya se había guardado del chequeo (si se había hecho).
  async function cargarDatosDelDia(fecha) {
    const [vac, guardado] = await Promise.all([
      vacacionesDelDia(fecha).then(v => ({ v }), e => ({ e })),
      obtenerChequeo(fecha).then(g => ({ g }), e => ({ e })),
    ]);
    vacaciones = vac.v || new Map();
    avisoVacaciones = vac.e ? `No se pudieron leer las vacaciones (${eP(vac.e.message)}): nadie figura de vacaciones.` : '';
    marcas = new Map();
    cambiosSinGuardar = false;
    if (guardado.e) {
      sePuedeGuardar = false;
      avisoGuardado = guardado.e instanceof ChequeoNoInstalado
        ? guardado.e.message
        : `No se pudo leer lo guardado de este día: ${eP(guardado.e.message)}`;
      return;
    }
    sePuedeGuardar = true;
    const filas = guardado.g;
    filas.filter(f => !f.ficho && ['vino', 'falto', 'no_corresponde', 'sin_revisar'].includes(f.estado))
      .forEach(f => marcas.set(`${f.legajo}|${f.empresa}`, {
        estado: f.estado, hora: f.hora_llegada ? String(f.hora_llegada).slice(0, 5) : '', motivo: f.motivo || '',
      }));
    const ultima = filas.reduce((m, f) => (!m || f.actualizado_en > m.actualizado_en ? f : m), null);
    avisoGuardado = ultima
      ? `Chequeo de este día guardado el ${new Date(ultima.actualizado_en).toLocaleString('es-AR', { dateStyle: 'short', timeStyle: 'short' })}${ultima.revisado_por ? ` por ${eP(ultima.revisado_por)}` : ''}. Lo marcado se recuperó.`
      : 'Este día todavía no se guardó.';
  }

  function fmtFechaLarga(iso) {
    const [aaaa, mm, dd] = iso.split('-');
    const d = new Date(`${iso}T00:00:00`);
    const dias = ['domingo', 'lunes', 'martes', 'miércoles', 'jueves', 'viernes', 'sábado'];
    return `${dias[d.getDay()]} ${dd}/${mm}/${aaaa}`;
  }

  const marcaDe = p => marcas.get(p.clave) || { estado: 'sin_revisar', hora: '', motivo: '' };

  // Cómo queda cada persona para el informe del día.
  function estadoFinal(p) {
    if (p.hora) return 'vino';                // fichó (aunque figure de vacaciones: va como alerta)
    if (p.vac) return 'vacaciones';
    return marcaDe(p).estado;
  }

  function totales() {
    const t = { esperados: 0, vino: 0, falto: 0, no_corresponde: 0, sin_revisar: 0, vacaciones: 0, alertas: 0 };
    personasDelDia.forEach(p => {
      const e = estadoFinal(p);
      t[e]++;
      if (e !== 'vacaciones') t.esperados++;
      if (p.hora && p.vac) t.alertas++;
    });
    return t;
  }

  function htmlTotales() {
    const t = totales();
    const item = (n, txt, cls = '') => `<div class="fich__tot ${cls}"><b>${n}</b><span>${txt}</span></div>`;
    return `
      ${item(t.esperados, 'tenían que venir')}
      ${item(t.vino, 'vinieron', 'fich__tot--ok')}
      ${item(t.falto, 'faltaron', 'fich__tot--mal')}
      ${item(t.no_corresponde, 'no les correspondía')}
      ${item(t.sin_revisar, 'sin revisar', t.sin_revisar ? 'fich__tot--aviso' : '')}
      ${item(t.vacaciones, 'de vacaciones')}
      ${t.alertas ? item(t.alertas, 'para revisar', 'fich__tot--mal') : ''}`;
  }

  // Aclara sobre cuántas personas se arma el chequeo y a quién no se cuenta (la lista de exentos
  // de fichar, hoy Gerencia; se edita en Parametrización).
  function htmlNotaPlantel() {
    const motivos = [...new Set(exentos.map(e => e.motivo).filter(Boolean))].join(', ');
    const fuera = exentos.length
      ? ` No se cuentan ${exentos.length} persona${exentos.length !== 1 ? 's' : ''} que no fichan${motivos ? ` (${eP(motivos)})` : ''}: ${exentos.map(e => eP(e.nombre)).join(' · ')}.`
      : '';
    return `<p class="fich__nota-plantel">Chequeo sobre ${personasDelDia.length} personas activas.${fuera}</p>`;
  }

  // El chequeo se guarda completo o no se guarda: un día con gente sin marcar no sirve para el
  // informe de ausentismo (no se sabe si faltó o vino).
  function pendientesDeMarcar() {
    let sinMarcar = 0, sinHora = 0;
    personasDelDia.forEach(p => {
      if (p.hora || p.vac) return;
      const m = marcaDe(p);
      if (m.estado === 'sin_revisar') sinMarcar++;
      else if (m.estado === 'vino' && !m.hora) sinHora++;
    });
    return { sinMarcar, sinHora };
  }

  function textoPendientes({ sinMarcar, sinHora }) {
    const partes = [];
    if (sinMarcar) partes.push(`falta${sinMarcar === 1 ? '' : 'n'} marcar ${sinMarcar} persona${sinMarcar === 1 ? '' : 's'} que no ${sinMarcar === 1 ? 'fichó' : 'ficharon'}`);
    if (sinHora) partes.push(`falta la hora de llegada de ${sinHora} que ${sinHora === 1 ? 'vino' : 'vinieron'} sin fichar`);
    return partes.length ? `Para guardar, ${partes.join(' y ')}.` : '';
  }

  function refrescarGuardar() {
    const btn = informeDiv.querySelector('#fich-guardar');
    const est = informeDiv.querySelector('#fich-guardado');
    if (!btn || !est || !sePuedeGuardar) return;
    const falta = textoPendientes(pendientesDeMarcar());
    btn.disabled = !!falta;
    if (falta) est.innerHTML = `<span class="fich__sin-guardar">${falta}</span>`;
    else if (cambiosSinGuardar) est.innerHTML = '<span class="fich__sin-guardar">Hay cambios sin guardar.</span>';
    else est.textContent = avisoGuardado;
  }

  function refrescarTotales() {
    const cont = informeDiv.querySelector('#fich-totales');
    if (cont) cont.innerHTML = htmlTotales();
    refrescarGuardar();
  }

  function renderInforme() {
    if (!ultimoResultado) return;
    const { primeras, fecha } = ultimoResultado;
    const { grupos, sinIdentificar } = construirInforme(primeras, empleadosActivos, mapaClasif, indices, umbrales, vacaciones);
    personasDelDia = [...grupos.quincenal, ...grupos.mensual];
    const alertas = personasDelDia.filter(p => p.hora && p.vac);

    informeDiv.innerHTML = `
      <div class="fich__resumen-top">
        <div class="fich__fecha">Chequeo del <strong>${eP(fmtFechaLarga(fecha))}</strong></div>
        <div class="fich__umbrales">
          <label>Límite quincenales <input type="time" id="fich-umbral-quincenal" value="${umbrales.quincenal}"></label>
          <label>Límite mensuales <input type="time" id="fich-umbral-mensual" value="${umbrales.mensual}"></label>
        </div>
      </div>

      <div class="fich__totales" id="fich-totales">${htmlTotales()}</div>
      ${htmlNotaPlantel()}
      <div class="fich__guardar-bar">
        <button type="button" class="pres__btn-ir-carga" id="fich-guardar" ${sePuedeGuardar ? '' : 'disabled'}>Guardar chequeo del día</button>
        <span id="fich-guardado" class="fich__guardado">${avisoGuardado}</span>
      </div>
      ${avisoVacaciones ? `<div class="pres__msg-error">${avisoVacaciones}</div>` : ''}

      ${alertas.length ? `
        <div class="fich__alertas">
          <h3 class="fich__grupo-tit">Para revisar: fichó estando de vacaciones (${alertas.length})</h3>
          <p class="fich__alertas-txt">Figuran de vacaciones en la planificación oficial pero ficharon. Se cuentan como que vinieron;
          si vinieron a trabajar, corregí sus vacaciones en el módulo Vacaciones.</p>
          <ul>${alertas.map(p => `<li><strong>${eP(p.apellido_y_nombre)}</strong> (leg. ${p.legajo}) — vacaciones del ${fmtCorta(p.vac.desde)} al ${fmtCorta(p.vac.hasta)}, fichó a las ${p.hora}</li>`).join('')}</ul>
        </div>` : ''}

      ${seccionGrupo('quincenal', grupos.quincenal)}
      ${seccionGrupo('mensual', grupos.mensual)}

      ${sinIdentificar.length ? `
        <details class="fich__sin-id">
          <summary>${sinIdentificar.length} fichada${sinIdentificar.length !== 1 ? 's' : ''} sin identificar — no matchean con nadie del plantel activo</summary>
          <ul class="fich__sin-id-lista">
            ${sinIdentificar.map(e => `<li>${eP(e.nombreCrudo)} — legajo reloj ${eP(e.legajoReloj)} — ${eP(e.hora)}</li>`).join('')}
          </ul>
        </details>` : ''}
    `;

    informeDiv.querySelector('#fich-umbral-quincenal').addEventListener('change', e => {
      umbrales = { ...umbrales, quincenal: e.target.value || UMBRAL_DEFAULT.quincenal };
      guardarUmbral('quincenal', umbrales.quincenal);
      renderInforme();
    });
    informeDiv.querySelector('#fich-umbral-mensual').addEventListener('change', e => {
      umbrales = { ...umbrales, mensual: e.target.value || UMBRAL_DEFAULT.mensual };
      guardarUmbral('mensual', umbrales.mensual);
      renderInforme();
    });
    informeDiv.querySelector('#fich-guardar').addEventListener('click', guardar);
    refrescarGuardar();
  }

  // Marcas de quien no fichó: se actualizan en el lugar (sin rearmar todo) para no perder el
  // foco mientras se escribe la hora o el motivo.
  informeDiv.addEventListener('change', manejarMarca);
  informeDiv.addEventListener('input', manejarMarca);
  function manejarMarca(ev) {
    const fila = ev.target.closest('tr[data-clave]');
    if (!fila || !ev.target.matches('.fich__marca, .fich__hora, .fich__motivo')) return;
    const clave = fila.dataset.clave;
    const m = { ...(marcas.get(clave) || { estado: 'sin_revisar', hora: '', motivo: '' }) };
    if (ev.target.matches('.fich__marca')) m.estado = ev.target.value;
    if (ev.target.matches('.fich__hora')) m.hora = ev.target.value;
    if (ev.target.matches('.fich__motivo')) m.motivo = ev.target.value;
    marcas.set(clave, m);
    fila.querySelector('.fich__hora').hidden = m.estado !== 'vino';
    fila.querySelector('.fich__motivo').hidden = m.estado !== 'no_corresponde' && m.estado !== 'falto';
    fila.querySelector('.fich__motivo').placeholder = m.estado === 'falto' ? 'Observación (opcional)' : 'Motivo: licencia, ART, franco…';
    fila.classList.toggle('fich__fila--pend', m.estado === 'sin_revisar');
    cambiosSinGuardar = true;
    refrescarTotales();
  }

  async function guardar() {
    const btn = informeDiv.querySelector('#fich-guardar');
    const est = informeDiv.querySelector('#fich-guardado');
    const { fecha } = ultimoResultado;
    const falta = textoPendientes(pendientesDeMarcar());
    if (falta) { est.innerHTML = `<span class="fich__sin-guardar">${falta}</span>`; return; }
    const por = obtenerUsuario()?.nombre || null;
    const filas = personasDelDia.map(p => {
      const estado = estadoFinal(p);
      const m = marcaDe(p);
      const hora = p.hora || (estado === 'vino' && m.hora ? m.hora : null);
      return {
        fecha, legajo: Number(p.legajo), empresa: p.empresa, apellido_y_nombre: p.apellido_y_nombre,
        desc_puesto: p.desc_puesto || null, tipo: p.tipo, estado, ficho: !!p.hora,
        hora_llegada: hora, tarde: hora ? hora > umbrales[p.tipo] : null,
        motivo: !p.hora && !p.vac && (estado === 'no_corresponde' || estado === 'falto') ? (m.motivo.trim() || null) : null,
        alerta: p.hora && p.vac ? `Fichó estando de vacaciones (${fmtCorta(p.vac.desde)} al ${fmtCorta(p.vac.hasta)})` : null,
        revisado_por: por, actualizado_en: new Date().toISOString(),
      };
    });
    btn.disabled = true;
    est.textContent = 'Guardando…';
    try {
      await guardarChequeo(filas);
      cambiosSinGuardar = false;
      avisoGuardado = `Guardado a las ${new Date().toLocaleTimeString('es-AR', { hour: '2-digit', minute: '2-digit', hour12: false })}.`;
      est.textContent = avisoGuardado;
      historial.refrescar();
    } catch (e) {
      est.innerHTML = `<span class="fich__sin-guardar">No se pudo guardar: ${eP(e.message)}</span>`;
    } finally {
      btn.disabled = false;
    }
  }

  function seccionGrupo(tipo, lista) {
    if (!lista.length) return '';
    const sinFichar  = lista.filter(p => !p.hora && !p.vac);
    const tarde      = lista.filter(p => p.estado === 'tarde');
    const bien       = lista.filter(p => p.estado === 'a_tiempo');
    const deVacaciones = lista.filter(p => !p.hora && p.vac);
    return `
      <div class="fich__grupo">
        <div class="fich__grupo-header">
          <h3 class="fich__grupo-tit">${TIPO_LABEL[tipo]}</h3>
          <div class="fich__chips">
            <span class="fich__chip fich__chip--a_tiempo">${bien.length} a tiempo</span>
            <span class="fich__chip fich__chip--tarde">${tarde.length} tarde</span>
            <span class="fich__chip fich__chip--sin_fichar">${sinFichar.length} no fichó</span>
            ${deVacaciones.length ? `<span class="fich__chip fich__chip--vac">${deVacaciones.length} de vacaciones</span>` : ''}
          </div>
        </div>

        ${sinFichar.length ? `
          <h4 class="fich__sub">No ficharon: marcá qué pasó con cada uno</h4>
          ${tablaSinFichar(sinFichar)}` : '<p class="pres__vacio-small">Ficharon todos los que tenían que venir.</p>'}

        ${tarde.length ? `<h4 class="fich__sub">Llegaron tarde</h4>${tablaFichadas(tarde)}` : ''}

        ${bien.length ? `
          <details class="fich__bien">
            <summary>${bien.length} a tiempo — ver</summary>
            ${tablaFichadas(bien)}
          </details>` : ''}

        ${deVacaciones.length ? `
          <details class="fich__bien">
            <summary>${deVacaciones.length} de vacaciones — no se los espera hoy</summary>
            <div class="pres__tabla-wrap">
              <table class="pres__tabla">
                <thead><tr><th class="pres__th--leg">Leg.</th><th>Nombre</th><th class="pres__th--dep">Sector</th><th>Vacaciones</th></tr></thead>
                <tbody>${deVacaciones.map(p => `<tr>
                  <td class="pres__td--leg">${p.legajo}</td><td>${eP(p.apellido_y_nombre)}</td>
                  <td class="pres__td--dep">${eP(p.desc_puesto || '—')}</td>
                  <td>del ${fmtCorta(p.vac.desde)} al ${fmtCorta(p.vac.hasta)}</td></tr>`).join('')}</tbody>
              </table>
            </div>
          </details>` : ''}
      </div>
    `;
  }

  function tablaSinFichar(lista) {
    return `
      <div class="pres__tabla-wrap">
        <table class="pres__tabla">
          <thead><tr>
            <th class="pres__th--leg">Leg.</th>
            <th>Nombre</th>
            <th class="pres__th--dep">Sector</th>
            <th>Qué pasó</th>
            <th>Hora de llegada / motivo</th>
          </tr></thead>
          <tbody>
            ${lista.map(p => {
              const m = marcaDe(p);
              return `
              <tr data-clave="${eP(p.clave)}" class="${m.estado === 'sin_revisar' ? 'fich__fila--pend' : ''}">
                <td class="pres__td--leg">${p.legajo}</td>
                <td>${eP(p.apellido_y_nombre)}</td>
                <td class="pres__td--dep">${eP(p.desc_puesto || '—')}</td>
                <td><select class="fich__marca" aria-label="Qué pasó con ${eP(p.apellido_y_nombre)}">
                  ${MARCAS.map(([v, txt]) => `<option value="${v}" ${m.estado === v ? 'selected' : ''}>${txt}</option>`).join('')}
                </select></td>
                <td>
                  <input type="time" class="fich__hora" value="${eP(m.hora)}" aria-label="Hora de llegada" ${m.estado === 'vino' ? '' : 'hidden'}>
                  <input type="text" class="fich__motivo" value="${eP(m.motivo)}" maxlength="120"
                    placeholder="${m.estado === 'falto' ? 'Observación (opcional)' : 'Motivo: licencia, ART, franco…'}"
                    aria-label="Motivo u observación" ${m.estado === 'no_corresponde' || m.estado === 'falto' ? '' : 'hidden'}>
                </td>
              </tr>`;
            }).join('')}
          </tbody>
        </table>
      </div>
    `;
  }

  function tablaFichadas(lista) {
    return `
      <div class="pres__tabla-wrap">
        <table class="pres__tabla">
          <thead><tr>
            <th class="pres__th--leg">Leg.</th>
            <th>Nombre</th>
            <th class="pres__th--dep">Sector</th>
            <th class="pres__th--num">Entrada</th>
            <th>Estado</th>
          </tr></thead>
          <tbody>
            ${lista.map(p => `
              <tr>
                <td class="pres__td--leg">${p.legajo}</td>
                <td>${eP(p.apellido_y_nombre)}${p.vac ? ' <span class="fich__badge fich__badge--tarde">Figura de vacaciones</span>' : ''}</td>
                <td class="pres__td--dep">${eP(p.desc_puesto || '—')}</td>
                <td class="pres__td--num">${p.hora || '—'}</td>
                <td><span class="fich__badge fich__badge--${p.estado}">${ESTADO_LABEL[p.estado]}</span></td>
              </tr>`).join('')}
          </tbody>
        </table>
      </div>
    `;
  }
}
