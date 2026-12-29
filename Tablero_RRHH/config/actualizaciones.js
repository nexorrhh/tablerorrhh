// Registro de versiones del tablero (lo que se ve en "Actualizaciones", abajo del menú).
//
// CADA VEZ QUE SE SUBE UN CAMBIO: agregar una versión ARRIBA DE TODO (la primera es la actual).
//   version: número nuevo (la anterior + 0.1; un cambio grande puede pasar a la siguiente mayor).
//   fecha:   día en que se publica, 'AAAA-MM-DD'.
//   cambios: uno por cosa que cambió, contado para quien usa el tablero (qué puede hacer
//            ahora o qué se arregló), no cómo se programó. modulo = dónde se ve.
//
// Las versiones 1.1 a 1.8 se reconstruyeron del historial de publicaciones; lo anterior al
// 03/11/2026 no tiene detalle y quedó agrupado en la 1.0.

// Única persona que aprueba qué novedades se muestran (nombre tal como figura en Configuración →
// Usuarios). Los demás, aunque sean administradores, solo ven lo ya aprobado.
export const aprobadorActualizaciones = 'Angulo, Valentin Eduardo';

export const actualizaciones = [
  {
    version: '1.23',
    fecha: '2026-12-29',
    titulo: 'Capacitaciones: el plan anual con sus actas firmadas',
    cambios: [
      { modulo: 'Capacitaciones', texto: 'El Plan anual ahora tiene en cada capacitación sus actas firmadas: tocando el botón verde de la columna "Actas firmadas" se ve cada acta con la fecha, quién la dictó, la duración, la evaluación de la eficacia, quiénes firmaron y la foto del acta escaneada (se puede abrir en tamaño completo).' },
      { modulo: 'Capacitaciones', texto: 'Están cargadas las 48 actas de 2026 que relevó RRHH (41 de Higiene y Seguridad y 7 de ISO). Con ellas quedaron realizadas las capacitaciones de Higiene y Seguridad de abril a noviembre, Bienes de propiedad del cliente (febrero) y Solicitud de materiales (marzo), con la eficacia de Higiene y Seguridad en "Efectiva" (evaluación oral aprobada). Las capacitaciones que se dieron fuera del plan se agregaron al final, sin X y con el mes en verde: las 9 del relevamiento y la de Gestión de Compras y Tecnología (agosto).' },
      { modulo: 'Capacitaciones', texto: '"+ Acta" en cada fila carga una nueva: fecha, asistentes buscándolos en el plantel (o externos), eficacia y fotos. El mes del acta queda en verde solo.' },
      { modulo: 'Capacitaciones', texto: 'Botón "Por persona": cuántas capacitaciones y horas tiene cada uno en el año y, al tocarlo, sus actas con las fotos. Se puede sumar al plantel activo que no tiene ninguna.' },
    ],
  },
  {
    version: '1.22',
    fecha: '2026-12-29',
    titulo: 'Ficha individual: vacaciones y vacaciones trabajadas otra vez visibles',
    cambios: [
      { modulo: 'Horas y Presentismo', texto: 'Con el formato nuevo de Tango, los días completos de vacaciones ya no traen horas y no aparecían en el detalle diario de la ficha individual ni en Por persona. Ahora se muestran en turquesa como "Vacaciones", tomándolos de la ausencia que sí manda Tango y, para los quincenales a los que Tango no les manda nada ese día, de la planificación del módulo Vacaciones.' },
      { modulo: 'Horas y Presentismo', texto: 'Tango tampoco separa ya las vacaciones trabajadas en otro tipo de hora: ahora se reconocen por el concepto VACACION del parte en un día que la persona trabajó completo, y se muestran como "VT Vacaciones trabajadas". Para verlas en meses ya cargados hay que volver a subir el archivo de Tango de ese mes.' },
    ],
  },
  {
    version: '1.21',
    fecha: '2026-12-29',
    titulo: 'Horas por OT: horas sin OT esperadas y a revisar',
    cambios: [
      { modulo: 'Horas y Presentismo', texto: 'Horas por OT tiene una vista nueva, "Horas sin OT", que separa las horas sin OT de los quincenales en esperadas (Mantenimiento, Camión y Pañol, que por su tarea no cargan OT) y a revisar (el resto de los puestos). Para cada mes muestra cuántas son, y las que hay que revisar se abren por puesto, por tarea y por persona. La lista de puestos que no cargan OT es la misma del Panel de Producción y se edita desde ahí.' },
      { modulo: 'Horas y Presentismo', texto: 'La misma vista proyecta el mínimo de horas sin OT de este mes y los dos siguientes para Mantenimiento, Camión y Pañol, con la jornada y el ausentismo de la Proyección de horas, al lado de lo real de los últimos tres meses.' },
      { modulo: 'Horas y Presentismo', texto: 'Chequeo del día: ahora solo queda fuera Gerencia. RRHH, Ingeniería, Seguridad e Higiene y los responsables de Producción y de RRHH entran en el chequeo como el resto. Debajo de los totales se aclara sobre cuántas personas se arma el chequeo y a quiénes no se cuenta.' },
    ],
  },
  {
    version: '1.20',
    fecha: '2026-12-29',
    titulo: 'Permisos autorizados: más filtros',
    cambios: [
      { modulo: 'Permisos y solicitudes', texto: 'En Autorizados se puede buscar por nombre, legajo, lo que escribió el empleado o quién lo autorizó, y filtrar por puesto, por tipo de permiso y por rango de fechas. "Limpiar filtros" vuelve a mostrar todo.' },
    ],
  },
  {
    version: '1.19',
    fecha: '2026-12-29',
    titulo: 'Permisos: se ve lo que escribió el empleado',
    cambios: [
      { modulo: 'Permisos y solicitudes', texto: 'En Autorizados, la columna Observación muestra lo que escribió el empleado al pedir el permiso y, debajo, la observación de quien lo autorizó.' },
    ],
  },
  {
    version: '1.17',
    fecha: '2026-12-28',
    titulo: 'Desempeño solo de seguimiento y chequeo del día con registro',
    cambios: [
      { modulo: 'Horas y Presentismo', texto: 'Novedades → Chequeo del día: a quien no fichó se le marca si vino igual (con la hora), si faltó o si no le correspondía venir, y el chequeo se guarda por día para el informe de ausentismo. Si se vuelve a subir el archivo del mismo día, lo marcado se mantiene. Se guarda recién cuando todos los que no ficharon están marcados (y los que vinieron sin fichar tienen la hora).' },
      { modulo: 'Horas y Presentismo', texto: 'Chequeo del día: arriba se ve si el chequeo de hoy ya se cargó, y el historial de los últimos 15 días hábiles con los días sin cargar. Con "Ver" se abre el detalle de quiénes vinieron, quiénes faltaron, a quiénes no les correspondía y quiénes estaban de vacaciones.' },
      { modulo: 'Horas y Presentismo', texto: 'El chequeo del día toma las vacaciones de la planificación oficial: quien está de vacaciones no se espera ese día, y si fichó igual aparece en un recuadro "Para revisar".' },
      { modulo: 'Horas y Presentismo', texto: 'Novedades → Datos de Tango: "Vacaciones / viaje" ahora también cuenta a quienes están de vacaciones según la planificación oficial. A los quincenales Tango no les registra el día de vacaciones, así que antes no aparecían. Si la persona trabajó ese día, no se la cuenta.' },
      { modulo: 'Desempeño', texto: 'Desempeño quedó en una sola pantalla de seguimiento: desde el Tablero ya no se carga ninguna evaluación. Las carga cada evaluador desde el link personal que le llega por mail.' },
      { modulo: 'Desempeño', texto: 'Nuevo cuadro "Pendientes por evaluador" con cuántas evaluaciones anuales y de período de prueba le faltan a cada uno, y quién no tiene evaluador asignado. Las listas de pendientes muestran quién tiene que evaluar a cada persona.' },
      { modulo: 'Desempeño', texto: 'Cada evaluación ya cargada tiene su botón para descargar el informe en PDF.' },
      { modulo: 'Desempeño', texto: 'Quien está marcado con cambio de función (Configuración → Desempeño) ahora le aparece a su evaluador en el portal como "Período de prueba pendiente (cambio de función)" y ya no como evaluación anual. Los plazos, el presentismo y la puntualidad se cuentan desde la fecha del puesto nuevo.' },
      { modulo: 'Desempeño', texto: 'El aviso de los lunes y los indicadores de Desempeño también lo cuentan como período de prueba.' },
    ],
  },
  {
    version: '1.16',
    fecha: '2026-12-23',
    titulo: 'Sábados: historial de cada persona',
    cambios: [
      { modulo: 'Sábados', texto: 'En Resumen → Por persona, al tocar a alguien se abre su historial: los últimos 5 operativos, un resumen mes por mes con los días que vino y los que faltó, y la lista completa con la opción de ver solo las faltas.' },
    ],
  },
  {
    version: '1.15',
    fecha: '2026-12-23',
    titulo: 'Desempeño: faltas y llegadas tarde no cuentan para los responsables',
    cambios: [
      { modulo: 'Desempeño', texto: 'En los puestos de Responsable, el ausentismo y las llegadas tarde ya no cuentan para el puntaje de la evaluación anual. Se siguen mostrando, con la aclaración "No se tiene en cuenta en el puntaje de este puesto", en el Tablero, en el portal de evaluadores y en el informe PDF.' },
      { modulo: 'Desempeño', texto: 'En Configuración → Desempeño → Por puesto, ausentismo y llegadas tarde tienen la opción "No computa en el puntaje", para aplicarlo a cualquier puesto.' },
    ],
  },
  {
    version: '1.14',
    fecha: '2026-12-22',
    titulo: 'Nuevo módulo Capacitaciones: plan anual (F-42)',
    cambios: [
      { modulo: 'Capacitaciones', texto: 'Nuevo módulo Capacitaciones con el plan anual de capacitación y entrenamiento (F-42), igual que la planilla: una fila por capacitación, con X en los meses planificados y en verde los meses en que se realizó (se puede planificar en un mes y realizar en otro). Se marca tocando el mes.' },
      { modulo: 'Capacitaciones', texto: 'Cada capacitación tiene su eficacia (efectiva / no efectiva) y se le puede adjuntar el acta escaneada.' },
      { modulo: 'Capacitaciones', texto: 'Ya están cargados los planes 2025 y 2026 de las planillas, y el plan de cada año se puede imprimir con el formato del F-42.' },
    ],
  },
  {
    version: '1.13',
    fecha: '2026-12-18',
    titulo: 'Configuración avisa cuando un evaluador deja la empresa',
    cambios: [
      { modulo: 'Configuración', texto: 'El globito rojo de Configuración también cuenta a las personas cuyo evaluador fue dado de baja en Tango, y en Pendientes se ve quién era su evaluador.' },
      { modulo: 'Configuración', texto: 'Si hay un evaluador dado de baja, Configuración → Desempeño abre directo en "Evaluadores", que muestra un globito rojo con la cantidad.' },
    ],
  },
  {
    version: '1.12',
    fecha: '2026-12-18',
    titulo: 'Evaluadores que dejan la empresa',
    cambios: [
      { modulo: 'Desempeño', texto: 'Un evaluador que Tango da de baja deja de recibir el aviso de los lunes y ya no puede entrar al portal de evaluadores (ni con su link ni con nombre y DNI).' },
      { modulo: 'Configuración', texto: 'En Desempeño → Evaluadores aparece un aviso en rojo con los evaluadores dados de baja, los puestos que quedaron sin evaluador y cuántas personas hay en cada uno, con un botón para agregar un evaluador nuevo.' },
      { modulo: 'Configuración', texto: 'Los puestos de un evaluador dado de baja se pueden asignar directamente a otro evaluador: se le quitan solos a quien se fue, y las evaluaciones ya cargadas no se pierden.' },
    ],
  },
  {
    version: '1.11',
    fecha: '2026-12-17',
    titulo: 'El aviso de evaluaciones también recuerda los períodos de prueba',
    cambios: [
      { modulo: 'Desempeño', texto: 'El mail de los lunes ahora también lista a las personas con la evaluación de período de prueba pendiente, con la fecha en que vencen los 3 meses (en rojo si ya venció), además de las anuales.' },
      { modulo: 'Desempeño', texto: 'Una evaluación de período de prueba que no se cargó a tiempo ya no desaparece a los 180 días: sigue pendiente, marcada como vencida, hasta que se cargue (para quienes ingresaron desde el 01/01/2026), en el portal, en el mail, en Evaluaciones y en Indicadores.' },
      { modulo: 'Desempeño', texto: 'El mail trae un instructivo paso a paso de cómo completar las evaluaciones en el portal, con los mismos recuadros que se ven en pantalla.' },
      { modulo: 'Configuración', texto: 'En "Avisos por mail", la vista previa y el envío muestran cuántas evaluaciones pendientes son anuales y cuántas de período de prueba.' },
      { modulo: 'Desempeño', texto: 'Se arregló que, al elegir una opción en los desplegables de las evaluaciones (portal de evaluadores y Tablero), se abriera además la lista vieja del navegador.' },
    ],
  },
  {
    version: '1.10',
    fecha: '2026-12-17',
    titulo: 'Avisos de evaluaciones de desempeño por mail',
    cambios: [
      { modulo: 'Desempeño', texto: 'Cada lunes, cada evaluador recibe un mail con las personas que le faltan evaluar y un link personal que entra directo al portal, sin nombre ni DNI.' },
      { modulo: 'Desempeño', texto: 'Las evaluaciones del año se pueden ir cargando antes de fin de año: las faltas, llegadas tarde y el EPP de Higiene y Seguridad se actualizan solos y se muestran "hasta hoy".' },
      { modulo: 'Desempeño', texto: 'Cierre automático: cuando Tango tiene cargado diciembre completo, las evaluaciones se recalculan con los números finales del año y quedan cerradas en el portal.' },
      { modulo: 'Configuración', texto: 'Desempeño → Evaluadores → "Avisos por mail": modo apagado, prueba o todos, mails en copia, vista previa del mail de cada evaluador, envío en el momento, estado del cierre y últimos envíos.' },
    ],
  },
  {
    version: '1.9',
    fecha: '2026-12-07',
    titulo: 'Vencimientos de Administración, novedades en búsquedas y registro de versiones',
    cambios: [
      { modulo: 'General', texto: 'Nuevo apartado "Actualizaciones" abajo del menú, con el registro de todas las versiones del tablero.' },
      { modulo: 'General', texto: 'Las novedades se muestran recién cuando Valentín Angulo las aprueba: al entrar se le avisa qué cambió y elige qué ven todos.' },
      { modulo: 'General', texto: 'Ícono propio de RRHH en la pestaña del navegador y al agregar el tablero a la pantalla del celular.' },
      { modulo: 'Vencimientos', texto: 'Nueva pestaña "Administración": muestra en vivo la planilla de Google Sheets de Administración (vencido sin pagar, próximos 7 días, pagado en el mes, proyección por mes y avance de los planes de pago de ARCA).' },
      { modulo: 'Postulantes', texto: 'En el detalle de cada búsqueda: "Última novedad" y, en cada candidato, hace cuánto está en su estado; los que llevan 14 días o más sin cambios se marcan en naranja.' },
      { modulo: 'Postulantes', texto: 'Se registra la fecha exacta de cada cambio de estado de un candidato.' },
      { modulo: 'Vacaciones', texto: 'Cobertura: cada responsable pasa al grupo de su área (Ingeniería, Calidad, Mantenimiento, etc.) en lugar de un grupo "Responsables".' },
    ],
  },
  {
    version: '1.8',
    fecha: '2026-11-24',
    titulo: 'Datos personales en el plantel',
    cambios: [
      { modulo: 'Plantel', texto: 'El listado muestra DNI, CUIL, fecha de ingreso con antigüedad y cumpleaños con edad.' },
      { modulo: 'Plantel', texto: 'Búsqueda por legajo, DNI o CUIL, filtro "Cumplen este mes" y descarga a Excel de la lista visible.' },
    ],
  },
  {
    version: '1.7',
    fecha: '2026-11-16',
    titulo: 'Vacaciones: planificación oficial y días por persona',
    cambios: [
      { modulo: 'Vacaciones', texto: 'La planificación oficial solo contiene lo aprobado; aprobar un período en un escenario lo pasa a la oficial.' },
      { modulo: 'Vacaciones', texto: 'Cada persona muestra los días que le corresponden (ley + pendientes de años anteriores), los planificados y los que faltan.' },
      { modulo: 'Vacaciones', texto: 'Se corrigió el cálculo de antigüedad de la ley de contrato de trabajo.' },
    ],
  },
  {
    version: '1.6',
    fecha: '2026-11-13',
    titulo: 'Compatibilidad con el nuevo Tango',
    cambios: [
      { modulo: 'Horas y Presentismo', texto: 'La carga del Excel de Tango acepta el formato nuevo (horas en vez de minutos y columnas renombradas).' },
    ],
  },
  {
    version: '1.5',
    fecha: '2026-11-10',
    titulo: 'Proyección de horas',
    cambios: [
      { modulo: 'Horas y Presentismo', texto: 'Proyección de horas con jornada fija (44 h; Ingeniería 45 h), descontando vacaciones.' },
      { modulo: 'Vacaciones', texto: 'Horas mensuales en el Resumen y ficha mensual con los datos reales.' },
      { modulo: 'Vacaciones', texto: 'Lo gozado se toma del cruce con Tango; el Gantt permite pasar de un año a otro.' },
    ],
  },
  {
    version: '1.4',
    fecha: '2026-11-09',
    titulo: 'Módulo de Vacaciones y Configuración',
    cambios: [
      { modulo: 'Vacaciones', texto: 'Nuevo módulo: planificación con escenarios, saldos y cobertura de puestos.' },
      { modulo: 'Configuración', texto: 'Usuarios, módulos habilitados por persona, parametrización y pendientes.' },
      { modulo: 'General', texto: 'Menú lateral compacto: entra completo en pantalla.' },
    ],
  },
  {
    version: '1.3',
    fecha: '2026-11-05',
    titulo: 'Ausentismo y permisos',
    cambios: [
      { modulo: 'Horas y Presentismo', texto: 'Tarjetas de ausentismo y permisos con horas y cantidad.' },
      { modulo: 'Horas y Presentismo', texto: 'Observación del capataz visible en las órdenes de trabajo y carga del capataz por mes.' },
    ],
  },
  {
    version: '1.2',
    fecha: '2026-11-04',
    titulo: 'Mejoras técnicas',
    cambios: [
      { modulo: 'General', texto: 'Si una fuente de datos falla se muestra un aviso claro en lugar de quedar en blanco.' },
      { modulo: 'General', texto: 'Cálculos verificados con pruebas automáticas; cumpleaños navegables.' },
    ],
  },
  {
    version: '1.1',
    fecha: '2026-11-03',
    titulo: 'Horas trabajadas totales',
    cambios: [
      { modulo: 'Horas y Presentismo', texto: 'Total de horas con extras, desglose y cumplimiento de horas normales.' },
    ],
  },
  {
    version: '1.0',
    fecha: '2026-10-28',
    titulo: 'Versión base',
    cambios: [
      { modulo: 'General', texto: 'Primera versión registrada. Incluye los módulos que existían hasta esa fecha: Panel, Plantel, Permisos y solicitudes, Sábados y feriados, Postulantes y candidatos, Horas y Presentismo, Desempeño, Vencimientos y Autorización de Facturas.' },
    ],
  },
];
