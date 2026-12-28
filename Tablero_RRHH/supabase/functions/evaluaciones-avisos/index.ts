// Supabase Edge Function: evaluaciones-avisos  (proyecto del TABLERO, no de Nexo RRHH)
//
// 1) Los lunes le manda a cada evaluador un mail con las personas que todavía tiene pendientes
//    de evaluar (evaluación anual de desempeño F-84 y período de prueba F-101) y un link personal
//    que entra directo al portal de evaluadores, sin nombre ni DNI (igual que el link de
//    Autorizaciones).
// 2) Todos los días revisa si Tango ya tiene diciembre completo para cada empresa: si es así,
//    recalcula faltas y llegadas tarde de las evaluaciones del año con los números definitivos y
//    deja el año cerrado (ya no se edita desde el portal).
//
// Las reglas (quién corresponde evaluar, fórmula del puntaje, cuándo diciembre está completo)
// son una COPIA EXACTA de data/desempeno-reglas.js del Tablero, pegada más abajo entre las marcas
// "INICIO/FIN COPIA DE REGLAS". Supabase no deja importarlas desde GitHub Pages y su editor web
// pierde los archivos extra, así que la función tiene que ser un solo archivo.
// Si se cambia data/desempeno-reglas.js, reemplazar ese bloque por el archivo nuevo y volver a
// desplegar (node tests/correr.mjs avisa si la copia quedó distinta).
// Para desplegar: Supabase → Edge Functions → evaluaciones-avisos → Code → pegar este archivo entero.
//
// Secretos (Supabase → Edge Functions → Secrets, en el proyecto del Tablero):
//   SMTP_USER                 casilla que envía (la misma de los avisos de Nexo, notificaciones@…)
//   SMTP_PASSWORD             contraseña de esa casilla
//   EVALUACIONES_LINK_SECRET  una frase larga y secreta inventada (firma los links personales)
//   PORTAL_EVALUADORES_URL    opcional; por defecto https://nexorrhh.github.io/tablerorrhh/Tablero_RRHH/Evaluadores/
//   SMTP_HOST / SMTP_PORT     opcionales; por defecto smtp.hostinger.com / 465
// SUPABASE_URL y SUPABASE_SERVICE_ROLE_KEY los pone Supabase solo.
//
// Acciones (POST ?action=…):
//   diario         lo llama pg_cron todos los días (ver sql/desempeno_avisos.sql)
//   enviar         "Enviar aviso ahora" desde el Tablero        { evaluador_id? }
//   vista_previa   cómo le llegaría el mail a un evaluador       { evaluador_id }
//   estado_cierre  hasta dónde está Tango y si el año cerró
//   cerrar         "Cerrar ahora" desde el Tablero               { empresa, usuario }
//   portal_sesion  el portal valida el link personal             { token }

import { createClient } from "https://esm.sh/@supabase/supabase-js@2"
import { SMTPClient } from "https://deno.land/x/denomailer@1.6.0/mod.ts"
// ═══ INICIO COPIA DE REGLAS (data/desempeno-reglas.js) — no editar acá ═══
// Reglas puras de Desempeño (F-84): quién corresponde evaluar, cómo se calcula el puntaje y
// cuándo un año queda cerrado. Sin imports ni acceso a la base ni al navegador A PROPÓSITO:
// este mismo archivo lo usan el Tablero, el portal de evaluadores y la Edge Function
// "evaluaciones-avisos" (que lleva una copia exacta dentro de su index.ts: Supabase no la deja
// importar desde afuera).
//
// ⚠ Si cambiás algo acá, reemplazá la copia en supabase/functions/evaluaciones-avisos/index.ts
// (entre "INICIO/FIN COPIA DE REGLAS") y volvé a desplegar la función. node tests/correr.mjs avisa
// si quedaron distintas.

// ── Puestos ─────────────────────────────────────────────────────────────────
// Clave normalizada para comparar puestos sin distinguir mayúsculas/minúsculas ni espacios —
// el actualizador de Tango a veces reescribe el mismo puesto con otra capitalización (ej.
// "RRHH" pasa a "Rrhh"), y sin esto la clasificación de ese puesto se perdía silenciosamente
// en cada sincronización.
export function normPuesto(s) {
  return (s || '').trim().toUpperCase();
}

// mapa: Map de puesto normalizado → 'mensual' | 'quincenal' (tabla rrhh_puestos_config).
export function tipoPuesto(descPuesto, mapa) {
  return mapa.get(normPuesto(descPuesto)) || 'sin_asignar';
}

// ── Puntaje configurable ────────────────────────────────────────────────────
// Mensuales y quincenales evalúan los mismos aspectos con el mismo puntaje por default — la
// distinción ya no es por tipo de personal, sino por puesto (ver Personalizar por puesto): un
// puesto donde EPP o Reprocesos no aplican (ej. Administración) se personaliza ahí, no acá.
const CONFIG_DEFAULT_COMPARTIDO = {
  ausentismo_max: 10, ausentismo_dias_cero: 5,
  tardanzas_max: 5, tardanzas_cant_cero: 12.5,
  epp_max: 15, reprocesos_max: 10,
  evaluacion_max: 50,
};
export const CONFIG_DEFAULT = {
  mensual: { ...CONFIG_DEFAULT_COMPARTIDO },
  quincenal: { ...CONFIG_DEFAULT_COMPARTIDO },
};

// El puntaje de una persona: el de su puesto si RRHH lo personalizó, si no el de su tipo
// (mensual/quincenal), si no el default fijo.
export function resolverConfigPersona(persona, tipo, configGlobal, configPorPuesto) {
  const porPuesto = configPorPuesto?.get(normPuesto(persona?.desc_puesto));
  return porPuesto || configGlobal?.[tipo] || CONFIG_DEFAULT[tipo];
}

export function resultadoDe(puntaje) {
  if (puntaje < 40) return 'revision';
  if (puntaje < 60) return 'regular';
  return 'bueno';
}

