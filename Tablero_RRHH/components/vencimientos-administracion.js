// Vencimientos → Administración: vista de solo lectura de la planilla de Google Sheets donde
// Administración lleva los vencimientos y los planes de pago de ARCA. Existe para que Dirección
// vea el estado (qué está vencido, qué viene, cuánto se pagó, cómo van los planes) sin pedir
// el archivo. La planilla manda: para corregir algo se corrige ahí y se vuelve a abrir esta vista.

import { planillaVencimientosConfig as cfg } from '../config/vencimientos-planilla.js';
import { leerPlanillaVencimientos } from '../data/planilla-vencimientos.js';
import { e, errHtml, fmtFecha } from './venc-comun.js';
import { MESES } from './util.js';

const pesos = n => '$' + Math.round(Number(n) || 0).toLocaleString('es-AR');
const isoLocal = d => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
const diasEntre = (desdeISO, hastaISO) => Math.round((new Date(hastaISO + 'T00:00:00') - new Date(desdeISO + 'T00:00:00')) / 86400000);

export async function renderizarVencimientosAdministracion(contenedor) {
  let datos = null;
  let filtroEmpresa = '';
  let verPagadosMes = false;

  await cargar();

  async function cargar() {
    contenedor.innerHTML = `<p class="plantel__cargando">Leyendo la planilla de Administración…</p>`;
    try {
      datos = await leerPlanillaVencimientos();
    } catch (err) {
      console.error(err);
      contenedor.innerHTML = errHtml(e(err.message)) +
        `<p class="venc__vacio"><a href="${cfg.urlAbrir}" target="_blank" rel="noopener">Abrir la planilla en Google Sheets ↗</a></p>`;
      return;
    }
    render();
  }

  // Estado de cada ítem a hoy. Las cuotas de ARCA tienen 2do vencimiento (con recargo): pasado
  // el 1ro todavía se pueden pagar hasta el 2do, por eso no se cuentan como "vencidas" aún.
  function estadoDe(x, hoy) {
    if (x.pagado) return { clave: 'pagado', importe: x.importe };
    if (!x.fecha || x.importe == null || x.importe === 0) return { clave: 'incompleto', importe: x.importe };
    if (x.fecha >= hoy) return { clave: 'pendiente', importe: x.importe };
    if (x.origen === 'cuota' && x.fecha2 && x.fecha2 >= hoy) return { clave: 'segundo', importe: x.importe2 ?? x.importe };
    return { clave: 'vencido', importe: x.importe };
  }

  function render() {
    const hoyD = new Date();
    const hoy = isoLocal(hoyD);
    const mesActual = hoy.slice(0, 7);
    const enSemana = isoLocal(new Date(hoyD.getFullYear(), hoyD.getMonth(), hoyD.getDate() + cfg.diasProximos));

    const delFiltro = x => !filtroEmpresa || x.empresa === filtroEmpresa;
    const items = [...datos.pagos, ...datos.cuotas].filter(delFiltro).map(x => ({ ...x, est: estadoDe(x, hoy) }));
    const impaga = x => x.est.clave === 'pendiente' || x.est.clave === 'segundo' || x.est.clave === 'vencido';

    const vencidos = items.filter(x => x.est.clave === 'vencido');
    const segundo  = items.filter(x => x.est.clave === 'segundo');
    const semana   = items.filter(x => x.est.clave === 'pendiente' && x.fecha <= enSemana);
    const restoMes = items.filter(x => x.est.clave === 'pendiente' && x.fecha > enSemana && x.fecha.slice(0, 7) === mesActual);
    const incompletos = datos.pagos.filter(delFiltro).map(x => ({ ...x, est: estadoDe(x, hoy) })).filter(x => x.est.clave === 'incompleto');
    const pagadosMes = items.filter(x => x.pagado && (x.fechaPago || x.fecha || '').slice(0, 7) === mesActual);
    const suma = l => l.reduce((s, x) => s + (Number(x.est.importe) || 0), 0);

    // Lista "para pagar": vencidos, en 2do vto, y todo lo impago de los próximos 60 días
    // (más allá queda en la proyección mensual, para no listar años de cuotas).
    const limiteLista = isoLocal(new Date(hoyD.getFullYear(), hoyD.getMonth(), hoyD.getDate() + 60));
    const paraPagar = items.filter(x => impaga(x) && (x.fecha < hoy || x.fecha <= limiteLista))
      .sort((a, b) => a.fecha.localeCompare(b.fecha) || a.concepto.localeCompare(b.concepto));

    // Proyección: lo impago por mes, desde el actual (lo vencido se suma al mes actual).
    const meses = Array.from({ length: cfg.mesesProyeccion }, (_, i) => isoLocal(new Date(hoyD.getFullYear(), hoyD.getMonth() + i, 1)).slice(0, 7));
    const proy = new Map(meses.map(m => [m, { venc: 0, cuotas: 0, n: 0 }]));
    items.filter(impaga).forEach(x => {
      const m = x.fecha < `${mesActual}-01` ? mesActual : x.fecha.slice(0, 7);
      const p = proy.get(m); if (!p) return;
      p[x.origen === 'cuota' ? 'cuotas' : 'venc'] += Number(x.est.importe) || 0; p.n++;
    });

    // Planes de ARCA: avance y saldo de cada uno.
    const planes = [...new Set(datos.cuotas.filter(delFiltro).map(c => c.plan))].map(plan => {
      const cs = datos.cuotas.filter(c => c.plan === plan).sort((a, b) => a.fecha.localeCompare(b.fecha));
      const imp = cs.filter(c => !c.pagado);
      return {
        plan, empresaLabel: cs[0].empresaLabel, total: cs.length, pagadas: cs.length - imp.length,
        saldo: imp.reduce((s, c) => s + (c.importe || 0), 0),
        atrasadas: imp.filter(c => estadoDe(c, hoy).clave === 'vencido').length,
        proxima: imp[0], ultima: cs[cs.length - 1],
      };
    }).filter(p => p.pagadas < p.total).sort((a, b) => a.empresaLabel.localeCompare(b.empresaLabel) || a.plan.localeCompare(b.plan));
    const saldoPlanes = planes.reduce((s, p) => s + p.saldo, 0);

    const tarjeta = (titulo, lista, mod, nota) => `
      <div class="venc-adm__kpi venc-adm__kpi--${mod}">
        <span class="venc-adm__kpi-titulo">${titulo}</span>
        <strong class="venc-adm__kpi-monto">${pesos(suma(lista))}</strong>
        <span class="venc-adm__kpi-nota">${nota ?? `${lista.length} pago${lista.length !== 1 ? 's' : ''}`}</span>
      </div>`;

    contenedor.innerHTML = `
      <div class="venc venc-adm">
        <div class="venc-adm__barra">
          <p class="venc__ayuda">Fuente: planilla de Administración en Google Sheets (solo lectura) · leída ${datos.leidoEn.toLocaleTimeString('es-AR', { hour: '2-digit', minute: '2-digit' })}</p>
          <div class="venc-adm__acciones">
            <select class="venc__input" id="adm-empresa" aria-label="Empresa">
              <option value="">Todas las empresas</option>
              ${Object.values(cfg.empresas).map(x => `<option value="${x.codigo}" ${filtroEmpresa === x.codigo ? 'selected' : ''}>${e(x.label)}</option>`).join('')}
            </select>
            <button class="venc__btn-sec" id="adm-actualizar">↻ Actualizar</button>
            <a class="venc__btn-sec" href="${cfg.urlAbrir}" target="_blank" rel="noopener">Abrir planilla ↗</a>
          </div>
        </div>

        <div class="venc-adm__kpis">
          ${tarjeta('Vencido sin pagar', vencidos, 'rojo')}
          ${segundo.length ? tarjeta('En 2do vencimiento (con recargo)', segundo, 'naranja', `${segundo.length} cuota${segundo.length !== 1 ? 's' : ''} de planes ARCA`) : ''}
          ${tarjeta(`Próximos ${cfg.diasProximos} días`, semana, 'naranja')}
          ${tarjeta(`Resto de ${MESES[hoyD.getMonth()].toLowerCase()}`, restoMes, 'azul')}
          ${tarjeta('Pagado este mes', pagadosMes, 'verde')}
          <div class="venc-adm__kpi venc-adm__kpi--gris">
            <span class="venc-adm__kpi-titulo">Planes ARCA · saldo</span>
            <strong class="venc-adm__kpi-monto">${pesos(saldoPlanes)}</strong>
            <span class="venc-adm__kpi-nota">${planes.length} plan${planes.length !== 1 ? 'es' : ''} en curso</span>
          </div>
        </div>
        ${incompletos.length ? `<p class="venc-adm__aviso">⚠️ ${incompletos.length} vencimiento${incompletos.length !== 1 ? 's' : ''} en la planilla sin importe o sin fecha: no suman en los totales (ver abajo).</p>` : ''}

        <section class="venc__seccion">
          <h3 class="venc__seccion-h">Para pagar · vencido y próximos 60 días</h3>
          ${paraPagar.length ? tabla(paraPagar, hoy) : `<p class="venc__vacio">No hay pagos pendientes en los próximos 60 días.</p>`}
        </section>

        <section class="venc__seccion">
          <h3 class="venc__seccion-h">Proyección de pagos pendientes por mes</h3>
          <div class="venc__tabla-wrap"><table class="venc__tabla venc-adm__proy">
            <thead><tr><th>Mes</th><th>Vencimientos</th><th>Planes ARCA</th><th>Total</th></tr></thead>
            <tbody>${meses.map((m, i) => { const p = proy.get(m); const [a, mm] = m.split('-').map(Number); return `
              <tr><td>${MESES[mm - 1]} ${a}${i === 0 ? ' <span class="venc__td-muted">(incluye lo vencido)</span>' : ''}</td>
                <td>${pesos(p.venc)}</td><td>${pesos(p.cuotas)}</td><td><strong>${pesos(p.venc + p.cuotas)}</strong></td></tr>`; }).join('')}
            </tbody>
          </table></div>
          <p class="venc__ayuda">Solo suma lo que tiene importe y fecha cargados en la planilla. Los vencimientos que se repiten todos los meses suman solo cuando Administración los carga.</p>
        </section>

        ${planes.length ? `
        <section class="venc__seccion">
          <h3 class="venc__seccion-h">Planes de pago ARCA en curso</h3>
          <div class="venc__tabla-wrap"><table class="venc__tabla venc-adm__planes">
            <thead><tr><th>Empresa</th><th>Plan</th><th>Avance</th><th>Próxima cuota</th><th>Saldo</th><th>Termina</th></tr></thead>
            <tbody>${planes.map(p => `
              <tr>
                <td class="venc__td-muted">${e(p.empresaLabel)}</td>
                <td class="venc__td-bold">${e(p.plan)}</td>
                <td><div class="venc-adm__avance" title="${p.pagadas} de ${p.total} cuotas marcadas como pagadas"><span style="width:${Math.round(p.pagadas / p.total * 100)}%"></span></div>
                  <span class="venc__td-muted">${p.pagadas}/${p.total}</span>
                  ${p.atrasadas ? ` <span class="venc__badge venc__badge--rojo">${p.atrasadas} atrasada${p.atrasadas !== 1 ? 's' : ''}</span>` : ''}</td>
                <td>${p.proxima ? `${fmtFecha(p.proxima.fecha)} · ${pesos(p.proxima.importe)}` : '—'}</td>
                <td><strong>${pesos(p.saldo)}</strong></td>
                <td class="venc__td-muted">${fmtFecha(p.ultima.fecha)}</td>
              </tr>`).join('')}
            </tbody>
          </table></div>
        </section>` : ''}

        ${incompletos.length ? `
        <section class="venc__seccion">
          <h3 class="venc__seccion-h">Sin completar en la planilla</h3>
          <div class="venc__tabla-wrap"><table class="venc__tabla">
            <thead><tr><th>Empresa</th><th>Tipo</th><th>Concepto</th><th>Forma de pago</th><th>Falta</th></tr></thead>
            <tbody>${incompletos.map(x => `
              <tr><td class="venc__td-muted">${e(x.empresaLabel)}</td><td class="venc__td-muted">${e(x.tipo)}</td><td class="venc__td-bold">${e(x.concepto)}</td>
                <td class="venc__td-muted">${e(x.formaPago) || '—'}</td>
                <td>${[!x.importe ? 'importe' : '', !x.fecha ? 'fecha' : ''].filter(Boolean).join(' y ')}</td></tr>`).join('')}
            </tbody>
          </table></div>
        </section>` : ''}

        <section class="venc__seccion">
          <button type="button" class="pres__btn-cancelar" id="adm-pagados">${verPagadosMes ? 'Ocultar' : 'Ver'} lo pagado este mes (${pagadosMes.length})</button>
          ${verPagadosMes ? (pagadosMes.length ? tabla([...pagadosMes].sort((a, b) => (a.fecha || '').localeCompare(b.fecha || '')), hoy) : `<p class="venc__vacio">Todavía no hay pagos marcados este mes.</p>`) : ''}
        </section>
      </div>`;

    contenedor.querySelector('#adm-empresa').addEventListener('change', ev => { filtroEmpresa = ev.target.value; render(); });
    contenedor.querySelector('#adm-actualizar').addEventListener('click', cargar);
    contenedor.querySelector('#adm-pagados').addEventListener('click', () => { verPagadosMes = !verPagadosMes; render(); });
  }

  function tabla(lista, hoy) {
    return `<div class="venc__tabla-wrap"><table class="venc__tabla venc-adm__tabla">
      <thead><tr><th>Vence</th><th>Empresa</th><th>Concepto</th><th>Forma de pago</th><th>Importe</th><th>Estado</th></tr></thead>
      <tbody>${lista.map(x => fila(x, hoy)).join('')}</tbody>
    </table></div>`;
  }

  function fila(x, hoy) {
    const d = x.fecha ? diasEntre(hoy, x.fecha) : null;
    const estado = {
      pagado:    `<span class="venc__badge venc__badge--verde">Pagado${x.fechaPago ? ' ' + fmtFecha(x.fechaPago) : ''}</span>`,
      vencido:   `<span class="venc__badge venc__badge--rojo">Vencido hace ${-d}d</span>`,
      segundo:   `<span class="venc__badge venc__badge--naranja" title="Pasó el 1er vencimiento; con recargo hasta el ${x.fecha2 ? fmtFecha(x.fecha2) : ''}">2do vto ${x.fecha2 ? fmtFecha(x.fecha2) : ''}</span>`,
      pendiente: d === 0 ? `<span class="venc__badge venc__badge--rojo">Vence hoy</span>` : `<span class="venc__badge ${d <= cfg.diasProximos ? 'venc__badge--naranja' : 'venc__badge--gris'}">En ${d}d</span>`,
      incompleto: `<span class="venc__badge venc__badge--gris">Completar</span>`,
    }[x.est.clave];
    const cls = x.est.clave === 'vencido' ? 'venc__fila--vencida' : (x.est.clave === 'segundo' || (x.est.clave === 'pendiente' && d <= cfg.diasProximos)) ? 'venc__fila--proxima' : '';
    return `<tr class="${cls}">
      <td>${x.fecha ? fmtFecha(x.fecha) : '—'}</td>
      <td class="venc__td-muted">${e(x.empresaLabel)}</td>
      <td><span class="venc-adm__tipo">${e(x.tipo)}</span> <span class="venc__td-bold">${e(x.concepto)}</span>
        ${x.observaciones ? `<div class="venc__ayuda">${e(x.observaciones)}</div>` : ''}</td>
      <td class="venc__td-muted">${e(x.formaPago) || '—'}</td>
      <td>${x.est.importe != null ? pesos(x.est.importe) : '—'}</td>
      <td>${estado}</td>
    </tr>`;
  }
}
