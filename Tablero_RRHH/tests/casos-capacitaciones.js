// Casos fijos para la grilla del plan de capacitación (data/capacitaciones.js).
import { estadoMes, siguienteEstadoMes, resumenAnio } from '../data/capacitaciones.js';

function igual(obtenido, esperado, que) {
  const a = JSON.stringify(obtenido), b = JSON.stringify(esperado);
  if (a !== b) throw new Error(`${que}: se esperaba ${b} y dio ${a}`);
}

export const casos = [
  {
    nombre: 'Capacitaciones: tocar un mes recorre vacío → X → X en verde → verde → vacío',
    fn() {
      let f = { meses_plan: [], meses_real: [] };
      const toque = m => { f = { ...f, ...siguienteEstadoMes(f, m) }; return estadoMes(f, m); };
      igual([toque(3), toque(3), toque(3), toque(3)], ['plan', 'plan-real', 'real', ''], 'ciclo completo');
    },
  },
  {
    nombre: 'Capacitaciones: planificada en enero y realizada en febrero',
    fn() {
      let f = { meses_plan: [], meses_real: [] };
      f = { ...f, ...siguienteEstadoMes(f, 1) };                          // enero: X
      for (let i = 0; i < 3; i++) f = { ...f, ...siguienteEstadoMes(f, 2) }; // febrero: verde
      igual([estadoMes(f, 1), estadoMes(f, 2)], ['plan', 'real'], 'X en enero, verde en febrero');
      igual(resumenAnio([f, { meses_plan: [5], meses_real: [] }]), { total: 2, realizadas: 1 }, 'cuenta como realizada');
    },
  },
];
