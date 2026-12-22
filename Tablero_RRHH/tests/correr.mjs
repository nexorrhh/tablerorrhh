// Corre los casos de prueba desde la terminal: node tests/correr.mjs
import { casos as casosPresentismo } from './casos-presentismo.js';
import { casos as casosVacaciones } from './casos-vacaciones.js';
import { casos as casosProyeccion } from './casos-proyeccion.js';
import { casos as casosDesempeno } from './casos-desempeno.js';
import { casos as casosCapacitaciones } from './casos-capacitaciones.js';

const casos = [...casosPresentismo, ...casosVacaciones, ...casosProyeccion, ...casosDesempeno, ...casosCapacitaciones];
const resultados = casos.map(c => {
  try { c.fn(); return { nombre: c.nombre, ok: true }; }
  catch (e) { return { nombre: c.nombre, ok: false, error: e.message }; }
});
// Solo en Node: la Edge Function lleva una copia de las reglas (Supabase no la deja importar);
// si alguien cambia data/desempeno-reglas.js y no actualiza la copia, la función calcularía distinto.
{
  const { readFileSync } = await import('node:fs');
  const leer = p => readFileSync(new URL(p, import.meta.url), 'utf8').replace(/\r\n/g, '\n').trimEnd();
  const funcion = leer('../supabase/functions/evaluaciones-avisos/index.ts');
  const ok = funcion.includes(leer('../data/desempeno-reglas.js'));
  resultados.push({ nombre: 'La función evaluaciones-avisos tiene la copia actual de desempeno-reglas.js', ok,
    error: 'Pegar data/desempeno-reglas.js entre "INICIO/FIN COPIA DE REGLAS" en el index.ts de la función y volver a desplegarla.' });
}
resultados.forEach(r => console.log(`${r.ok ? 'OK   ' : 'FALLA'} ${r.nombre}${r.ok ? '' : '\n      ' + r.error}`));
const fallas = resultados.filter(r => !r.ok).length;
console.log(`\n${resultados.length - fallas}/${resultados.length} casos OK`);
process.exit(fallas ? 1 : 0);
