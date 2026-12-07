// Lee la planilla de vencimientos de Administración (Google Sheets) y la devuelve normalizada:
//   { pagos: [...], cuotas: [...], leidoEn: Date }
// Cada ítem: { origen: 'vencimiento'|'cuota', empresa, empresaLabel, tipo, concepto, formaPago,
//              importe (number|null), fecha ('YYYY-MM-DD'|null), pagado, fechaPago, observaciones,
//              plan, cuota }
// La planilla manda: acá no se escribe nada.

import { urlSheetsXlsx } from './fuentes.js';
import { planillaVencimientosConfig as cfg } from '../config/vencimientos-planilla.js';

export async function leerPlanillaVencimientos() {
  if (typeof XLSX === 'undefined') throw new Error('No se pudo cargar la librería de Excel. Recargá la página.');
  let r;
  try { r = await fetch(urlSheetsXlsx(cfg.sheetId), { cache: 'no-store' }); }
  catch { throw new Error('No se pudo conectar con Google Sheets.'); }
  // Si la planilla deja de ser pública, Google responde con una página de login (HTML), no con el Excel.
  if (!r.ok || !(r.headers.get('content-type') || '').includes('spreadsheetml')) {
    throw new Error('No se pudo leer la planilla. Verificá que siga compartida como "Cualquiera con el enlace puede ver".');
  }
  const wb = XLSX.read(await r.arrayBuffer(), { type: 'array', cellDates: true });

  const pagos = leerHoja(wb, cfg.hojaVencimientos).map(f => ({
    origen: 'vencimiento',
    ...empresaDe(f.empresa),
    tipo: texto(f.tipo) || 'Sin tipo',
    concepto: texto(f.concepto),
    formaPago: texto(f.formaPago),
    importe: numero(f.importe),
    fecha: fecha(f.vencimiento),
    pagado: esPagado(f.pagado),
    fechaPago: fecha(f.fechaPago),
    observaciones: texto(f.observaciones),
  })).filter(x => x.concepto);

  const cuotas = leerHoja(wb, cfg.hojaCuotas).map(f => ({
    origen: 'cuota',
    ...empresaDe(f.empresa),
    tipo: 'Plan ARCA',
    plan: texto(f.plan),
    cuota: numero(f.cuota),
    concepto: `Plan ARCA ${texto(f.plan)} · cuota ${numero(f.cuota) ?? '?'}`,
    formaPago: '',
    importe: numero(f.importe),
    fecha: fecha(f.vencimiento),
    importe2: numero(f.importe2),
    fecha2: fecha(f.vencimiento2),
    pagado: esPagado(f.pagado),
    fechaPago: fecha(f.fechaPago),
    observaciones: '',
  })).filter(x => x.plan && x.fecha);

  return { pagos, cuotas, leidoEn: new Date() };
}

// Busca la fila de encabezados (la primera que contiene todos los títulos configurados) y
// devuelve las filas siguientes como objetos con las claves de la config.
function leerHoja(wb, hoja) {
  const ws = wb.Sheets[hoja.nombre];
  if (!ws) throw new Error(`La planilla no tiene la hoja "${hoja.nombre}".`);
  const filas = XLSX.utils.sheet_to_json(ws, { header: 1, raw: true, defval: null });
  const titulos = Object.values(hoja.columnas).map(normalizar);
  const iEnc = filas.findIndex(f => titulos.every(t => f.some(c => normalizar(c) === t)));
  if (iEnc < 0) throw new Error(`En la hoja "${hoja.nombre}" no se encontraron las columnas esperadas (${Object.values(hoja.columnas).join(', ')}).`);
  const enc = filas[iEnc].map(normalizar);
  const idx = Object.fromEntries(Object.entries(hoja.columnas).map(([k, t]) => [k, enc.indexOf(normalizar(t))]));
  return filas.slice(iEnc + 1).map(f => Object.fromEntries(Object.entries(idx).map(([k, i]) => [k, f[i]])));
}

const normalizar = v => String(v ?? '').trim().toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '');
const texto = v => (v == null ? '' : String(v).trim());

function empresaDe(v) {
  const e = cfg.empresas[texto(v)];
  return { empresa: e?.codigo ?? texto(v), empresaLabel: e?.label ?? (texto(v) || '—') };
}

const esPagado = v => cfg.valoresPagado.includes(normalizar(v));

// Importes: números, o texto con formato argentino ("344.390,34") cuando alguien lo tipeó así.
function numero(v) {
  if (typeof v === 'number') return Number.isFinite(v) ? v : null;
  const s = texto(v).replace(/[$\s]/g, '');
  if (!s) return null;
  const n = Number(s.includes(',') ? s.replace(/\./g, '').replace(',', '.') : s);
  return Number.isFinite(n) ? n : null;
}

// Fechas: Date (celda de fecha) o texto dd/mm/aaaa.
function fecha(v) {
  if (v instanceof Date && !isNaN(v)) {
    // SheetJS arma la fecha en hora local a medianoche; se corrige el redondeo de zona horaria.
    const d = new Date(v.getTime() + 12 * 3600 * 1000);
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
  }
  const m = texto(v).match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})$/);
  return m ? `${m[3]}-${m[2].padStart(2, '0')}-${m[1].padStart(2, '0')}` : null;
}
