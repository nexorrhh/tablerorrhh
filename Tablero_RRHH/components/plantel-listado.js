import { sbTraerTodo } from '../data/supabase-rest.js';
import { escaparHtml as e } from './util.js';
import { obtenerClasificacionPuestos, tipoPuesto } from '../data/clasificacion-puestos.js';

const TIPO_LABEL = { mensual: 'Mensual', quincenal: 'Quincenal', sin_asignar: 'Sin asignar' };

export async function renderizarPlantelListado(contenedor) {
  contenedor.innerHTML = `<p class="plantel__cargando">Cargando listado de empleados…</p>`;

  let empleados;
  try {
    const [rows, mapaClasif] = await Promise.all([
      // Se lee la tabla (no v_empleados_activos) porque la vista no expone nacimiento ni ingreso.
      sbTraerTodo('empleados?select=legajo,apellido_y_nombre,empresa,desc_puesto,cuil,fecha_nacimiento,fecha_ingreso&activo=eq.true&order=id.asc'),
      obtenerClasificacionPuestos(),
    ]);
    empleados = rows;
    empleados.forEach(x => {
      x.desc_puesto = normalizarPuesto(x.desc_puesto);
      x.tipo = tipoPuesto(x.desc_puesto, mapaClasif);
      x.dni = dniDeCuil(x.cuil);
    });
    empleados.sort((a, b) => {
      if (a.empresa !== b.empresa) return a.empresa.localeCompare(b.empresa);
      return (a.apellido_y_nombre || '').localeCompare(b.apellido_y_nombre || '');
    });
  } catch (err) {
    console.error(err);
    contenedor.innerHTML = `
      <div class="estado-vacio">
        <div class="estado-vacio__icono">
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round">
            <circle cx="12" cy="12" r="10"/>
            <line x1="12" y1="8" x2="12" y2="12"/>
            <line x1="12" y1="16" x2="12.01" y2="16"/>
          </svg>
        </div>
        <h3 class="estado-vacio__titulo">Error al cargar listado</h3>
        <p class="estado-vacio__texto">No se pudo obtener el listado de empleados. Verificá la conexión con Supabase.</p>
      </div>
    `;
    return;
  }

  const puestosUnicos = [...new Set(
    empleados.map(e => e.desc_puesto).filter(Boolean).map(p => p.trim())
  )].sort();

  const cimometCount = empleados.filter(e => e.empresa === 'CIMOMET').length;
  const comoingCount = empleados.filter(e => e.empresa === 'COMOING').length;
  const tiposConGente = ['mensual', 'quincenal', 'sin_asignar'].filter(t => empleados.some(e => e.tipo === t));

  contenedor.innerHTML = `
    <div class="plantel">

      <div class="plantel__filtros">
        <input type="search" class="plantel__busqueda" placeholder="Buscar por nombre, legajo, DNI o CUIL…"
               id="plantel-busqueda" autocomplete="off">

        <div class="plantel__empresa-pills" role="group" aria-label="Filtrar por empresa">
          <button class="plantel__pill plantel__pill--activo" data-empresa="">
            Todos&ensp;<span class="plantel__pill-count">${empleados.length}</span>
          </button>
          <button class="plantel__pill plantel__pill--cimomet" data-empresa="CIMOMET">
            Cimomet&ensp;<span class="plantel__pill-count">${cimometCount}</span>
          </button>
          <button class="plantel__pill plantel__pill--comoing" data-empresa="COMOING">
            Co.mo.ing&ensp;<span class="plantel__pill-count">${comoingCount}</span>
          </button>
        </div>

        <div class="plantel__empresa-pills" role="group" aria-label="Filtrar por tipo de puesto">
          <button class="plantel__pill plantel__pill--activo" data-tipo="">
            Todos&ensp;<span class="plantel__pill-count">${empleados.length}</span>
          </button>
          ${tiposConGente.map(t => `
          <button class="plantel__pill" data-tipo="${t}">
            ${TIPO_LABEL[t]}&ensp;<span class="plantel__pill-count">${empleados.filter(e => e.tipo === t).length}</span>
          </button>`).join('')}
        </div>

        <select class="plantel__select-puesto" id="plantel-puesto">
          <option value="">Todos los puestos</option>
          ${puestosUnicos.map(p => `<option value="${e(p)}">${e(p)}</option>`).join('')}
        </select>

        <button type="button" class="plantel__pill" id="plantel-cumple" aria-pressed="false">
          Cumplen este mes&ensp;<span class="plantel__pill-count">${empleados.filter(cumpleEsteMes).length}</span>
        </button>

        <button type="button" class="venc__btn-sec" id="plantel-excel">⬇ Excel</button>
      </div>

      <p class="plantel__conteo" id="plantel-conteo">
        ${empleados.length} empleados
      </p>

      <div class="plantel__grilla" id="plantel-grilla">
        ${empleados.map(tarjetaEmpleado).join('')}
      </div>

    </div>
  `;

  // ── Interactividad ──
  let filtroEmpresa = '';
  let filtroTipo    = '';
  let soloCumple    = false;
  let visibles      = empleados;
  const inputBusqueda = contenedor.querySelector('#plantel-busqueda');
  const selectPuesto  = contenedor.querySelector('#plantel-puesto');
  const pillsEmpresa  = contenedor.querySelectorAll('[data-empresa]');
  const pillsTipo     = contenedor.querySelectorAll('[data-tipo]');
  const grilla        = contenedor.querySelector('#plantel-grilla');
  const conteoEl      = contenedor.querySelector('#plantel-conteo');

  function filtrar() {
    const texto  = inputBusqueda.value.toLowerCase().trim();
    const puesto = selectPuesto.value;

    const digitos = texto.replace(/\D/g, '');
    visibles = empleados.filter(x => {
      const okEmpresa = !filtroEmpresa || x.empresa === filtroEmpresa;
      const okTipo    = !filtroTipo    || x.tipo === filtroTipo;
      const okPuesto  = !puesto || (x.desc_puesto || '').trim() === puesto;
      const okCumple  = !soloCumple || cumpleEsteMes(x);
      // Con números se busca también por legajo, DNI y CUIL (con o sin guiones/puntos).
      const okTexto   = !texto || (x.apellido_y_nombre || '').toLowerCase().includes(texto)
        || (!!digitos && (String(x.legajo) === digitos || (x.cuil || '').replace(/\D/g, '').includes(digitos)));
      return okEmpresa && okTipo && okPuesto && okCumple && okTexto;
    });
    // En "Cumplen este mes" se ordena por día de cumpleaños.
    if (soloCumple) visibles = [...visibles].sort((a, b) => (a.fecha_nacimiento || '').slice(8).localeCompare((b.fecha_nacimiento || '').slice(8)));

    grilla.innerHTML = visibles.length
      ? visibles.map(tarjetaEmpleado).join('')
      : `<p class="plantel__sin-resultados">Sin resultados para la búsqueda.</p>`;

    const n = visibles.length;
    conteoEl.textContent = `${n} empleado${n !== 1 ? 's' : ''}`;
  }

  inputBusqueda.addEventListener('input', filtrar);
  selectPuesto.addEventListener('change', filtrar);

  pillsEmpresa.forEach(btn => {
    btn.addEventListener('click', () => {
      filtroEmpresa = btn.dataset.empresa;
      pillsEmpresa.forEach(b => b.classList.remove('plantel__pill--activo'));
      btn.classList.add('plantel__pill--activo');
      filtrar();
    });
  });

  const btnCumple = contenedor.querySelector('#plantel-cumple');
  btnCumple.addEventListener('click', () => {
    soloCumple = !soloCumple;
    btnCumple.classList.toggle('plantel__pill--activo', soloCumple);
    btnCumple.setAttribute('aria-pressed', String(soloCumple));
    filtrar();
  });

  contenedor.querySelector('#plantel-excel').addEventListener('click', () => exportarExcel(visibles));

  pillsTipo.forEach(btn => {
    btn.addEventListener('click', () => {
      filtroTipo = btn.dataset.tipo;
      pillsTipo.forEach(b => b.classList.remove('plantel__pill--activo'));
      btn.classList.add('plantel__pill--activo');
      filtrar();
    });
  });
}