// Ausentismo y llegadas tarde también se pueden desactivar por puesto (ausentismo_max /
// tardanzas_max en null): se siguen mostrando, pero no suman ni restan. Dirección lo definió así
// para los puestos de Responsable (12/2026); qué puestos lo usan se decide en Por puesto, no acá.
export const computaAusentismo = cfg => cfg?.ausentismo_max != null;
export const computaTardanzas  = cfg => cfg?.tardanzas_max != null;

// Fórmula F-84 (ver la explicación completa en components/desempeno-cargar.js). Un aspecto
// desactivado (en null) no suma ni resta.
export function calcularDesempeno({ ausentismo_dias, tardanzas_cant, epp_nivel, reprocesos_nivel, evaluacion_aptitudinal, evaluacion_operativa }, cfg = CONFIG_DEFAULT.quincenal) {
  const pAus    = computaAusentismo(cfg) ? Math.max(cfg.ausentismo_max * (1 - ausentismo_dias / cfg.ausentismo_dias_cero), 0) : 0;
  const pTard   = computaTardanzas(cfg) ? Math.max(cfg.tardanzas_max * (1 - tardanzas_cant / cfg.tardanzas_cant_cero), 0) : 0;
  const pEpp    = cfg.epp_max ? ((epp_nivel ?? 0) / 100 * cfg.epp_max) : 0;
  const pRepro  = cfg.reprocesos_max ? ((reprocesos_nivel ?? 0) / 100 * cfg.reprocesos_max) : 0;
  const evalProm = (evaluacion_aptitudinal + evaluacion_operativa) / 2;
  const pEval   = evalProm / 100 * cfg.evaluacion_max;
  const puntaje = pAus + pTard + pEpp + pRepro + pEval;
  return { puntaje, resultado: resultadoDe(puntaje), desglose: { pAus, pTard, pEpp, pRepro, pEval } };
}

// ── Seguridad (EPP) desde Higiene y Seguridad ───────────────────────────────
// HyS califica de 1 (Malo) a 5 (Excelente); Desempeño usa 0-100 con los mismos 5 niveles, así que
// la traducción es lineal: 1→0, 2→25, 3→50, 4→75, 5→100. Entero porque epp_nivel es entero.
export function nivelDesdePromedioHyS(promedio) {
  return Math.round((promedio - 1) / 4 * 100);
}

// Promedio de las evaluaciones mensuales de HyS de una persona entre `desde` y `hasta` ("AAAA-MM",
// ambos inclusive). `filas`: { anio, mes, promedio_general } de v_hys_seguridad_mensual. Cada mes
// pesa lo mismo. null si no hay ninguna (entonces el EPP se carga a mano).
export function resumirHyS(filas, desde, hasta) {
  const meses = filas
    .filter(f => f.promedio_general != null)
    .map(f => ({ clave: `${f.anio}-${String(f.mes).padStart(2, '0')}`, promedio: +f.promedio_general }))
    .filter(f => f.clave >= desde && f.clave <= hasta)
    .sort((a, b) => a.clave.localeCompare(b.clave));
  if (!meses.length) return null;
  const promedio = meses.reduce((s, f) => s + f.promedio, 0) / meses.length;
  return {
    promedio, nivel: nivelDesdePromedioHyS(promedio), cantidad: meses.length,
    primerMes: meses[0].clave, ultimoMes: meses[meses.length - 1].clave,
  };
}

// ── Quién corresponde ───────────────────────────────────────────────────────
// Reingresos: Tango le pisa `fecha_ingreso` con la fecha de la recontratación, pero la fila ya
// estaba en el sistema (`creado_en`) antes — no es una persona nueva. `manualSet` completa los
// casos que la detección automática no puede ver (ver data/reingresos-manuales.js).
export function esReingreso(persona, manualSet = null) {
  const automatico = !!(persona.fecha_ingreso && persona.creado_en && persona.fecha_ingreso > persona.creado_en.slice(0, 10));
  if (automatico) return true;
  return !!manualSet?.has(`${persona.legajo}|${persona.empresa}`);
}

// ¿Corresponde evaluación ese año? Activo, con ≥365 días de antigüedad al 31/12 de `anio`
// (PG-6.01: "personal indeterminado o mayores a 365 días"), puesto clasificado mensual/quincenal,
// y que el puesto no esté excluido de Desempeño puntualmente (ej. Gerencia).
// A quien reingresó se lo da directamente por cumplido: su antigüedad real es mayor a la que
// muestra `fecha_ingreso`.
export function corresponde(persona, anio, mapaClasif, manualSet = null, puestosExcluidos = null) {
  if (!persona.activo || !persona.fecha_ingreso) return false;
  const tipo = tipoPuesto(persona.desc_puesto, mapaClasif);
  if (tipo !== 'mensual' && tipo !== 'quincenal') return false;
  if (puestosExcluidos?.has(normPuesto(persona.desc_puesto))) return false;
  if (esReingreso(persona, manualSet)) return true;
  const cierre  = new Date(`${anio}-12-31T00:00:00`);
  const ingreso = new Date(`${persona.fecha_ingreso}T00:00:00`);
  return (cierre - ingreso) / 86400000 >= 365;
}

// ── Evaluadores ─────────────────────────────────────────────────────────────
// Un evaluador sirve mientras esté activo en el sistema y siga trabajando en la empresa: si Tango
// da de baja su legajo, deja de recibir avisos y de poder entrar al portal, y sus puestos cuentan
// como "sin evaluador" hasta que RRHH se los asigne a otro.
// `empleadosPorClave`: Map de "legajo|empresa" → fila de empleados (con `activo`). Si el evaluador
// no tiene legajo o no aparece en empleados, se lo deja como está (no hay contra qué comparar).
export function evaluadorDeBaja(evaluador, empleadosPorClave) {
  if (evaluador.legajo == null) return false;
  const emp = empleadosPorClave?.get(`${Number(evaluador.legajo)}|${evaluador.empresa}`);
  return !!emp && emp.activo === false;
}

export function evaluadorVigente(evaluador, empleadosPorClave) {
  return !!evaluador.activo && !evaluadorDeBaja(evaluador, empleadosPorClave);
}

