import { SUPABASE_URL, SUPABASE_ANON_KEY } from '../data/fuentes.js';
import { sbRpc, sbTraerTodo, sbContar, invalidarCache } from '../data/supabase-rest.js';
import { htmlError } from './util.js';
import { parsearExcelOT, guardarEnSupabase as guardarHorasOT, UMBRAL_HORAS_ANOMALAS } from './horas-ot.js';

const HDR_JSON = {
  apikey: SUPABASE_ANON_KEY,
  Authorization: `Bearer ${SUPABASE_ANON_KEY}`,
  'Content-Type': 'application/json',
  Prefer: 'return=minimal',
};
const HDR_SB = { apikey: SUPABASE_ANON_KEY, Authorization: `Bearer ${SUPABASE_ANON_KEY}` };

const MESES = ['Enero','Febrero','Marzo','Abril','Mayo','Junio','Julio','Agosto','Septiembre','Octubre','Noviembre','Diciembre'];
const EMPRESAS  = ['CIMOMET', 'COMOING'];
const EMP_LABEL = { CIMOMET: 'Cimomet', COMOING: 'Co.mo.ing' };

function eP(s) { return (s || '').replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;'); }

function formatearPeriodo(p) {
  const [y, m] = p.split('-');
  return `${MESES[+m - 1]} ${y}`;
}

// Convierte serial de fecha Excel a YYYY-MM-DD
function serialAFecha(serial) {
  const d = new Date(Date.UTC(1899, 11, 30) + serial * 86400000);
  return d.toISOString().slice(0, 10);
}

// Normaliza un encabezado de columna para poder reconocerlo pase lo que pase con el formato
// exacto del export de Tango: a veces usa "Número de legajo" (con espacios y tildes) y a
// veces "Numero_de_legajo" (con guion bajo y sin tildes) según el tipo de reporte. Sacando
// tildes, guiones bajos y espacios repetidos, ambas variantes matchean igual.
const DIACRITICOS_NFD = new RegExp('[̀-ͯ]', 'g');
function normalizarHeader(s) {
  return String(s).trim().toLowerCase()
    .normalize('NFD').replace(DIACRITICOS_NFD, '') // saca tildes
    .replace(/[_.]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

// Parsea la hoja "Horas no trabajadas" del reporte Extenso (Tarde/Temprano por día y legajo).
// Si el archivo subido es el formato viejo (sin esa hoja), devuelve [] sin romper nada más.
// `aMinutos`: factor para llevar el valor de la hoja a minutos (1 en el export viejo, que ya
// venía en minutos; 60 en el de nov-2026, que viene en horas decimales).
function parsearTardanzas(wb, aMinutos = 1) {
  const nombreHoja = wb.SheetNames.find(n => n.toLowerCase() === 'horas no trabajadas');
  if (!nombreHoja) return [];

  const ws = wb.Sheets[nombreHoja];
  const filas = XLSX.utils.sheet_to_json(ws, { header: 1, defval: '' });
  if (filas.length < 2) return [];

  const headers = filas[0].map(normalizarHeader);
  const col = name => headers.findIndex(h => h === normalizarHeader(name));
  const C = {
    legajo:   col('Número de legajo'),
    fecha:    col('Fecha de parte'),
    tipo:     col('Tipo de anormalidad'),
    minutos:  col('Horas no trabajadas'),
    codJust:  col('Código de concepto de justificación'),
    descJust: col('Descripción de concepto de justificación'),
    genera:   col('Genera horas'),
    compens:  col('Compensable'),
  };
  if ([C.legajo, C.fecha, C.tipo, C.minutos].some(i => i === -1)) return [];

  // Agrupar por legajo+fecha+tipo sumando minutos, por si Tango exporta más de un bloque el mismo día.
  // 'ausente' se usa para reclasificar vacaciones no trabajadas (ver parsearExcel) además
  // de quedar guardado para poder mostrarlo como motivo en el detalle por persona.
  const acumulado = new Map();
  for (let i = 1; i < filas.length; i++) {
    const f = filas[i];
    const tipo = String(f[C.tipo] || '').trim().toLowerCase();
    if (tipo !== 'tarde' && tipo !== 'temprano' && tipo !== 'ausente') continue;

    const legajo = +f[C.legajo];
    const fechaSerial = f[C.fecha];
    if (!legajo || typeof fechaSerial !== 'number') continue;
    const fecha = serialAFecha(fechaSerial);

    const key = `${legajo}|${fecha}|${tipo}`;
    if (!acumulado.has(key)) {
      acumulado.set(key, {
        legajo, fecha, tipo, minutos: 0,
        codigo_justificacion:      C.codJust  >= 0 ? (String(f[C.codJust]  || '').trim() || null) : null,
        descripcion_justificacion: C.descJust >= 0 ? (String(f[C.descJust] || '').trim() || null) : null,
        genera_horas: C.genera  >= 0 ? String(f[C.genera]).trim()  === 'S' : null,
        compensable:  C.compens >= 0 ? String(f[C.compens]).trim() === 'S' : null,
      });
    }
    acumulado.get(key).minutos += (+String(f[C.minutos]).replace(',', '.') || 0) * aMinutos;
  }
  const lista = [...acumulado.values()];
  lista.forEach(e => { e.minutos = Math.round(e.minutos); });
  return lista;
}

// Días con el concepto VACACION en el parte (hoja "Datos del parte" del export de nov-2026; si
// no está, "Horas esperadas", que trae el mismo concepto). Desde ese export Tango ya no manda las
// vacaciones trabajadas como tipo de hora 'HS VAC': el día viene como horas normales y lo único
// que dice que era de vacaciones es este concepto. Devuelve un Set de "legajo|AAAA-MM-DD".
function parsearDiasConceptoVacacion(wb) {
  const dias = new Set();
  const nombreHoja = ['datos del parte', 'horas esperadas']
    .map(buscada => wb.SheetNames.find(n => normalizarHeader(n) === buscada))
    .find(Boolean);
  if (!nombreHoja) return dias;
  const filas = XLSX.utils.sheet_to_json(wb.Sheets[nombreHoja], { header: 1, defval: '' });
  if (filas.length < 2) return dias;
  const headers = filas[0].map(normalizarHeader);
  const col = name => headers.findIndex(h => h === normalizarHeader(name));
  const iLeg = col('Número de legajo'), iCod = col('Código de concepto de justificación');
  const iFecha = [col('Fecha de parte'), col('Fecha del parte')].find(i => i >= 0) ?? -1;
  if ([iLeg, iCod, iFecha].some(i => i === -1)) return dias;
  for (let i = 1; i < filas.length; i++) {
    const f = filas[i];
    if (String(f[iCod] || '').trim() !== 'VACACION') continue;
    const legajo = +f[iLeg];
    if (!legajo || typeof f[iFecha] !== 'number') continue;
    dias.add(`${legajo}|${serialAFecha(f[iFecha])}`);
  }
  return dias;
}

// Reconoce si el workbook subido es un export de Tango o de Capataz, para poder tener una
// sola zona de carga que acepte los dos. Tango siempre trae varias hojas con nombres propios
// del reporte "Extenso"/"Detalle de horas"; Capataz es un único reporte plano (PCP) con
// columnas propias (legajo, HS, fecha_ini, t_comp...) — son formatos lo bastante distintos
// como para que esto sea confiable sin pedirle nada al usuario.
function detectarTipoArchivo(wb) {
  const nombresHoja = wb.SheetNames.map(n => n.toLowerCase());
  // Mismo criterio que usa parsearExcel para encontrar su hoja: algo con "detalle" que no
  // sea el "Detalle por legajo" — cubre tanto el reporte Extenso como el simple de Tango.
  const esTango = nombresHoja.some(n =>
    n.includes('datos del parte') || n.includes('horas esperadas') || (n.includes('detalle') && !n.includes('legajo'))
  );
  if (esTango) return 'tango';

  const ws = wb.Sheets[wb.SheetNames[0]];
  const filas = XLSX.utils.sheet_to_json(ws, { header: 1, defval: '' });
  const headers = (filas[0] || []).map(h => String(h).trim().toLowerCase());
  const esCapataz = ['legajo', 'hs', 'fecha_ini', 't_comp'].every(c => headers.includes(c));
  if (esCapataz) return 'capataz';

  return null;
}

// Lee la empresa DIRECTAMENTE del archivo (hoja "Datos de la Empresa" → "Nombre legal"),
// en vez de adivinarla cruzando el legajo contra la tabla de empleados. Es la fuente correcta:
// Cimomet y Co.mo.ing pueden tener el MISMO número de legajo para dos personas distintas (cada
// una es una empresa con su propia numeración en Tango), así que "a qué empresa pertenece este
// legajo" no se puede resolver de forma confiable mirando solo el número — hay que preguntarle
// al archivo mismo, que es un export de una sola empresa por vez.
function empresaDelArchivo(wb) {
  // Tango cambió el nombre de la hoja de "Datos de la Empresa" a "Datos de la empresa" en la
  // actualización de nov-2026: se busca sin importar mayúsculas.
  const nombreHoja = wb.SheetNames.find(n => normalizarHeader(n) === 'datos de la empresa');
  const ws = nombreHoja && wb.Sheets[nombreHoja];
  if (!ws) return null;
  const filas = XLSX.utils.sheet_to_json(ws, { header: 1, defval: '' });
  // El export nuevo de Tango duplica la fila de encabezado (una versión snake_case sin
  // tildes y otra con espacios/tildes) antes de la fila de datos — normalizarHeader hace que
  // las dos matcheen "nombre legal", así que hay que quedarse con la ÚLTIMA fila de encabezado
  // que matchea, no la primera, para no leer otro encabezado en vez del dato real.
  let idxHeaderRow = -1;
  for (let i = 0; i < filas.length; i++) {
    if (filas[i].some(c => normalizarHeader(c) === 'nombre legal')) idxHeaderRow = i;
    else if (idxHeaderRow !== -1) break; // ya pasamos el bloque de encabezados
  }
  if (idxHeaderRow === -1) return null;
  const idxCol = filas[idxHeaderRow].findIndex(c => normalizarHeader(c) === 'nombre legal');
  const nombreLegal = String(filas[idxHeaderRow + 1]?.[idxCol] || '').toUpperCase();
  if (nombreLegal.includes('CIMOMET')) return 'CIMOMET';
  if (nombreLegal.replace(/[.\s]/g, '').includes('COMOING')) return 'COMOING';
  return null;
}

// Parsea el Excel de Tango y devuelve { mensual, detalle, tardanzas, periodo, empresa }.
// Recibe el workbook ya leído (ver detectarTipoArchivo) para no leer el archivo dos veces.
function parsearExcel(wb) {
  const empresaArchivo = empresaDelArchivo(wb);
  // Buscar hoja "Detalle de horas" (no la de "por legajo")
  const nombreHoja = wb.SheetNames.find(n => {
    const nl = n.toLowerCase();
    return nl.includes('detalle') && !nl.includes('legajo');
  }) ?? wb.SheetNames[0];

  const ws = wb.Sheets[nombreHoja];
  const filas = XLSX.utils.sheet_to_json(ws, { header: 1, defval: '' });
  if (filas.length < 2) throw new Error('El archivo no tiene datos suficientes');

  const headers = filas[0].map(normalizarHeader);
  const col = name => headers.findIndex(h => h === normalizarHeader(name));
  // Algunos exports nuevos de Tango duplican cada columna de horas: una "Horas X diurna"
  // (sin "Hs.") con el valor real EN MINUTOS, y una "Hs. X diurna" que queda vacía y que en
  // los exports viejos sí trae el valor pero ya convertido a horas decimales. colConFactor
  // junta, para cada nombre posible, su índice de columna y el factor para llevarlo a horas
  // (1/60 si es la variante en minutos, 1 si ya viene en horas). A la hora de leer cada fila,
  // valorCol usa la primera variante que tenga valor no vacío — así funciona con cualquiera
  // de los dos formatos sin tener que adivinar cuál es "el bueno" de antemano.
  // Desde la actualización de Tango de nov-2026 las columnas "Horas X" traen HORAS decimales
  // (9, 0.5167) y no minutos (540, 31) como antes, con el mismo nombre de columna. Como el
  // encabezado no alcanza para distinguirlas, se mira el valor: una jornada esperada (HSNOR)
  // nunca supera 24 h, así que si el máximo es ≤ 24 la columna está en horas.
  const MIN = 'variante-minutos';
  const factorMin = (() => {
    const iEsp = col('Horas esperadas diurna'), iTipo = col('Código de tipo hora');
    if (iEsp === -1) return 1 / 60;
    let max = 0;
    for (let i = 1; i < filas.length; i++) {
      if (iTipo !== -1 && String(filas[i][iTipo]).trim() !== 'HSNOR') continue;
      max = Math.max(max, +filas[i][iEsp] || 0);
    }
    return max > 0 && max <= 24 ? 1 : 1 / 60;
  })();
  const colConFactor = (...pares) => pares
    .map(([nombre, factor]) => ({ idx: col(nombre), factor: factor === MIN ? factorMin : factor }))
    .filter(c => c.idx !== -1);
  const colTodas = (...nombresEnHoras) => colConFactor(...nombresEnHoras.map(n => [n, 1]));
  // Para columnas sin variantes (nunca duplicadas) — nombre exacto, error si falta.
  const colAny = (...nombres) => {
    for (const n of nombres) {
      const idx = col(n);
      if (idx !== -1) return idx;
    }
    return -1;
  };
  const valorCol = (f, cols) => {
    for (const { idx, factor } of cols) {
      const v = f[idx];
      if (v !== '' && v !== null && v !== undefined) return (+v || 0) * factor;
    }
    return 0;
  };

  const C = {
    legajo:      col('Número de legajo'),
    apellido:    col('Apellido'),
    nombre:      col('Nombre'),
    condicion:   col('Condición'),
    dep:         col('Descripción de departamento'),
    fecha:       col('Fecha del parte'),
    tipoHora:    col('Código de tipo hora'),
    espDiur:     colConFactor(['Horas esperadas diurna', MIN], ['Hs. esperadas diurna', 1]),
    espNoct:     colConFactor(['Horas esperadas nocturna', MIN], ['Hs. esperadas nocturna', 1]),
    trabDiur:    colConFactor(['Horas trabajadas diurna', MIN], ['Hs. trabajadas diurna', 1]),
    trabNoct:    colConFactor(['Horas trabajadas nocturna', MIN], ['Hs. trabajadas nocturna', 1]),
    // "Horas no trabajadas (no) justificadas diurnas/nocturnas" (en plural) es el nombre del export nov-2026.
    justDiur:    colConFactor(['Horas no trab justif diurna', MIN], ['Horas no trabajadas justificadas diurnas', MIN], ['Hs. no trabajadas justificadas diurna', 1], ['Hs. no trab justif diurna', 1]),
    justNoct:    colConFactor(['Horas no trab justif nocturna', MIN], ['Horas no trabajadas justificadas nocturnas', MIN], ['Hs. no trabajadas justificadas nocturna', 1], ['Hs. no trab justif nocturna', 1]),
    noJustDiur:  colConFactor(['Horas no trab no justif diurna', MIN], ['Horas no trabajadas no justificadas diurnas', MIN], ['Hs. no trabajadas no justificadas diurna', 1], ['Hs. no trab no justif diurna', 1]),
    noJustNoct:  colConFactor(['Horas no trab no justif noctur', MIN], ['Horas no trabajadas no justificadas nocturnas', MIN], ['Hs. no trabajadas no justificadas nocturna', 1], ['Hs. no trab no justif noctur', 1]),
    realDiur:    colConFactor(['Horas reales diurna', MIN], ['Hs. reales diurna', 1]),
    realNoct:    colConFactor(['Horas reales nocturna', MIN], ['Hs. reales nocturna', 1]),
    descTipo:    col('Descripción de tipo hora'), // opcional — para mostrar motivo de justificación
  };

  // descTipo es opcional; las columnas de horas son válidas si tienen AL MENOS una variante; el resto son requeridas
  const COLUMNAS_HORAS = new Set(['espDiur', 'espNoct', 'trabDiur', 'trabNoct', 'justDiur', 'justNoct', 'noJustDiur', 'noJustNoct', 'realDiur', 'realNoct']);
  const faltantes = Object.entries(C)
    .filter(([k, v]) => k !== 'descTipo' && (COLUMNAS_HORAS.has(k) ? v.length === 0 : v === -1))
    .map(([k]) => k);
  if (faltantes.length) throw new Error(`Columnas no encontradas: ${faltantes.join(', ')}`);

  // Eventos de "Horas no trabajadas" (tardanzas, salidas anticipadas, ausencias) — se
  // parsean ANTES del loop principal porque vacaciones y viaje laboral necesitan
  // reclasificar filas de "Detalle de horas" del mismo archivo (ver más abajo).
  // Misma unidad que el detalle: si el detalle viene en horas, "Horas no trabajadas" también
  // (ej. '0.30' = 18 min, '9.00' = jornada completa) y se pasa a minutos, que es lo que se guarda.
  const eventos = parsearTardanzas(wb, factorMin === 1 ? 60 : 1);
  // VACACION: no es ausentismo — es un día sin jornada programada (como un franco), así
  // que se le reduce la hora esperada a 0 en vez de contarla como ausencia (ni justificada
  // ni no justificada). Tango además suele dejar estos días con 0h esperadas y todo el
  // déficit como "no justificado" en "Detalle de horas".
  const vacacionPorDia = new Set(
    eventos.filter(e => e.tipo === 'ausente' && e.codigo_justificacion === 'VACACION')
           .map(e => `${e.legajo}|${e.fecha}`)
  );
  // VIAJE (viaje laboral): la persona sigue trabajando, solo que fuera de la planta — se
  // acredita como presente/trabajado, no como ausencia (ni justificada ni no justificada).
  const viajePorDia = new Set(
    eventos.filter(e => e.tipo === 'ausente' && e.codigo_justificacion === 'VIAJE')
           .map(e => `${e.legajo}|${e.fecha}`)
  );
  // Vacaciones trabajadas (export de nov-2026 en adelante): el parte dice VACACION pero la
  // persona trabajó la jornada — sin ninguna ausencia, llegada tarde ni salida anticipada por
  // vacaciones ese día (si la hay, fue medio día de vacaciones, no vacaciones trabajadas). Sus
  // horas normales se pasan a 'HS VAC', como venían antes, para que todo lo que ya entiende
  // ese tipo de hora (ficha, presentismo, acumulado mensual) las siga mostrando igual.
  const conVacacionParcial = new Set(
    eventos.filter(e => e.codigo_justificacion === 'VACACION').map(e => `${e.legajo}|${e.fecha}`)
  );
  const vacTrabajadaPorDia = new Set(
    [...parsearDiasConceptoVacacion(wb)].filter(k => !conVacacionParcial.has(k))
  );

  const byLegajo = new Map();
  const detalleRows = [];
  const fechasSeriales = [];

  for (let i = 1; i < filas.length; i++) {
    const f = filas[i];
    const legajoRaw = f[C.legajo];
    if (!legajoRaw && legajoRaw !== 0) continue;
    const legajo = +legajoRaw;
    if (!legajo) continue;

    let tipoHora = String(f[C.tipoHora]).trim();
    const fechaSerial = f[C.fecha];
    if (typeof fechaSerial !== 'number' || !fechaSerial) continue;
    fechasSeriales.push(fechaSerial);
    const fecha = serialAFecha(fechaSerial);

    let   trabDiur   = +valorCol(f, C.trabDiur)   || 0;
    let   trabNoct   = +valorCol(f, C.trabNoct)   || 0;
    let   justDiur   = +valorCol(f, C.justDiur)   || 0;
    let   justNoct   = +valorCol(f, C.justNoct)   || 0;
    let   noJustDiur = +valorCol(f, C.noJustDiur) || 0;
    let   noJustNoct = +valorCol(f, C.noJustNoct) || 0;
    let   espDiur    = +valorCol(f, C.espDiur)    || 0;
    let   espNoct    = +valorCol(f, C.espNoct)    || 0;
    let   realDiur   = +valorCol(f, C.realDiur)   || 0;
    let   realNoct   = +valorCol(f, C.realNoct)   || 0;
    let   descTipo   = C.descTipo >= 0 ? String(f[C.descTipo] || '').trim() : '';

    if (tipoHora === 'HSNOR' && vacTrabajadaPorDia.has(`${legajo}|${fecha}`) && realDiur + realNoct + trabDiur + trabNoct > 0) {
      tipoHora = 'HS VAC';
      descTipo = 'VACACIONES TRABAJADAS';
    }

    if (tipoHora === 'HSNOR' && vacacionPorDia.has(`${legajo}|${fecha}`)) {
      // Vacaciones: se anula la jornada de ese día — ni esperada ni ausencia, como un franco.
      espDiur = 0; espNoct = 0;
      justDiur = 0; justNoct = 0;
      noJustDiur = 0; noJustNoct = 0;
    } else if (tipoHora === 'HSNOR' && viajePorDia.has(`${legajo}|${fecha}`)) {
      // Viaje laboral: se acredita como si hubiera trabajado la jornada esperada completa.
      trabDiur = espDiur; trabNoct = espNoct;
      realDiur = espDiur; realNoct = espNoct;
      justDiur = 0; justNoct = 0;
      noJustDiur = 0; noJustNoct = 0;
    }

    // Guardar detalle de TODOS los tipos de hora (incluyendo SIN_HORA que tiene hs_reales)
    detalleRows.push({
      legajo, fecha, tipo_hora: tipoHora, empresa: empresaArchivo,
      descripcion_tipo_hora: descTipo || null,
      // HS VAC = "vacaciones trabajadas" (concepto nuevo de Tango): también tiene horas
      // esperadas reales, a diferencia del resto de los tipos de hora fuera de HSNOR.
      hs_esperadas:        (tipoHora === 'HSNOR' || tipoHora === 'HS VAC') ? +(espDiur + espNoct).toFixed(4) : 0,
      hs_reales:           +(realDiur + realNoct).toFixed(4),
      hs_trabajadas:       +(trabDiur + trabNoct).toFixed(4),
      hs_justificadas:     +(justDiur + justNoct).toFixed(4),
      hs_no_justificadas:  +(noJustDiur + noJustNoct).toFixed(4),
    });

    // Acumulado
    if (!byLegajo.has(legajo)) {
      byLegajo.set(legajo, {
        legajo,
        apellido:    String(f[C.apellido]).trim(),
        nombre:      String(f[C.nombre]).trim(),
        condicion:   String(f[C.condicion]).trim(),
        departamento: String(f[C.dep]).trim(),
        empresa: empresaArchivo,
        hs_esperadas: 0, hs_normales: 0,
        hs_extra50: 0, hs_extra100: 0,
        hs_justificadas: 0, hs_no_justificadas: 0,
        hs_vac_esperadas: 0, hs_vac_trabajadas: 0,
        // Mapa de presencia diaria: diaKey → { reales, justificadas, esLaborable }
        diasTracked: new Map(),
      });
    }

    const agg = byLegajo.get(legajo);

    // Reales del día: acumular desde TODOS los tipos (HSNOR + SIN_HORA + extras)
    const diaKey = fecha;
    if (!agg.diasTracked.has(diaKey)) agg.diasTracked.set(diaKey, { reales: 0, justificadas: 0, esperadas: 0, esLaborable: false });
    const dia = agg.diasTracked.get(diaKey);
    dia.reales += realDiur + realNoct;

    if (tipoHora === 'HSNOR') {
      dia.esLaborable = true;
      dia.esperadas   += espDiur + espNoct;
      dia.justificadas += justDiur + justNoct;
      agg.hs_esperadas += espDiur + espNoct;
      agg.hs_normales  += trabDiur + trabNoct;
      // Solo acumular ausencias en días donde había horas programadas
      if (espDiur + espNoct > 0) {
        agg.hs_justificadas    += justDiur + justNoct;
        agg.hs_no_justificadas += noJustDiur + noJustNoct;
      }
    } else if (tipoHora === 'HSEXT' || tipoHora === 'HSEXT50' || tipoHora === 'HS 50 VAC') {
      // Tango exporta la hora extra al 50% como 'HSEXT' (así viene en los archivos reales
      // de Enero a Julio 2026 — nunca usa el sufijo "50"). Se acepta también 'HSEXT50' por
      // si algún export previo o futuro usara ese código explícito. 'HS 50 VAC' es el
      // concepto nuevo que RRHH agregó para la hora extra al 50% de días de vacaciones
      // trabajadas — para el sistema es la misma hora extra al 50% de siempre, solo que
      // Tango la separa en otro código porque liquida distinto. Ver también HS 100 VAC abajo.
      agg.hs_extra50  += trabDiur + trabNoct;
    } else if (tipoHora === 'HSEXT100' || tipoHora === 'HS 100 VAC') {
      agg.hs_extra100 += trabDiur + trabNoct;
    } else if (tipoHora === 'HS VAC') {
      // Vacaciones trabajadas: cuenta como día laborable/presente, y se trackea aparte
      // de lo normal para poder mostrar el desglose "normales + vac trabajadas".
      dia.esLaborable = true;
      dia.esperadas   += espDiur + espNoct;
      agg.hs_vac_esperadas  += espDiur + espNoct;
      // Tango no completa "Hs. trabajadas" para este concepto — el dato real está en "reales".
      agg.hs_vac_trabajadas += realDiur + realNoct;
    }
  }

  if (!fechasSeriales.length) throw new Error('No se encontraron fechas válidas en el archivo');

  // Sin saber a qué empresa pertenece el archivo no se puede guardar nada con seguridad: Cimomet
  // y Co.mo.ing pueden compartir el mismo número de legajo para personas distintas, así que
  // guardar "a ciegas" arriesga pisar los datos de otra persona.
  if (!empresaArchivo) {
    throw new Error(
      'No pude determinar la empresa de este archivo (hoja "Datos de la Empresa" no encontrada o ' +
      'con un nombre legal irreconocible). No se guarda nada hasta confirmar la empresa.'
    );
  }

  // Período = primer día del mes de la fecha mínima
  const minSerial = Math.min(...fechasSeriales);
  const maxSerial = Math.max(...fechasSeriales);
  const minFecha  = new Date(Date.UTC(1899, 11, 30) + minSerial * 86400000);
  const maxFecha  = new Date(Date.UTC(1899, 11, 30) + maxSerial * 86400000);
  const periodo   = `${minFecha.getUTCFullYear()}-${String(minFecha.getUTCMonth() + 1).padStart(2, '0')}-01`;
  const periodoMax = `${maxFecha.getUTCFullYear()}-${String(maxFecha.getUTCMonth() + 1).padStart(2, '0')}-01`;

  // Cada carga es UN período — si el archivo trae fechas de más de un mes calendario, TODAS
  // esas filas se etiquetarían igual con el período de la fecha más vieja (mezclando meses
  // distintos bajo un solo período, y de paso pisando por upsert los datos reales que ya
  // hubiera cargados para esos otros meses). Mejor cortar acá con un aviso claro que dejar
  // pasar un archivo que no es el reporte mensual esperado.
  if (periodo !== periodoMax) {
    throw new Error(
      `Este archivo tiene fechas de varios meses (de ${formatearPeriodo(periodo)} a ${formatearPeriodo(periodoMax)}). ` +
      `El informe de Tango se debe generar para un solo mes, desde el primer día hasta el último día de ese mes — ` +
      `no un acumulado de varios meses juntos. Volvé a generarlo en Tango con ese rango y subilo de nuevo.`
    );
  }

  const mensual = [];
  for (const [, agg] of byLegajo) {
    // Presentismo por días: vino = hs_reales > 0 (incluye llegada tarde o salida temprana)
    let dias_laborables = 0, dias_presentes = 0, dias_ausentes_nojust = 0, hs_ausencias = 0;
    for (const [, dia] of agg.diasTracked) {
      if (!dia.esLaborable) continue; // solo días con fila HSNOR son laborables
      dias_laborables++;
      if (dia.reales > 0) {
        dias_presentes++;
        // reales > 0 → PRESENTE, aunque no haya cumplido horas: llegada tarde/salida temprana no es ausentismo
      } else if (dia.esperadas > 0) {
        // reales = 0 con jornada programada → falta completa. Cuenta para "días presente" esté
        // o no justificada: enfermedad, accidente, etc. igual es un día que no vino a trabajar,
        // aunque no se lo vaya a sancionar por eso (eso es lo que indica la justificación).
        hs_ausencias += dia.esperadas;
        dias_ausentes_nojust++;
      }
      // esperadas = 0 → día sin carga programada, no cuenta como ausente
    }

    const hs_esp = +agg.hs_esperadas.toFixed(2);

    // Presentismo: días presentes sobre días que debía venir (excluye licencias)
    const presentismo_pct = (dias_presentes + dias_ausentes_nojust) > 0
      ? +((dias_presentes / (dias_presentes + dias_ausentes_nojust)) * 100).toFixed(1)
      : null;

    // Cumplimiento de horas: hs trabajadas sobre hs esperadas (refleja tardanzas/salidas antes)
    const cumplimiento_hs_pct = hs_esp > 0
      ? +(agg.hs_normales / hs_esp * 100).toFixed(1)
      : null;
    const { diasTracked, ...resto } = agg; // diasTracked es temporal, no va a BD
    mensual.push({
      ...resto,
      hs_esperadas:       hs_esp,
      hs_normales:        +agg.hs_normales.toFixed(2),
      hs_extra50:         +agg.hs_extra50.toFixed(2),
      hs_extra100:        +agg.hs_extra100.toFixed(2),
      hs_justificadas:    +agg.hs_justificadas.toFixed(2),
      hs_no_justificadas: +agg.hs_no_justificadas.toFixed(2),
      hs_ausencias:       +hs_ausencias.toFixed(2),
      hs_vac_esperadas:   +agg.hs_vac_esperadas.toFixed(2),
      hs_vac_trabajadas:  +agg.hs_vac_trabajadas.toFixed(2),
      dias_laborables,
      dias_presentes,
      dias_ausentes_nojust,
      presentismo_pct,
      cumplimiento_hs_pct,
      periodo,
    });
  }

  const tardanzas = eventos.map(t => ({ ...t, periodo, empresa: empresaArchivo }));

  return { mensual, detalle: detalleRows, tardanzas, periodo, empresa: empresaArchivo };
}

// Deja una sola fila por clave (la última, igual que cuando se subía en lotes y el
// lote posterior pisaba al anterior). En una sola transacción, dos filas con la misma
// clave en un upsert harían fallar toda la carga.
function sinDuplicados(filas, clave) {
  const m = new Map();
  filas.forEach(f => m.set(clave(f), f));
  return [...m.values()];
}

async function guardarEnSupabase(mensual, detalle, tardanzas, periodo, empresa) {
  const legajosArchivo = [...new Set(detalle.map(d => d.legajo))];
  const mensualU   = sinDuplicados(mensual, f => `${f.periodo}|${f.legajo}|${f.empresa}`);
  const detalleP   = detalle.map(d => ({ ...d, periodo }));
  const tardanzasU = sinDuplicados(tardanzas, t => `${t.legajo}|${t.fecha}|${t.tipo}|${t.empresa}`);

  // Camino principal: todo en una transacción en la base (sql/cargas_atomicas.sql).
  // Si falla, no se guarda nada y los datos anteriores quedan intactos.
  try {
    await sbRpc('rrhh_cargar_tango', {
      p_periodo: periodo, p_empresa: empresa, p_legajos: legajosArchivo,
      p_mensual: mensualU, p_detalle: detalleP, p_tardanzas: tardanzasU,
    });
    invalidarCache();
    return;
  } catch (e) {
    // Solo se cae al método anterior si la función todavía no está instalada en
    // Supabase (PGRST202 / 404). Cualquier otro error se informa tal cual.
    if (!/PGRST202|Supabase 404/.test(e.message)) throw e;
    console.warn('rrhh_cargar_tango no instalada; se usa la carga por lotes (no atómica).');
  }
  await guardarPorLotes(mensualU, detalleP, tardanzasU, periodo, empresa, legajosArchivo);
  invalidarCache();
}

// Método anterior (por lotes). Queda solo como respaldo hasta que se instale
// sql/cargas_atomicas.sql; ahora al menos verifica que los borrados funcionen.
async function guardarPorLotes(mensual, detalle, tardanzas, periodo, empresa, legajosArchivo) {
  // UPSERT del resumen mensual: nunca borra datos existentes antes de confirmar
  // Si falla, los datos anteriores quedan intactos.
  // La clave incluye empresa: Cimomet y Co.mo.ing pueden tener el mismo número de legajo
  // para personas distintas, así que "período + legajo" solo no alcanza para identificar la fila.
  const rMens = await fetch(`${SUPABASE_URL}/rest/v1/rrhh_horas_mensual?on_conflict=periodo,legajo,empresa`, {
    method: 'POST',
    headers: { ...HDR_JSON, Prefer: 'resolution=merge-duplicates' },
    body: JSON.stringify(mensual),
  });
  if (!rMens.ok) {
    const detalle_err = await rMens.text().catch(() => '');
    throw new Error(`Error al guardar resumen mensual (HTTP ${rMens.status})${detalle_err ? ': ' + detalle_err.slice(0, 200) : ''}`);
  }

  // Solo si el mensual fue ok, reemplazar el detalle de los legajos de este archivo — acotado
  // también por empresa, por la misma razón: no pisar el detalle de un legajo igual de la otra empresa.
  const rDel = await fetch(`${SUPABASE_URL}/rest/v1/rrhh_horas_detalle?periodo=eq.${periodo}&empresa=eq.${empresa}&legajo=in.(${legajosArchivo.join(',')})`, {
    method: 'DELETE', headers: HDR_SB,
  });
  if (!rDel.ok) throw new Error(`Error al reemplazar el detalle (HTTP ${rDel.status}); no se guardó el detalle nuevo.`);

  const BATCH = 500;
  for (let i = 0; i < detalle.length; i += BATCH) {
    const lote = detalle.slice(i, i + BATCH);
    const r = await fetch(`${SUPABASE_URL}/rest/v1/rrhh_horas_detalle`, {
      method: 'POST',
      headers: HDR_JSON,
      body: JSON.stringify(lote),
    });
    if (!r.ok) throw new Error(`Error al guardar detalle (HTTP ${r.status})`);
  }

  // Tardanzas/salidas anticipadas — mismo patrón: reemplazar por legajo+período+empresa
  if (tardanzas.length) {
    const rDelT = await fetch(`${SUPABASE_URL}/rest/v1/rrhh_tardanzas_salidas?periodo=eq.${periodo}&empresa=eq.${empresa}&legajo=in.(${legajosArchivo.join(',')})`, {
      method: 'DELETE', headers: HDR_SB,
    });
    if (!rDelT.ok) throw new Error(`Error al reemplazar tardanzas/salidas (HTTP ${rDelT.status}).`);
    for (let i = 0; i < tardanzas.length; i += BATCH) {
      const lote = tardanzas.slice(i, i + BATCH);
      const r = await fetch(`${SUPABASE_URL}/rest/v1/rrhh_tardanzas_salidas?on_conflict=legajo,fecha,tipo,empresa`, {
        method: 'POST',
        headers: { ...HDR_JSON, Prefer: 'resolution=merge-duplicates' },
        body: JSON.stringify(lote),
      });
      if (!r.ok) throw new Error(`Error al guardar tardanzas/salidas (HTTP ${r.status})`);
    }
  }
}

export async function renderizarPresentismoCarga(contenedor, alCargar) {
  let datosParseados = null;
  let tipoActivo = null; // 'tango' | 'capataz'

  contenedor.innerHTML = `
    <div class="pres__carga-wrap">
      <div class="pres__carga-cabecera">
        <h2 class="pres__titulo">Cargar horas</h2>
        <p class="pres__subtitulo">Seleccioná el archivo exportado desde <strong>Tango</strong> (reporte "Extenso" o "Detalle de horas") o desde <strong>Capataz</strong> (Gestión Personalizada PCP), en formato <strong>.xlsx</strong> — el sistema reconoce solo cuál es.</p>
      </div>

      <div id="pres-estado-carga"></div>

      <div class="pres__carga-zona" id="pres-zona">
        <input type="file" id="pres-file" accept=".xlsx,.xls" class="pres__file-input">
        <label for="pres-file" class="pres__file-label">
          <svg width="32" height="32" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
            <path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"/>
            <polyline points="17 8 12 3 7 8"/><line x1="12" y1="3" x2="12" y2="15"/>
          </svg>
          <span>Hacé clic para seleccionar el archivo</span>
          <span class="pres__file-hint">.xlsx de Tango o de Capataz</span>
        </label>
      </div>

      <div id="pres-estado" class="pres__estado" style="display:none"></div>
      <div id="pres-preview" style="display:none"></div>
    </div>
  `;

  const fileInput  = contenedor.querySelector('#pres-file');
  const estadoDiv  = contenedor.querySelector('#pres-estado');
  const previewDiv = contenedor.querySelector('#pres-preview');
  const zonaDiv    = contenedor.querySelector('#pres-zona');
  const estadoCargaDiv = contenedor.querySelector('#pres-estado-carga');

  // Estado de carga por empresa y período — para saber de un vistazo qué meses ya están
  // cargados antes de subir uno nuevo. Se vuelve a pedir después de cada carga exitosa
  // (ver confirmarCargaTango) para que el check se actualice sin recargar la pantalla.
  async function renderEstadoCarga() {
    let rawHoras = [];
    try {
      // Paginado: la tabla ya pasa las 1000 filas y sin esto los meses nuevos no
      // aparecían como "Cargado".
      rawHoras = await sbTraerTodo('rrhh_horas_mensual?select=periodo,empresa&order=id.asc');
    } catch (e) {
      estadoCargaDiv.innerHTML = htmlError('No se pudo leer qué períodos están cargados.', e.message);
      return;
    }

    if (!rawHoras.length) { estadoCargaDiv.innerHTML = ''; return; }

    const allPeriodos = [...new Set(rawHoras.filter(d => EMPRESAS.includes(d.empresa)).map(d => d.periodo))].sort();
    const cargados = new Set(rawHoras.filter(d => EMPRESAS.includes(d.empresa)).map(d => `${d.periodo}|${d.empresa}`));

    estadoCargaDiv.innerHTML = `
      <section class="pind__sec">
        <h2 class="pind__sec-tit">
          <svg width="15" height="15" fill="none" stroke="currentColor" stroke-width="2" viewBox="0 0 24 24"><rect x="3" y="4" width="18" height="18" rx="2"/><path d="M16 2v4M8 2v4M3 10h18"/></svg>
          Estado de carga por empresa y período
        </h2>
        <div class="pind__cal-scroll"><table class="pind__cal">
          <thead><tr>
            <th class="pind__cal-th">Período</th>
            ${EMPRESAS.map(e => `<th class="pind__cal-th">${EMP_LABEL[e]}</th>`).join('')}
            <th class="pind__cal-th pind__cal-th--cnt">Empleados</th>
          </tr></thead>
          <tbody>${[...allPeriodos].reverse().map(p => {
            const cnt = rawHoras.filter(d => d.periodo === p && EMPRESAS.includes(d.empresa)).length;
            return `<tr>
              <td class="pind__cal-td pind__cal-td--per">${formatearPeriodo(p)}</td>
              ${EMPRESAS.map(e => {
                const ok = cargados.has(`${p}|${e}`);
                return `<td class="pind__cal-td pind__cal-td--${ok ? 'ok' : 'no'}"><span class="pind__cal-pill pind__cal-pill--${ok ? 'ok' : 'no'}">${ok ? '✓ Cargado' : '— Sin datos'}</span></td>`;
              }).join('')}
              <td class="pind__cal-td pind__cal-td--cnt">${cnt}</td>
            </tr>`;
          }).join('')}</tbody>
        </table></div>
      </section>
    `;
  }
  renderEstadoCarga();

  // Arrastrar y soltar
  zonaDiv.addEventListener('dragover',  e => { e.preventDefault(); zonaDiv.classList.add('pres__carga-zona--drag'); });
  zonaDiv.addEventListener('dragleave', ()  => zonaDiv.classList.remove('pres__carga-zona--drag'));
  zonaDiv.addEventListener('drop', e => {
    e.preventDefault();
    zonaDiv.classList.remove('pres__carga-zona--drag');
    const f = e.dataTransfer.files[0];
    if (f) procesarArchivo(f);
  });
  fileInput.addEventListener('change', e => { if (e.target.files[0]) procesarArchivo(e.target.files[0]); });

  async function procesarArchivo(file) {
    estadoDiv.style.display = 'block';
    estadoDiv.innerHTML = '<div class="pres__leyendo">Leyendo archivo...</div>';
    previewDiv.style.display = 'none';
    datosParseados = null;
    tipoActivo = null;

    try {
      if (typeof XLSX === 'undefined') throw new Error('SheetJS no disponible. Recargá la página.');
      const buf = await file.arrayBuffer();
      const wb  = XLSX.read(new Uint8Array(buf), { type: 'array' });
      tipoActivo = detectarTipoArchivo(wb);

      if (tipoActivo === 'tango') {
        const parsed = parsearExcel(wb);
        datosParseados = parsed;

        // Chequear si ya hay datos para ese período + empresa
        // Si la consulta falla, se corta acá con error: antes asumía "no hay datos" y no
        // avisaba que la carga iba a reemplazar un mes ya cargado.
        const cantExistentes = await sbContar(`rrhh_horas_mensual?periodo=eq.${parsed.periodo}&empresa=eq.${parsed.empresa}`);
        mostrarPreviewTango(parsed, cantExistentes > 0);
      } else if (tipoActivo === 'capataz') {
        datosParseados = parsearExcelOT(wb);
        mostrarPreviewCapataz(datosParseados);
      } else {
        throw new Error('No reconocemos el formato de este archivo. Verificá que sea el export "Extenso" de Tango o el de Capataz (Gestión Personalizada PCP).');
      }
    } catch (err) {
      estadoDiv.innerHTML = `<div class="pres__msg-error">Error al leer el archivo: ${eP(err.message)}</div>`;
    }
  }

  function mostrarPreviewTango(parsed, periodoExistente) {
    const { mensual, detalle, tardanzas, periodo, empresa } = parsed;

    const totalEsp    = mensual.reduce((s, m) => s + m.hs_esperadas, 0);
    const totalNoJust = mensual.reduce((s, m) => s + m.hs_no_justificadas, 0);
    const totalExt50  = mensual.reduce((s, m) => s + m.hs_extra50, 0);
    const presGlobal  = totalEsp > 0 ? ((1 - totalNoJust / totalEsp) * 100).toFixed(1) : '—';

    const avgEsp   = totalEsp / mensual.length;
    const parciales = mensual.filter(m => m.hs_esperadas < avgEsp * 0.5);

    estadoDiv.innerHTML = `
      <div class="pres__msg-ok">
        ✓ Detectamos un archivo de <strong>Tango</strong> — <strong>${EMP_LABEL[empresa] ?? empresa}</strong> — <strong>${formatearPeriodo(periodo)}</strong>
        ${periodoExistente ? `<span class="pres__badge-reemplazo">Los datos existentes serán reemplazados</span>` : ''}
      </div>
    `;

    previewDiv.style.display = 'block';
    previewDiv.innerHTML = `
      <div class="pres__preview-kpis">
        <div class="pres__preview-kpi">
          <span class="pres__preview-kpi-num">${mensual.length}</span>
          <span class="pres__preview-kpi-lbl">empleados</span>
        </div>
        <div class="pres__preview-kpi">
          <span class="pres__preview-kpi-num">${detalle.length.toLocaleString('es-AR')}</span>
          <span class="pres__preview-kpi-lbl">registros</span>
        </div>
        <div class="pres__preview-kpi">
          <span class="pres__preview-kpi-num">${presGlobal}%</span>
          <span class="pres__preview-kpi-lbl">presentismo</span>
        </div>
        <div class="pres__preview-kpi">
          <span class="pres__preview-kpi-num">${totalExt50.toFixed(0)}h</span>
          <span class="pres__preview-kpi-lbl">extras 50%</span>
        </div>
        ${tardanzas.length ? `
        <div class="pres__preview-kpi">
          <span class="pres__preview-kpi-num">${tardanzas.length.toLocaleString('es-AR')}</span>
          <span class="pres__preview-kpi-lbl">tardanzas/salidas detectadas</span>
        </div>` : ''}
      </div>

      ${!tardanzas.length ? `
        <div class="pres__aviso-parcial">
          No se encontró la hoja "Horas no trabajadas" en este archivo — no se van a cargar
          tardanzas ni salidas anticipadas. Subí el reporte "Extenso" de Tango si querés ese dato.
        </div>` : ''}

      ${parciales.length ? `
        <div class="pres__aviso-parcial">
          <strong>Aviso:</strong> ${parciales.length} empleado${parciales.length > 1 ? 's' : ''} con horas esperadas muy bajas (posible alta/baja a mitad de mes):
          ${parciales.map(p => `<span class="pres__aviso-emp">${eP(p.apellido)} #${p.legajo} (${p.hs_esperadas}h)</span>`).join(', ')}
        </div>
      ` : ''}

      <div class="pres__preview-tabla-wrap">
        <table class="pres__preview-tabla">
          <thead>
            <tr>
              <th>Legajo</th><th>Apellido</th><th>Departamento</th>
              <th>Hs esp.</th><th>Hs norm.</th><th>Extra 50%</th><th>No just.</th><th>Presentismo</th>
            </tr>
          </thead>
          <tbody>
            ${mensual.slice(0, 10).map(m => `
              <tr>
                <td>${m.legajo}</td>
                <td>${eP(m.apellido)}</td>
                <td>${eP(m.departamento)}</td>
                <td>${m.hs_esperadas}</td>
                <td>${m.hs_normales}</td>
                <td>${m.hs_extra50 || '—'}</td>
                <td>${m.hs_no_justificadas || '—'}</td>
                <td>${m.presentismo_pct !== null ? m.presentismo_pct + '%' : '—'}</td>
              </tr>
            `).join('')}
            ${mensual.length > 10 ? `<tr><td colspan="8" class="pres__preview-mas">… y ${mensual.length - 10} más</td></tr>` : ''}
          </tbody>
        </table>
      </div>

      <div class="pres__carga-acciones">
        <button class="pres__btn-cancelar" id="pres-cancelar" type="button">Cancelar</button>
        <button class="pres__btn-confirmar" id="pres-confirmar" type="button">
          Guardar datos de ${formatearPeriodo(periodo)}
        </button>
      </div>
    `;

    previewDiv.querySelector('#pres-cancelar').addEventListener('click', () => {
      previewDiv.style.display = 'none';
      estadoDiv.style.display  = 'none';
      fileInput.value = '';
      datosParseados  = null;
    });

    previewDiv.querySelector('#pres-confirmar').addEventListener('click', confirmarCargaTango);
  }

  // ── Preview del archivo de Capataz (mismo criterio que Horas por OT) ─────────
  function mostrarPreviewCapataz(parsed) {
    const { filas: filasParseadas, entidadesExcluidas, anomalias } = parsed;
    const periodosArchivo = [...new Set(filasParseadas.map(f => f.periodo))].sort();
    const validas = filasParseadas.filter(f => !f.anomalo);
    const total = validas.reduce((s, f) => s + f.horas, 0);
    const conOT = validas.filter(f => f.ot != null).reduce((s, f) => s + f.horas, 0);
    const ots   = new Set(validas.filter(f => f.ot != null).map(f => f.ot));
    const pct   = (a, b) => b > 0 ? Math.round(a / b * 100) : 0;
    const fmtNum = n => Math.round(n || 0).toLocaleString('es-AR');
    const MESES_P = ['Enero','Febrero','Marzo','Abril','Mayo','Junio','Julio','Agosto','Septiembre','Octubre','Noviembre','Diciembre'];
    const fmtPer = p => { const [y, m] = p.split('-'); return `${MESES_P[+m - 1]} ${y}`; };

    estadoDiv.innerHTML = `
      <div class="pres__msg-ok">
        ✓ Detectamos un archivo de <strong>Capataz</strong> — <strong>${periodosArchivo.map(fmtPer).join(', ')}</strong>
      </div>
    `;

    previewDiv.style.display = 'block';
    previewDiv.innerHTML = `
      <div class="pres__preview-kpis">
        <div class="pres__preview-kpi">
          <span class="pres__preview-kpi-num">${fmtNum(validas.length)}</span>
          <span class="pres__preview-kpi-lbl">registros</span>
        </div>
        <div class="pres__preview-kpi">
          <span class="pres__preview-kpi-num">${fmtNum(total)}h</span>
          <span class="pres__preview-kpi-lbl">horas totales</span>
        </div>
        <div class="pres__preview-kpi">
          <span class="pres__preview-kpi-num">${pct(conOT, total)}%</span>
          <span class="pres__preview-kpi-lbl">con OT</span>
        </div>
        <div class="pres__preview-kpi">
          <span class="pres__preview-kpi-num">${ots.size}</span>
          <span class="pres__preview-kpi-lbl">OTs distintas</span>
        </div>
      </div>

      ${anomalias ? `
      <div class="pres__aviso-parcial">
        <strong>Aviso:</strong> ${anomalias} fila${anomalias > 1 ? 's' : ''} con más de ${UMBRAL_HORAS_ANOMALAS}h
        cargadas en un solo día (parecen costeo acumulado de proyecto, no horas de ese día puntual).
        Se van a guardar pero excluidas de los totales — quedan disponibles en la solapa Cruce de Horas.
      </div>` : ''}
      ${entidadesExcluidas ? `
      <div class="pres__aviso-parcial">
        ${entidadesExcluidas} fila${entidadesExcluidas > 1 ? 's' : ''} descartada${entidadesExcluidas > 1 ? 's' : ''}
        por corresponder a una entidad (vehículo/empresa) y no a una persona — no se van a guardar.
      </div>` : ''}

      <div class="pres__carga-acciones">
        <button class="pres__btn-cancelar" id="pres-cancelar" type="button">Cancelar</button>
        <button class="pres__btn-confirmar" id="pres-confirmar" type="button">
          Guardar datos de ${periodosArchivo.map(fmtPer).join(', ')}
        </button>
      </div>
    `;

    previewDiv.querySelector('#pres-cancelar').addEventListener('click', () => {
      previewDiv.style.display = 'none';
      estadoDiv.style.display  = 'none';
      fileInput.value = '';
      datosParseados  = null;
    });

    previewDiv.querySelector('#pres-confirmar').addEventListener('click', confirmarCargaCapataz);
  }

  async function confirmarCargaCapataz() {
    if (!datosParseados) return;
    const btnOk  = previewDiv.querySelector('#pres-confirmar');
    const btnCan = previewDiv.querySelector('#pres-cancelar');
    btnOk.disabled  = true;
    btnCan.disabled = true;
    btnOk.textContent = 'Guardando…';

    try {
      await guardarHorasOT(datosParseados.filas);
      const validas = datosParseados.filas.filter(f => !f.anomalo);
      const periodosArchivo = [...new Set(datosParseados.filas.map(f => f.periodo))].sort();
      const MESES_P = ['Enero','Febrero','Marzo','Abril','Mayo','Junio','Julio','Agosto','Septiembre','Octubre','Noviembre','Diciembre'];
      const fmtPer = p => { const [y, m] = p.split('-'); return `${MESES_P[+m - 1]} ${y}`; };

      estadoDiv.innerHTML = `
        <div class="pres__msg-exito">
          ✓ Datos de Capataz (<strong>${periodosArchivo.map(fmtPer).join(', ')}</strong>) guardados.
          ${validas.length.toLocaleString('es-AR')} registros.
        </div>
      `;
      previewDiv.style.display = 'none';
      fileInput.value = '';
      datosParseados  = null;
      tipoActivo = null;

      if (typeof alCargar === 'function') alCargar();
    } catch (err) {
      btnOk.disabled  = false;
      btnCan.disabled = false;
      btnOk.textContent = 'Reintentar';
      estadoDiv.innerHTML = `<div class="pres__msg-error">Error al guardar: ${eP(err.message)}</div>`;
    }
  }

  async function confirmarCargaTango() {
    if (!datosParseados) return;
    const btnOk  = previewDiv.querySelector('#pres-confirmar');
    const btnCan = previewDiv.querySelector('#pres-cancelar');
    btnOk.disabled  = true;
    btnCan.disabled = true;
    btnOk.textContent = 'Guardando…';

    try {
      await guardarEnSupabase(datosParseados.mensual, datosParseados.detalle, datosParseados.tardanzas, datosParseados.periodo, datosParseados.empresa);

      estadoDiv.innerHTML = `
        <div class="pres__msg-exito">
          ✓ Datos de <strong>${EMP_LABEL[datosParseados.empresa] ?? datosParseados.empresa}</strong> — <strong>${formatearPeriodo(datosParseados.periodo)}</strong> guardados.
          ${datosParseados.mensual.length} empleados · ${datosParseados.detalle.length.toLocaleString('es-AR')} registros de detalle.
        </div>
      `;
      previewDiv.style.display = 'none';
      fileInput.value = '';
      datosParseados  = null;
      tipoActivo = null;
      renderEstadoCarga();

      if (typeof alCargar === 'function') alCargar();
    } catch (err) {
      btnOk.disabled  = false;
      btnCan.disabled = false;
      btnOk.textContent = 'Reintentar';
      estadoDiv.innerHTML = `<div class="pres__msg-error">Error al guardar: ${eP(err.message)}</div>`;
    }
  }
}
