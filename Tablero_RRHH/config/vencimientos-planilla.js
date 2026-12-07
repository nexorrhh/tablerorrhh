// Vencimientos → Administración: el tablero LEE (no edita) la planilla de Google Sheets donde
// Administración lleva los vencimientos y los planes de pago, para que Dirección vea el estado
// sin pedir el archivo. Lo que se cambia en la planilla se ve acá al volver a abrir la pestaña.
//
// Requisito: la planilla tiene que estar compartida como "Cualquiera con el enlace puede ver".
// Las columnas se buscan por el TEXTO del encabezado (no por posición): se pueden mover o
// agregar columnas en la planilla sin romper nada, siempre que no se renombren estas.

export const planillaVencimientosConfig = {
  sheetId: '1qlNOvQYaqvaUNi0EvWslByn4LinZLOwW',
  // Link para abrir la planilla desde el tablero.
  urlAbrir: 'https://docs.google.com/spreadsheets/d/1qlNOvQYaqvaUNi0EvWslByn4LinZLOwW/edit',

  hojaVencimientos: {
    nombre: 'Vencimientos',
    columnas: {
      tipo: 'Tipo', empresa: 'Empresa', concepto: 'Concepto', formaPago: 'Forma de pago',
      importe: 'Importe ($)', vencimiento: 'Vencimiento', pagado: 'Pagado', fechaPago: 'Fecha de pago',
      observaciones: 'Observaciones',
    },
  },

  hojaCuotas: {
    nombre: 'Cuotas',
    columnas: {
      empresa: 'Empresa', plan: 'Plan', cuota: 'Cuota', importe: 'Total 1er vto ($)', vencimiento: 'Fecha 1er vto',
      importe2: 'Total 2do vto ($)', vencimiento2: 'Fecha 2do vto', pagado: 'Pagado', fechaPago: 'Fecha de pago',
    },
  },

  // Cómo aparece cada empresa en la planilla → código del tablero.
  empresas: {
    'CIMOMET S.A.':      { codigo: 'CIMOMET', label: 'Cimomet' },
    'CO.MO.ING. S.R.L.': { codigo: 'COMOING', label: 'Co.mo.ing' },
  },

  // Valores de la columna "Pagado" que cuentan como pagado.
  valoresPagado: ['sí', 'si', 'pagado', 'x'],

  // Tramos de la vista (días desde hoy).
  diasProximos: 7,
  mesesProyeccion: 6,
};