function tarjetaEmpleado({ legajo, apellido_y_nombre, empresa, desc_puesto, cuil, dni, fecha_nacimiento, fecha_ingreso }) {
  const esCimomet = empresa === 'CIMOMET';
  const inis      = iniciales(apellido_y_nombre);
  const antig     = aniosHasta(fecha_ingreso);
  const edad      = aniosHasta(fecha_nacimiento);
  const dato = (etiqueta, valor) => `<span class="plantel__dato"><span class="plantel__dato-lbl">${etiqueta}</span> ${valor}</span>`;
  return `
    <div class="plantel__empleado-card">
      <div class="plantel__empleado-avatar plantel__empleado-avatar--${esCimomet ? 'cimomet' : 'comoing'}"
           aria-hidden="true">${inis}</div>
      <div class="plantel__empleado-info">
        <p class="plantel__empleado-nombre">${e(apellido_y_nombre || '—')}</p>
        <p class="plantel__empleado-puesto">${e(desc_puesto || '—')}</p>
        <p class="plantel__empleado-datos">
          ${dato('DNI', dni ? fmtDni(dni) : '—')}
          ${dato('CUIL', e(cuil || '—'))}
          ${dato('Ingreso', fecha_ingreso ? `${fmtFecha(fecha_ingreso)}${antig != null ? ` · ${antig < 1 ? 'menos de 1 año' : `${antig} año${antig === 1 ? '' : 's'}`}` : ''}` : '—')}
          ${dato('Cumpleaños', fecha_nacimiento ? `${fmtDiaMes(fecha_nacimiento)}${edad != null ? ` · ${edad} años` : ''}` : '—')}
        </p>
      </div>
      <div class="plantel__empleado-meta">
        <span class="plantel__badge plantel__badge--${esCimomet ? 'cimomet' : 'comoing'}">
          ${esCimomet ? 'Cimomet' : 'Co.mo.ing'}
        </span>
        <span class="plantel__legajo">#${e(legajo)}</span>
      </div>
    </div>
  `;
}