// ── Período de prueba (F-101) ───────────────────────────────────────────────
export const VENTANA_DIAS = 90;          // PG-6.01: "antes de cumplir los tres meses"
export const VENTANA_VISIBLE_DIAS = 180; // hasta acá la persona cuenta como "en período de prueba" (todavía no va a la anual)
// La evaluación de período de prueba la exige ISO: si no se cargó a tiempo, sigue pendiente (vencida)
// hasta que se cargue, sin importar cuánto tiempo pasó. Solo para quienes ingresaron desde esta
// fecha: a la gente con años de antigüedad no tiene sentido evaluarle ahora el período de prueba.
export const PRUEBA_PENDIENTE_DESDE = '2026-01-01';

export function diasDesdeIngreso(persona, hoy) {
  return Math.floor((hoy - new Date(`${persona.fecha_ingreso}T00:00:00`)) / 86400000);
}

// ¿Le corresponde la evaluación de período de prueba por ingreso? Ingresó desde
// PRUEBA_PENDIENTE_DESDE y no es un reingreso (un reingreso ya tiene antigüedad real y va directo
// a la anual). Sin límite de días: si no se cargó, sigue apareciendo hasta que se cargue (quien
// la usa descarta a las que ya están cargadas). La usan el portal, el aviso de los lunes y el Tablero.
export function correspondePrueba(persona, hoy, manualSet = null) {
  if (!persona.fecha_ingreso || esReingreso(persona, manualSet)) return false;
  if (persona.fecha_ingreso < PRUEBA_PENDIENTE_DESDE) return false;
  return diasDesdeIngreso(persona, hoy) >= 0;
}

// ¿Está todavía en la ventana del período de prueba (primeros 180 días, no reingreso)? Mientras
// lo está, en el Tablero cuenta como "período de prueba" y no como evaluación anual.
export function enVentanaPrueba(persona, hoy, manualSet = null) {
  if (!persona.fecha_ingreso || esReingreso(persona, manualSet)) return false;
  const dias = diasDesdeIngreso(persona, hoy);
  return dias >= 0 && dias <= VENTANA_VISIBLE_DIAS;
}

// ── Cierre del año ──────────────────────────────────────────────────────────
// Desde este año el ausentismo y las llegadas tarde salen solos de Tango. Antes (2025) se
// cargaron a mano: esos años nunca se recalculan ni se cierran automáticamente.
export const PRIMER_ANIO_CON_DATOS_TANGO = 2026;

// Las faltas y llegadas tarde de la evaluación salen de Tango, que se importa por partes
// (diciembre puede estar cargado hasta el 12 y completarse recién el 4 de enero). Por eso las
// evaluaciones no cierran en una fecha fija: cierran cuando la carga de diciembre llega al
// último día hábil del mes, que es cuando los números del año ya son los definitivos.

// Último día hábil de diciembre (lunes a viernes, sin feriados). `feriados`: Set de 'AAAA-MM-DD'.
export function ultimoDiaHabilDiciembre(anio, feriados = new Set()) {
  for (let d = 31; d >= 1; d--) {
    const iso = `${anio}-12-${String(d).padStart(2, '0')}`;
    const dia = new Date(`${iso}T12:00:00Z`).getUTCDay();
    if (dia !== 0 && dia !== 6 && !feriados.has(iso)) return iso;
  }
  return `${anio}-12-31`;
}

// ¿Ya están los números definitivos del año para una empresa?
//   tangoHasta: última fecha con detalle diario de Tango en diciembre de `anio` (o null).
//   hayEnero:   si ya se importó algún mes del año siguiente (entonces diciembre seguro está).
export function anioCompletoEnTango(anio, tangoHasta, hayEnero, feriados = new Set()) {
  if (hayEnero) return true;
  return !!tangoHasta && tangoHasta >= ultimoDiaHabilDiciembre(anio, feriados);
}
// ═══ FIN COPIA DE REGLAS ═══

const CORS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, apikey, content-type, x-client-info",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
}
const json = (data: unknown, status = 200) =>
  new Response(JSON.stringify(data), { status, headers: { ...CORS, "Content-Type": "application/json" } })

const sb = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!)

const SMTP_USER = Deno.env.get("SMTP_USER") || ""
const SMTP_PASSWORD = Deno.env.get("SMTP_PASSWORD") || ""
const SMTP_HOST = Deno.env.get("SMTP_HOST") || "smtp.hostinger.com"
const SMTP_PORT = Number(Deno.env.get("SMTP_PORT") || 465)
const LINK_SECRET = Deno.env.get("EVALUACIONES_LINK_SECRET") || ""
const PORTAL_URL = Deno.env.get("PORTAL_EVALUADORES_URL") || "https://nexorrhh.github.io/tablerorrhh/Tablero_RRHH/Evaluadores/"
const LINK_VIGENCIA_MS = 30 * 24 * 60 * 60 * 1000
// Un mismo evaluador no recibe dos avisos en menos de esto (salvo pruebas manuales en modo prueba).
const ENTRE_AVISOS_MS = 20 * 60 * 60 * 1000
const EMPRESAS = ["CIMOMET", "COMOING"]
const AZUL = "#167bc1"

// ── Utilidades ──────────────────────────────────────────────────────────────
const esc = (s: unknown) => String(s ?? "").replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;")
const fmtFecha = (iso: string | null) => (iso ? iso.slice(0, 10).split("-").reverse().join("/") : "—")
const clave = (legajo: unknown, empresa: string) => `${Number(legajo)}|${empresa}`

// supabase-js trae como máximo 1000 filas por pedido: se pagina.
async function todo(armar: () => any): Promise<any[]> {
  const filas: any[] = []
  for (let desde = 0; ; desde += 1000) {
    const { data, error } = await armar().range(desde, desde + 999)
    if (error) throw new Error(error.message)
    filas.push(...(data ?? []))
    if (!data || data.length < 1000) return filas
  }
}

function faltaSecreto(...nombres: [string, string][]) {
  const faltan = nombres.filter(([, v]) => !v).map(([n]) => n)
  if (faltan.length) throw new Error(`Falta configurar en Supabase → Edge Functions → Secrets: ${faltan.join(", ")}`)
}

