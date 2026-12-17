// Supabase Edge Function: evaluaciones-avisos  (proyecto del TABLERO, no de Nexo RRHH)
//
// 1) Los lunes le manda a cada evaluador un mail con las personas que todavía tiene pendientes
//    de evaluar (evaluación anual de desempeño, F-84) y un link personal que entra directo al
//    portal de evaluadores, sin nombre ni DNI (igual que el link de Autorizaciones).
// 2) Todos los días revisa si Tango ya tiene diciembre completo para cada empresa: si es así,
//    recalcula faltas y llegadas tarde de las evaluaciones del año con los números definitivos y
//    deja el año cerrado (ya no se edita desde el portal).
//
// Las reglas (quién corresponde evaluar, fórmula del puntaje, cuándo diciembre está completo)
// NO están copiadas acá: se importan del mismo archivo que usa el Tablero, publicado en GitHub
// Pages. Supabase guarda una copia al desplegar: si se cambia data/desempeno-reglas.js, volver
// a desplegar esta función después de publicar el Tablero.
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
import {
  normPuesto, corresponde, calcularDesempeno, resolverConfigPersona, anioCompletoEnTango,
  ultimoDiaHabilDiciembre, resumirHyS, CONFIG_DEFAULT, PRIMER_ANIO_CON_DATOS_TANGO,
} from "https://nexorrhh.github.io/tablerorrhh/Tablero_RRHH/data/desempeno-reglas.js"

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

// Pendientes de cada evaluador activo: personas de sus puestos a las que les corresponde la
// evaluación anual del año y todavía no la tienen cargada. Mismo criterio que el portal.
async function pendientesPorEvaluador(anio: number) {
  const [evaluadores, puestos, empleados, clasif, excluidos, manual, hechas] = await Promise.all([
    todo(() => sb.from("iso_evaluadores").select("id, nombre, email, legajo, empresa").eq("activo", true).order("nombre")),
    todo(() => sb.from("iso_evaluadores_puestos").select("evaluador_id, desc_puesto").order("evaluador_id")),
    todo(() => sb.from("empleados").select("legajo, empresa, apellido_y_nombre, desc_puesto, activo, fecha_ingreso, creado_en").eq("activo", true).order("id")),
    todo(() => sb.from("rrhh_puestos_config").select("desc_puesto, tipo").order("desc_puesto")),
    todo(() => sb.from("iso_desempeno_puestos_excluidos").select("desc_puesto").order("desc_puesto")),
    todo(() => sb.from("iso_periodo_prueba_manual").select("legajo, empresa").order("legajo")),
    todo(() => sb.from("iso_evaluaciones_desempeno").select("legajo, empresa").eq("anio", anio).order("id")),
  ])
  const mapaClasif = new Map(clasif.map((f: any) => [normPuesto(f.desc_puesto), f.tipo]))
  const setExcluidos = new Set(excluidos.map((f: any) => normPuesto(f.desc_puesto)))
  const setManual = new Set(manual.map((f: any) => `${f.legajo}|${f.empresa}`))
  const setHechas = new Set(hechas.map((f: any) => clave(f.legajo, f.empresa)))

  return evaluadores.map((ev: any) => {
    const misPuestos = new Set(puestos.filter((p: any) => p.evaluador_id === ev.id).map((p: any) => normPuesto(p.desc_puesto)))
    const pendientes = empleados
      .filter((p: any) => misPuestos.has(normPuesto(p.desc_puesto)))
      .filter((p: any) => corresponde(p, anio, mapaClasif, setManual, setExcluidos))
      .filter((p: any) => !setHechas.has(clave(p.legajo, p.empresa)))
      .sort((a: any, b: any) => String(a.apellido_y_nombre).localeCompare(String(b.apellido_y_nombre)))
    return { ...ev, pendientes }
  })
}