// El CUIL es XX-DNI-X: el DNI son los 8 dígitos del medio (sin ceros a la izquierda).
function dniDeCuil(cuil) {
  const d = String(cuil || '').replace(/\D/g, '');
  return d.length === 11 ? String(Number(d.slice(2, 10))) : null;
}

const fmtDni = dni => Number(dni).toLocaleString('es-AR');
const fmtFecha = iso => { const [a, m, d] = iso.slice(0, 10).split('-'); return `${d}/${m}/${a}`; };
const MESES = ['ene', 'feb', 'mar', 'abr', 'may', 'jun', 'jul', 'ago', 'sep', 'oct', 'nov', 'dic'];
const fmtDiaMes = iso => `${Number(iso.slice(8, 10))} ${MESES[Number(iso.slice(5, 7)) - 1]}`;

// Años cumplidos a hoy desde una fecha 'YYYY-MM-DD' (edad o antigüedad).
function aniosHasta(iso, hoy = new Date()) {
  if (!iso) return null;
  const [a, m, d] = iso.slice(0, 10).split('-').map(Number);
  let n = hoy.getFullYear() - a;
  if (hoy.getMonth() + 1 < m || (hoy.getMonth() + 1 === m && hoy.getDate() < d)) n--;
  return n;
}

const cumpleEsteMes = x => !!x.fecha_nacimiento && Number(x.fecha_nacimiento.slice(5, 7)) === new Date().getMonth() + 1;

// Exporta lo que se está viendo (con los filtros aplicados). SheetJS se carga en index.html.
function exportarExcel(lista) {
  if (typeof XLSX === 'undefined') { alert('No se pudo cargar la librería de Excel. Recargá la página.'); return; }
  const filas = [['Legajo', 'Empresa', 'Apellido y nombre', 'Puesto', 'Tipo', 'DNI', 'CUIL', 'Fecha de ingreso', 'Antigüedad (años)', 'Fecha de nacimiento', 'Edad'],
    ...lista.map(x => [Number(x.legajo), x.empresa === 'CIMOMET' ? 'Cimomet' : 'Co.mo.ing', x.apellido_y_nombre, x.desc_puesto, TIPO_LABEL[x.tipo] || x.tipo,
      x.dni ? Number(x.dni) : '', x.cuil || '', x.fecha_ingreso ? fmtFecha(x.fecha_ingreso) : '', aniosHasta(x.fecha_ingreso) ?? '',
      x.fecha_nacimiento ? fmtFecha(x.fecha_nacimiento) : '', aniosHasta(x.fecha_nacimiento) ?? ''])];
  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet(filas), 'Plantel');
  XLSX.writeFile(wb, `Plantel_${new Date().toISOString().slice(0, 10)}.xlsx`);
}

function normalizarPuesto(raw) {
  const p = (raw || 'Sin puesto').trim();
  if (p.toLowerCase() === 'rrhh') return 'RRHH';
  return p;
}

// "Apellido, Nombre" → primeras letras de apellido y nombre
function iniciales(nombreCompleto) {
  if (!nombreCompleto) return '?';
  const partes = nombreCompleto.split(',');
  const ape = partes[0]?.trim()[0] || '';
  const nom = partes[1]?.trim()[0] || '';
  return (ape + nom).toUpperCase() || '?';
}