// denomailer codifica mal los asuntos largos con tildes: se sacan (el cuerpo sí las lleva).
const asuntoSeguro = (s: string) => s.normalize("NFD").replace(/[̀-ͯ]/g, "").replace(/[^\x00-\x7F]/g, "")

async function enviarMail(to: string, asunto: string, html: string, cc: string[]) {
  const cliente = new SMTPClient({
    connection: { hostname: SMTP_HOST, port: SMTP_PORT, tls: true, auth: { username: SMTP_USER, password: SMTP_PASSWORD } },
  })
  try {
    await cliente.send({
      from: `Cimomet RRHH <${SMTP_USER}>`, to, cc: cc.length ? cc : undefined,
      subject: asuntoSeguro(asunto), html: html.split("\n").map(l => l.trimEnd()).join("\n"),
    })
  } finally {
    try { await cliente.close() } catch { /* ignorar */ }
  }
}

// ── Link personal firmado: base64url({ v: evaluador_id, x: vencimiento }) + "." + HMAC ──
const enc = new TextEncoder()
const b64url = (bytes: Uint8Array) =>
  btoa(String.fromCharCode(...bytes)).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "")
const desdeB64url = (s: string) => atob(s.replace(/-/g, "+").replace(/_/g, "/") + "===".slice((s.length + 3) % 4))
async function firmar(texto: string) {
  const key = await crypto.subtle.importKey("raw", enc.encode(LINK_SECRET), { name: "HMAC", hash: "SHA-256" }, false, ["sign"])
  return b64url(new Uint8Array(await crypto.subtle.sign("HMAC", key, enc.encode(texto))))
}
async function crearToken(evaluadorId: string) {
  const payload = b64url(enc.encode(JSON.stringify({ v: evaluadorId, x: Date.now() + LINK_VIGENCIA_MS })))
  return `${payload}.${await firmar(payload)}`
}
async function evaluadorDesdeToken(token: unknown): Promise<string | null> {
  if (!LINK_SECRET || typeof token !== "string") return null
  const [payload, firma] = token.split(".")
  if (!payload || !firma || (await firmar(payload)) !== firma) return null
  try {
    const datos = JSON.parse(desdeB64url(payload))
    return datos.x > Date.now() ? String(datos.v) : null
  } catch { return null }
}

// ── Datos ───────────────────────────────────────────────────────────────────
async function leerConfig() {
  const { data, error } = await sb.from("iso_desempeno_avisos_config").select("*").eq("id", 1).maybeSingle()
  if (error) throw new Error(`No se pudo leer la configuración de avisos (¿se ejecutó sql/desempeno_avisos.sql?): ${error.message}`)
  return data ?? { anio: new Date().getFullYear(), modo: "apagado", evaluadores_prueba: [], emails_copia: [] }
}

// Legajos dados de baja en Tango, como Map "legajo|empresa" → { activo: false } (lo que espera
// evaluadorVigente/evaluadorDeBaja de las reglas).
async function empleadosDeBaja(): Promise<Map<string, any>> {
  const filas = await todo(() => sb.from("empleados").select("legajo, empresa, activo").eq("activo", false).order("id"))
  return new Map(filas.map((f: any) => [clave(f.legajo, f.empresa), f]))
}

// Hoy según Argentina (UTC-3): la función corre en UTC y los días de período de prueba se
// cuentan como en el portal.
const hoyArgentina = () => new Date(Date.now() - 3 * 60 * 60 * 1000)
const sumarDias = (iso: string, n: number) => new Date(Date.parse(`${iso}T00:00:00Z`) + n * 86400000).toISOString().slice(0, 10)