// ── Mail ────────────────────────────────────────────────────────────────────
function armarMail(ev: any, anio: number, link: string, prueba: boolean) {
  const n = ev.pendientes.length
  const nombrePila = String(ev.nombre).split(",")[1]?.trim().split(/\s+/)[0] || ev.nombre
  const asunto = `Evaluaciones de desempeño ${anio} - Tenés ${n} pendiente${n === 1 ? "" : "s"}`
  const filas = ev.pendientes.map((p: any) =>
    `<li style="margin:4px 0"><strong>${esc(p.apellido_y_nombre)}</strong> <span style="color:#666">· ${esc(p.desc_puesto || "")}</span></li>`).join("")
  const avisoPrueba = prueba
    ? `<div style="margin:0 0 20px;padding:10px 14px;background:#fef3c7;border:1px solid #f59e0b;border-radius:8px;color:#92400e;font-size:13px">
         <strong>Prueba:</strong> por ahora este aviso solo te llega a vos. Cuando esté todo bien se habilita para todos los evaluadores.
       </div>`
    : ""
  const html = `<div style="font-family:Arial,sans-serif;max-width:560px;margin:0 auto;padding:32px">
    ${avisoPrueba}
    <h2 style="color:#1a1a2e;margin:0 0 16px">Evaluaciones de desempeño ${anio}</h2>
    <p>Hola ${esc(nombrePila)},</p>
    <p>Tenés <strong>${n} persona${n === 1 ? "" : "s"}</strong> pendiente${n === 1 ? "" : "s"} de evaluar:</p>
    <ul style="margin:16px 0;padding:14px 20px 14px 36px;background:#f9f8f6;border:1px solid #e5e1d8;border-radius:8px">${filas}</ul>
    <p>Ya podés ir cargando la evaluación <strong>aptitudinal</strong> y <strong>operativa</strong>. Las faltas y llegadas tarde
    se completan solas con lo que registra Tango y quedan definitivas cuando se cargue diciembre completo:
    ahí la evaluación se cierra con los números finales.</p>
    <p>La idea es tenerlas completas antes del <strong>31/12/${anio}</strong>.</p>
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
    if (!ev.pendientes.length) { omitidos.push({ evaluador: ev.nombre, motivo: "No tiene evaluaciones pendientes." }); continue }
    if (yaAvisados.has(ev.id) && !(prueba && origen === "manual")) {
      omitidos.push({ evaluador: ev.nombre, motivo: "Ya recibió un aviso en las últimas 20 horas." }); continue
    }
    const copia = prueba ? [] : (cfg.emails_copia ?? []).filter((e: string) => e && e.toLowerCase() !== String(ev.email).toLowerCase())
    const link = `${PORTAL_URL}?t=${encodeURIComponent(await crearToken(ev.id))}`
    const { asunto, html } = armarMail(ev, cfg.anio, link, prueba)
    const base = { evaluador_id: ev.id, evaluador: ev.nombre, email: ev.email, copia: copia.join(", ") || null, pendientes: ev.pendientes.length, modo: cfg.modo, origen }
    try {
      await enviarMail(ev.email, asunto, html, copia)
      await registrar({ ...base, ok: true })
      enviados.push({ evaluador: ev.nombre, email: ev.email, pendientes: ev.pendientes.length, copia })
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
  return { ok: true, evaluador: ev.nombre, email: ev.email, copia, pendientes: ev.pendientes.length, asunto, html }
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
      const { data: ev } = await sb.from("iso_evaluadores").select("id, nombre, activo").eq("id", id).maybeSingle()
      if (!ev || !ev.activo) return json({ error: "Este evaluador ya no está activo." }, 403)
      return json({ ok: true, evaluador: { id: ev.id, nombre: ev.nombre } })
    }
    return json({ error: "Acción no reconocida." }, 400)
  } catch (e) {
    console.error(e)
    return json({ error: String((e as Error).message || e) }, 500)
  }
})
