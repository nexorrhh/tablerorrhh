// Casos fijos para data/desempeno-reglas.js (lo comparten el Tablero, el portal y la función
// evaluaciones-avisos).
import {
  ultimoDiaHabilDiciembre, anioCompletoEnTango, corresponde, calcularDesempeno, CONFIG_DEFAULT, normPuesto,
} from '../data/desempeno-reglas.js';

function igual(obtenido, esperado, que) {
  const a = JSON.stringify(obtenido), b = JSON.stringify(esperado);
  if (a !== b) throw new Error(`${que}: se esperaba ${b} y dio ${a}`);
}

const clasif = new Map([[normPuesto('Soldador'), 'quincenal'], [normPuesto('Administración'), 'mensual']]);

export const casos = [
  {
    nombre: 'Desempeño: último día hábil de diciembre (fin de semana y feriado)',
    fn() {
      igual(ultimoDiaHabilDiciembre(2026), '2026-12-31', '2026 termina jueves');
      igual(ultimoDiaHabilDiciembre(2027), '2027-12-31', '2027 termina viernes');
      igual(ultimoDiaHabilDiciembre(2028), '2028-12-29', '2028 termina domingo → viernes 29');
      igual(ultimoDiaHabilDiciembre(2026, new Set(['2026-12-31'])), '2026-12-30', 'si el 31 fuera feriado');
    },
  },
  {
    nombre: 'Desempeño: el año cierra cuando Tango llega al último día hábil (o ya hay enero)',
    fn() {
      igual(anioCompletoEnTango(2026, '2026-12-12', false), false, 'cargado hasta el 12');
      igual(anioCompletoEnTango(2026, null, false), false, 'sin diciembre');
      igual(anioCompletoEnTango(2026, '2026-12-31', false), true, 'cargado hasta el 31');
      igual(anioCompletoEnTango(2026, '2026-12-30', false, new Set(['2026-12-31'])), true, 'el 31 feriado');
      igual(anioCompletoEnTango(2026, '2026-12-23', true), true, 'ya se importó enero');
    },
  },
  {
    nombre: 'Desempeño: corresponde evaluación (antigüedad, tipo de puesto, exclusiones, reingreso)',
    fn() {
      const p = (o) => ({ legajo: 1, empresa: 'CIMOMET', activo: true, desc_puesto: 'Soldador', fecha_ingreso: '2025-06-01', creado_en: '2025-06-01T00:00:00Z', ...o });
      igual(corresponde(p(), 2026, clasif), true, 'más de un año al 31/12');
      igual(corresponde(p({ fecha_ingreso: '2026-03-01', creado_en: '2026-03-01T00:00:00Z' }), 2026, clasif), false, 'menos de un año');
      igual(corresponde(p({ fecha_ingreso: '2026-03-01', creado_en: '2025-01-10T00:00:00Z' }), 2026, clasif), true, 'reingreso');
      igual(corresponde(p({ desc_puesto: 'Sin clasificar' }), 2026, clasif), false, 'puesto sin clasificar');
      igual(corresponde(p({ desc_puesto: 'soldador ' }), 2026, clasif, null, new Set(['SOLDADOR'])), false, 'puesto excluido');
      igual(corresponde(p({ activo: false }), 2026, clasif), false, 'inactivo');
    },
  },
  {
    nombre: 'Desempeño: más faltas al cierre bajan el puntaje',
    fn() {
      const base = { tardanzas_cant: 0, epp_nivel: 100, reprocesos_nivel: 100, evaluacion_aptitudinal: 100, evaluacion_operativa: 100 };
      igual(+calcularDesempeno({ ...base, ausentismo_dias: 0 }, CONFIG_DEFAULT.quincenal).puntaje.toFixed(2), 90, 'sin faltas');
      igual(+calcularDesempeno({ ...base, ausentismo_dias: 2 }, CONFIG_DEFAULT.quincenal).puntaje.toFixed(2), 86, '2 faltas');
      igual(calcularDesempeno({ ...base, ausentismo_dias: 9, evaluacion_aptitudinal: 25, evaluacion_operativa: 25, epp_nivel: 0, reprocesos_nivel: 0 }, CONFIG_DEFAULT.quincenal).resultado, 'revision', 'resultado');
    },
  },
];