// Pendientes de cada evaluador activo, entre las personas de sus puestos. Mismo criterio que el portal:
//   pendientes: les corresponde la evaluación anual del año y todavía no la tienen cargada.
//   prueba:     les corresponde la de período de prueba (ingreso desde 2026) y no la tienen cargada,
//               aunque ya hayan pasado los 3 meses: sigue pendiente, vencida, hasta que se cargue.
async function pendientesPorEvaluador(anio: number) {
  const [todosEvaluadores, puestos, empleados, clasif, excluidos, manual, hechas, hechasPrueba, deBajaPorClave, forzados] = await Promise.all([
    todo(() => sb.from("iso_evaluadores").select("id, nombre, email, legajo, empresa, activo").eq("activo", true).order("nombre")),
    todo(() => sb.from("iso_evaluadores_puestos").select("evaluador_id, desc_puesto").order("evaluador_id")),
    todo(() => sb.from("empleados").select("legajo, empresa, apellido_y_nombre, desc_puesto, activo, fecha_ingreso, creado_en").eq("activo", true).order("id")),
    todo(() => sb.from("rrhh_puestos_config").select("desc_puesto, tipo").order("desc_puesto")),
    todo(() => sb.from("iso_desempeno_puestos_excluidos").select("desc_puesto").order("desc_puesto")),
    todo(() => sb.from("iso_periodo_prueba_manual").select("legajo, empresa").order("legajo")),
    todo(() => sb.from("iso_evaluaciones_desempeno").select("legajo, empresa").eq("anio", anio).order("id")),
    todo(() => sb.from("iso_evaluaciones_periodo_prueba").select("legajo, empresa").eq("motivo", "ingreso").order("id")),
    empleadosDeBaja(),
    // Cambio de función (Configuración → Desempeño): RRHH los marca a mano para período de prueba
    // aunque tengan antigüedad. Igual que en el Tablero: ese año van a período de prueba, no a anual.
    todo(() => sb.from("iso_prueba_forzada_manual").select("legajo, empresa, fecha_referencia").order("legajo")),
  ])
  // Un evaluador que Tango dio de baja no recibe avisos: sus puestos quedan para que RRHH los reasigne
  // (el Tablero lo marca en rojo en Configuración → Desempeño → Evaluadores).
  const evaluadores = todosEvaluadores.filter((ev: any) => evaluadorVigente(ev, deBajaPorClave))
  const mapaClasif = new Map(clasif.map((f: any) => [normPuesto(f.desc_puesto), f.tipo]))
  const setExcluidos = new Set(excluidos.map((f: any) => normPuesto(f.desc_puesto)))
  const setManual = new Set(manual.map((f: any) => `${f.legajo}|${f.empresa}`))
  const setHechas = new Set(hechas.map((f: any) => clave(f.legajo, f.empresa)))
  const setHechasPrueba = new Set(hechasPrueba.map((f: any) => clave(f.legajo, f.empresa)))
  const forzadoDe = new Map(forzados.map((f: any) => [clave(f.legajo, f.empresa), f]))
  // Para un cambio de función el plazo se cuenta desde que está en el puesto nuevo, si RRHH lo cargó.
  const conFechaEfectiva = (p: any) => {
    const f = forzadoDe.get(clave(p.legajo, p.empresa))
    return f?.fecha_referencia ? { ...p, fecha_ingreso: f.fecha_referencia } : p
  }
  const hoy = hoyArgentina()
  const porNombre = (a: any, b: any) => String(a.apellido_y_nombre).localeCompare(String(b.apellido_y_nombre))

  return evaluadores.map((ev: any) => {
    const misPuestos = new Set(puestos.filter((p: any) => p.evaluador_id === ev.id).map((p: any) => normPuesto(p.desc_puesto)))
    const mios = empleados.filter((p: any) => misPuestos.has(normPuesto(p.desc_puesto)))
    const pendientes = mios
      .filter((p: any) => !forzadoDe.has(clave(p.legajo, p.empresa)))
      .filter((p: any) => corresponde(p, anio, mapaClasif, setManual, setExcluidos))
      .filter((p: any) => !setHechas.has(clave(p.legajo, p.empresa)))
      .sort(porNombre)
    // Período de prueba: vence a los 90 días del ingreso; las más urgentes primero.
    const prueba = mios
      .filter((p: any) => forzadoDe.has(clave(p.legajo, p.empresa)) || correspondePrueba(p, hoy, setManual))
      .filter((p: any) => !setHechasPrueba.has(clave(p.legajo, p.empresa)))
      .map((p: any) => {
        const ef = conFechaEfectiva(p)
        return { ...p, cambioFuncion: forzadoDe.has(clave(p.legajo, p.empresa)), vence: sumarDias(ef.fecha_ingreso, VENTANA_DIAS), diasRestantes: VENTANA_DIAS - diasDesdeIngreso(ef, hoy) }
      })
      .sort((a: any, b: any) => a.diasRestantes - b.diasRestantes || porNombre(a, b))
    return { ...ev, pendientes, prueba, total: pendientes.length + prueba.length }
  })
}

// ── Mail ────────────────────────────────────────────────────────────────────
function armarMail(ev: any, anio: number, link: string, prueba: boolean) {
  const n = ev.total
  const nombrePila = String(ev.nombre).split(",")[1]?.trim().split(/\s+/)[0] || ev.nombre
  const asunto = `Evaluaciones de desempeño - Tenés ${n} pendiente${n === 1 ? "" : "s"}`
  const caja = "margin:8px 0 16px;padding:14px 20px 14px 36px;background:#f9f8f6;border:1px solid #e5e1d8;border-radius:8px"
  const persona = (p: any, extra = "") =>
    `<li style="margin:4px 0"><strong>${esc(p.apellido_y_nombre)}</strong> <span style="color:#666">· ${esc(p.desc_puesto || "")}</span>${extra}</li>`
  const plazo = (p: any) => p.diasRestantes < 0
    ? ` <span style="color:#dc2626;font-weight:bold">· vencida el ${fmtFecha(p.vence)}</span>`
    : ` <span style="color:${p.diasRestantes <= 15 ? "#d97706" : "#666"}${p.diasRestantes <= 15 ? ";font-weight:bold" : ""}">· vence el ${fmtFecha(p.vence)}</span>`
  const seccionPrueba = ev.prueba.length
    ? `<h3 style="color:#1a1a2e;margin:24px 0 4px;font-size:16px">Período de prueba</h3>
       <p style="margin:0">Se evalúa antes de que la persona cumpla <strong>3 meses</strong> desde su ingreso:</p>
       <ul style="${caja}">${ev.prueba.map((p: any) => persona(p, (p.cambioFuncion ? ` <span style="color:#2563eb">· cambio de función</span>` : "") + plazo(p))).join("")}</ul>`
    : ""
  const seccionAnual = ev.pendientes.length
    ? `<h3 style="color:#1a1a2e;margin:24px 0 4px;font-size:16px">Evaluación anual ${anio}</h3>
       <ul style="${caja}">${ev.pendientes.map((p: any) => persona(p)).join("")}</ul>
       <p>Ya podés ir cargando la parte <strong>aptitudinal</strong> y <strong>operativa</strong>. Las faltas y llegadas tarde
       se completan solas con lo que registra Tango y quedan definitivas cuando se cargue diciembre completo:
       ahí la evaluación se cierra con los números finales. La idea es tenerlas completas antes del <strong>31/12/${anio}</strong>.</p>`
    : ""
  // Instructivo: los recuadros se dibujan igual que en el portal (naranja = pendiente, verde =
  // cargada) para que se reconozcan en pantalla, y solo los que le tocan a este evaluador.
  const chip = (texto: string, ok = false) =>
    `<span style="display:inline-block;padding:1px 9px;border:1px solid ${ok ? "#16a34a" : "#d97706"};border-radius:999px;color:${ok ? "#15803d" : "#b45309"};background:${ok ? "#f0fdf4" : "#fffbeb"};font-size:12px;font-weight:bold;white-space:nowrap">${texto}</span>`
  const recuadros = [
    ev.pendientes.length ? chip(`Anual ${anio} pendiente`) : "",
    ev.prueba.length ? chip("Período de prueba pendiente") : "",
  ].filter(Boolean).join(" o ")
  const recuadrosOk = [
    ev.pendientes.length ? chip("✓ Anual cargada", true) : "",
    ev.prueba.length ? chip("✓ Período de prueba cargado", true) : "",
  ].filter(Boolean).join(" / ")
  const paso = (n: number, texto: string) =>
    `<tr><td style="vertical-align:top;padding:6px 10px 6px 0"><span style="display:inline-block;width:22px;height:22px;line-height:22px;border-radius:50%;background:${AZUL};color:#fff;text-align:center;font-size:12px;font-weight:bold">${n}</span></td><td style="padding:6px 0;font-size:14px">${texto}</td></tr>`
  const instructivo = `<div style="margin:24px 0 8px;padding:16px 18px;background:#f0f7fc;border:1px solid #cfe3f3;border-radius:8px">
    <p style="margin:0 0 6px;font-weight:bold;color:#1a1a2e">Cómo completarlas</p>
    <table role="presentation" style="border-collapse:collapse">
      ${paso(1, `Tocá el botón azul <strong>Completar evaluaciones</strong> de acá abajo. Entra directo con tu usuario, sin pedirte nombre ni DNI.`)}
      ${paso(2, `Vas a ver la lista de las personas que tenés a cargo. Al lado de cada una, tocá el recuadro ${recuadros}.`)}
      ${paso(3, `Completá cada punto eligiendo una opción en los desplegables (y, si corresponde, los aspectos a destacar y a mejorar).`)}
      ${paso(4, `Tocá <strong>Guardar evaluación</strong>. El recuadro de esa persona pasa a verde (${recuadrosOk}). Con <strong>← Volver a mi lista</strong> seguís con la siguiente.`)}
    </table>
  </div>`
  const avisoPrueba = prueba
    ? `<div style="margin:0 0 20px;padding:10px 14px;background:#fef3c7;border:1px solid #f59e0b;border-radius:8px;color:#92400e;font-size:13px">
         <strong>Prueba:</strong> por ahora este aviso solo te llega a vos. Cuando esté todo bien se habilita para todos los evaluadores.
       </div>`
    : ""
  const html = `<div style="font-family:Arial,sans-serif;max-width:560px;margin:0 auto;padding:32px">
    ${avisoPrueba}
    <h2 style="color:#1a1a2e;margin:0 0 16px">Evaluaciones de desempeño</h2>
    <p>Hola ${esc(nombrePila)},</p>
    <p>Tenés <strong>${n} ${n === 1 ? "evaluación" : "evaluaciones"}</strong> pendiente${n === 1 ? "" : "s"} de completar.</p>
    ${seccionPrueba}
    ${seccionAnual}
    ${instructivo}
    <a href="${link}" style="display:inline-block;margin:20px 0;padding:14px 28px;background:${AZUL};color:#ffffff;text-decoration:none;border-radius:8px;font-weight:bold">Completar evaluaciones</a>
    <p style="color:#666;font-size:13px">El link es personal y entra directo con tu usuario: no lo reenvíes. Vence a los 30 días;
    mientras tengas evaluaciones pendientes te llega uno nuevo cada lunes.</p>
    <hr style="border:none;border-top:1px solid #eee;margin:24px 0">
    <p style="color:#999;font-size:11px">Recursos Humanos · Cimomet S.A. / Co.mo.ing S.R.L.</p>
  </div>`
  return { asunto, html }
}

async function registrar(fila: Record<string, unknown>) {
  const { error } = await sb.from("iso_desempeno_avisos_log").insert(fila)
  if (error) console.error("No se pudo registrar el envío:", error.message)
}

async function enviarAvisos({ origen, soloEvaluadorId }: { origen: "lunes" | "manual"; soloEvaluadorId?: string }) {
  faltaSecreto(["SMTP_USER", SMTP_USER], ["SMTP_PASSWORD", SMTP_PASSWORD], ["EVALUACIONES_LINK_SECRET", LINK_SECRET])
  const cfg = await leerConfig()
  if (cfg.modo === "apagado") return { ok: true, modo: cfg.modo, enviados: [], omitidos: [{ motivo: "Los avisos están apagados." }] }
  const prueba = cfg.modo === "prueba"
  const dePrueba = new Set<string>(cfg.evaluadores_prueba ?? [])

  let lista = await pendientesPorEvaluador(cfg.anio)
  if (prueba) lista = lista.filter((ev: any) => dePrueba.has(ev.id))
  if (soloEvaluadorId) lista = lista.filter((ev: any) => ev.id === soloEvaluadorId)

  // Avisos recientes, para no repetir (el cron puede correr dos veces; alguien puede apretar
  // "Enviar ahora" el mismo lunes). En modo prueba, el envío manual no se frena: es para probar.
  const { data: recientes } = await sb.from("iso_desempeno_avisos_log").select("evaluador_id")
    .eq("ok", true).gte("enviado_en", new Date(Date.now() - ENTRE_AVISOS_MS).toISOString())
  const yaAvisados = new Set((recientes ?? []).map((r: any) => r.evaluador_id))

  const enviados: any[] = [], omitidos: any[] = []
  for (const ev of lista) {
    if (!ev.email) { omitidos.push({ evaluador: ev.nombre, motivo: "No tiene email cargado." }); continue }
    if (!ev.total) { omitidos.push({ evaluador: ev.nombre, motivo: "No tiene evaluaciones pendientes." }); continue }
    if (yaAvisados.has(ev.id) && !(prueba && origen === "manual")) {
      omitidos.push({ evaluador: ev.nombre, motivo: "Ya recibió un aviso en las últimas 20 horas." }); continue
    }
    const copia = prueba ? [] : (cfg.emails_copia ?? []).filter((e: string) => e && e.toLowerCase() !== String(ev.email).toLowerCase())
    const link = `${PORTAL_URL}?t=${encodeURIComponent(await crearToken(ev.id))}`
    const { asunto, html } = armarMail(ev, cfg.anio, link, prueba)
    const base = { evaluador_id: ev.id, evaluador: ev.nombre, email: ev.email, copia: copia.join(", ") || null, pendientes: ev.total, modo: cfg.modo, origen }
    try {
      await enviarMail(ev.email, asunto, html, copia)
      await registrar({ ...base, ok: true })
      enviados.push({ evaluador: ev.nombre, email: ev.email, pendientes: ev.total, anual: ev.pendientes.length, periodoPrueba: ev.prueba.length, copia })
    } catch (e) {
      await registrar({ ...base, ok: false, error: String((e as Error).message || e).slice(0, 500) })
      omitidos.push({ evaluador: ev.nombre, motivo: `Falló el envío: ${String((e as Error).message || e)}` })
    }
  }
  return { ok: true, modo: cfg.modo, anio: cfg.anio, enviados, omitidos }
}

async function vistaPrevia(evaluadorId: string) {
  faltaSecreto(["EVALUACIONES_LINK_SECRET", LINK_SECRET])
  const cfg = await leerConfig()
  const ev = (await pendientesPorEvaluador(cfg.anio)).find((x: any) => x.id === evaluadorId)
  if (!ev) throw new Error("No se encontró ese evaluador (¿está activo?).")
  const prueba = cfg.modo !== "todos"
  const link = `${PORTAL_URL}?t=${encodeURIComponent(await crearToken(ev.id))}`
  const { asunto, html } = armarMail(ev, cfg.anio, link, prueba)
  const copia = prueba ? [] : (cfg.emails_copia ?? []).filter((e: string) => e && e.toLowerCase() !== String(ev.email || "").toLowerCase())
  return { ok: true, evaluador: ev.nombre, email: ev.email, copia, pendientes: ev.total, anual: ev.pendientes.length, periodoPrueba: ev.prueba.length, asunto, html }
}

// ── Cierre del año ──────────────────────────────────────────────────────────
async function feriados(): Promise<Set<string>> {
  const { data, error } = await sb.rpc("produccion_listar_feriados", {})
  if (error) { console.warn("Sin feriados:", error.message); return new Set() }
  return new Set((data ?? []).map((f: any) => String(f.fecha).slice(0, 10)))
}

async function situacionEmpresa(anio: number, empresa: string, fer: Set<string>) {
  const [{ data: cierre }, { data: ultimo }, { data: enero }] = await Promise.all([
    sb.from("iso_desempeno_cierres").select("*").eq("anio", anio).eq("empresa", empresa).maybeSingle(),
    sb.from("rrhh_horas_detalle").select("fecha").eq("empresa", empresa)
      .gte("fecha", `${anio}-12-01`).lte("fecha", `${anio}-12-31`).order("fecha", { ascending: false }).limit(1),
    sb.from("rrhh_horas_mensual").select("periodo").eq("empresa", empresa).gte("periodo", `${anio + 1}-01-01`).limit(1),
  ])
  const tangoHasta = ultimo?.[0]?.fecha ?? null
  const hayEnero = (enero ?? []).length > 0
  return {
    empresa, cierre: cierre ?? null, tangoHasta, ultimoDiaHabil: ultimoDiaHabilDiciembre(anio, fer),
    completo: anioCompletoEnTango(anio, tangoHasta, hayEnero, fer),
  }
}

async function estadoCierre() {
  const cfg = await leerConfig()
  const fer = await feriados()
  return { ok: true, anio: cfg.anio, empresas: await Promise.all(EMPRESAS.map(e => situacionEmpresa(cfg.anio, e, fer))) }
}

// Recalcula faltas, llegadas tarde, EPP (si sale de Higiene y Seguridad) y puntaje de todas las
// evaluaciones del año de una empresa con lo cargado ahora. Mismas consultas que el portal al
// abrir la evaluación.
async function recalcular(anio: number, empresa: string) {
  const desde = `${anio}-01-01`, hasta = `${anio}-12-01`
  const [evals, mensual, tardanzas, empleados, cfgFilas, cfgPuestoFilas, hys] = await Promise.all([
    todo(() => sb.from("iso_evaluaciones_desempeno").select("*").eq("anio", anio).eq("empresa", empresa).order("id")),
    todo(() => sb.from("rrhh_horas_mensual").select("legajo, dias_ausentes_nojust").eq("empresa", empresa).gte("periodo", desde).lte("periodo", hasta).order("id")),
    todo(() => sb.from("rrhh_tardanzas_salidas").select("legajo").eq("empresa", empresa).gte("periodo", desde).lte("periodo", hasta).in("tipo", ["tarde", "temprano"]).order("id")),
    todo(() => sb.from("empleados").select("legajo, empresa, desc_puesto").eq("empresa", empresa).order("id")),
    todo(() => sb.from("iso_desempeno_config").select("*").order("tipo")),
    todo(() => sb.from("iso_desempeno_config_puesto").select("*").order("desc_puesto")),
    // Si la vista de HyS no existe, el EPP queda como lo cargó el evaluador.
    todo(() => sb.from("v_hys_seguridad_mensual").select("legajo, anio, mes, promedio_general").eq("empresa", empresa).eq("anio", anio).order("mes"))
      .catch((e) => { console.warn("Sin datos de HyS:", e.message); return [] }),
  ])
  const ausencias = new Map<number, number>()
  mensual.forEach((f: any) => ausencias.set(Number(f.legajo), (ausencias.get(Number(f.legajo)) ?? 0) + (Number(f.dias_ausentes_nojust) || 0)))
  const llegadas = new Map<number, number>()
  tardanzas.forEach((f: any) => llegadas.set(Number(f.legajo), (llegadas.get(Number(f.legajo)) ?? 0) + 1))
  const puestoDe = new Map(empleados.map((e: any) => [Number(e.legajo), e.desc_puesto]))
  const porTipo = new Map(cfgFilas.map((f: any) => [f.tipo, f]))
  const cfgGlobal = {
    mensual: { ...CONFIG_DEFAULT.mensual, ...(porTipo.get("mensual") || {}) },
    quincenal: { ...CONFIG_DEFAULT.quincenal, ...(porTipo.get("quincenal") || {}) },
  }
  const cfgPuesto = new Map(cfgPuestoFilas.map((f: any) => [normPuesto(f.desc_puesto), f]))
  const hysDe = new Map<number, any[]>()
  hys.forEach((f: any) => { const l = Number(f.legajo); if (!hysDe.has(l)) hysDe.set(l, []); hysDe.get(l)!.push(f) })

  let n = 0
  for (const ev of evals) {
    const legajo = Number(ev.legajo)
    const cambios: Record<string, unknown> = {
      ausentismo_dias: ausencias.get(legajo) ?? 0,
      tardanzas_cant: llegadas.get(legajo) ?? 0,
      actualizado_en: new Date().toISOString(),
    }
    const cfg = resolverConfigPersona({ desc_puesto: puestoDe.get(legajo) }, ev.tipo, cfgGlobal, cfgPuesto)
    // EPP: si la persona tiene evaluaciones de HyS en el año, sale de ahí (igual que en el
    // formulario); si no, queda el nivel que cargó el evaluador.
    const seg = cfg.epp_max ? resumirHyS(hysDe.get(legajo) ?? [], `${anio}-01`, `${anio}-12`) : null
    if (seg) cambios.epp_nivel = seg.nivel
    if (ev.evaluacion_aptitudinal != null && ev.evaluacion_operativa != null) {
      const calc = calcularDesempeno({
        ausentismo_dias: cambios.ausentismo_dias, tardanzas_cant: cambios.tardanzas_cant,
        epp_nivel: seg ? seg.nivel : ev.epp_nivel, reprocesos_nivel: ev.reprocesos_nivel,
        evaluacion_aptitudinal: ev.evaluacion_aptitudinal, evaluacion_operativa: ev.evaluacion_operativa,
      }, cfg)
      cambios.puntaje = +calc.puntaje.toFixed(2)
      cambios.resultado = calc.resultado
    }
    const { error } = await sb.from("iso_evaluaciones_desempeno").update(cambios).eq("id", ev.id)
    if (error) throw new Error(`No se pudo recalcular la evaluación ${ev.id}: ${error.message}`)
    n++
  }
  return n
}

async function revisarCierre({ forzar, soloEmpresa, por }: { forzar: boolean; soloEmpresa?: string; por?: string }) {
  const cfg = await leerConfig()
  const anio = Number(cfg.anio)
  // Los años sin datos de Tango (2025) tienen faltas cargadas a mano: recalcularlos las borraría.
  if (anio < PRIMER_ANIO_CON_DATOS_TANGO) {
    return { ok: true, anio, empresas: [], omitido: `${anio} no tiene datos de Tango: no se recalcula ni se cierra.` }
  }
  // Forzar el cierre antes de que termine el año dejaría las evaluaciones con números parciales
  // y sin poder editarse desde el portal: solo se permite desde el 1/1 del año siguiente.
  const hoyAR = new Date(Date.now() - 3 * 60 * 60 * 1000).toISOString().slice(0, 10)
  if (forzar && hoyAR < `${anio + 1}-01-01`) {
    throw new Error(`Todavía no terminó ${anio}: el cierre se puede forzar a partir del 01/01/${anio + 1}.`)
  }
  const fer = await feriados()
  const resultado: any[] = []
  for (const empresa of EMPRESAS.filter(e => !soloEmpresa || e === soloEmpresa)) {
    const s = await situacionEmpresa(anio, empresa, fer)
    if (s.cierre) { resultado.push({ empresa, estado: "ya cerrado", cerrado_en: s.cierre.cerrado_en }); continue }
    if (!s.completo && !forzar) {
      resultado.push({ empresa, estado: "abierto", tangoHasta: s.tangoHasta, falta: `Tango cargado hasta ${fmtFecha(s.tangoHasta)}; se cierra al llegar al ${fmtFecha(s.ultimoDiaHabil)}.` })
      continue
    }
    const n = await recalcular(anio, empresa)
    const { error } = await sb.from("iso_desempeno_cierres").insert({
      anio, empresa, tango_hasta: s.tangoHasta, evaluaciones: n, cerrado_por: forzar ? (por || "Tablero") : "automático",
    })
    if (error) throw new Error(`No se pudo registrar el cierre de ${empresa}: ${error.message}`)
    resultado.push({ empresa, estado: "cerrado ahora", evaluaciones: n, tangoHasta: s.tangoHasta })
  }
  return { ok: true, anio, empresas: resultado }
}

// Lunes según la hora de Argentina (UTC-3, sin horario de verano).
const esLunesEnArgentina = () => new Date(Date.now() - 3 * 60 * 60 * 1000).getUTCDay() === 1

// ── Entrada ─────────────────────────────────────────────────────────────────
Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: CORS })
  if (req.method !== "POST") return json({ error: "Usar POST." }, 405)
  const action = new URL(req.url).searchParams.get("action")
  let body: any = {}
  try { body = await req.json() } catch { body = {} }

  try {
    if (action === "diario") {
      const cierre = await revisarCierre({ forzar: false })
      const avisos = esLunesEnArgentina() ? await enviarAvisos({ origen: "lunes" }) : { omitido: "Hoy no es lunes." }
      return json({ ok: true, cierre, avisos })
    }
    if (action === "enviar") return json(await enviarAvisos({ origen: "manual", soloEvaluadorId: body.evaluador_id || undefined }))
    if (action === "vista_previa") return json(await vistaPrevia(String(body.evaluador_id || "")))
    if (action === "estado_cierre") return json(await estadoCierre())
    if (action === "cerrar") {
      if (!EMPRESAS.includes(body.empresa)) return json({ error: "Empresa inválida." }, 400)
      return json(await revisarCierre({ forzar: true, soloEmpresa: body.empresa, por: String(body.usuario || "") }))
    }
    if (action === "portal_sesion") {
      const id = await evaluadorDesdeToken(body.token)
      if (!id) return json({ error: "El link venció o no es válido. Esperá el aviso del lunes o entrá con tu nombre y DNI." }, 401)
      const { data: ev } = await sb.from("iso_evaluadores").select("id, nombre, activo, legajo, empresa").eq("id", id).maybeSingle()
      if (!ev || !evaluadorVigente(ev, await empleadosDeBaja())) return json({ error: "Este evaluador ya no está activo." }, 403)
      return json({ ok: true, evaluador: { id: ev.id, nombre: ev.nombre } })
    }
    return json({ error: "Acción no reconocida." }, 400)
  } catch (e) {
    console.error(e)
    return json({ error: String((e as Error).message || e) }, 500)
  }
})
