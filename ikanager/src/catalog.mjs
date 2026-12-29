// H1.5.1. Diccionario de tipos de dato. Sin saldos, credenciales ni código de acceso.
// Todas las claves se aíslan por mundo y cuenta. Una dimensión añade especificidad.
export const resources = Object.freeze(['wood', 'wine', 'marble', 'crystal', 'sulfur']);

export const regimes = Object.freeze({
  identity: 'Identidad · conservar la clave y comprobar el contexto al cambiar de entidad.',
  setting: 'Configuración · conservar el valor y su versión hasta que haya indicios de cambio.',
  event: 'Cambio por evento · actualizar con evidencia de la transición y conservar el hecho anterior.',
  rate: 'Tasa · aplicable solo mientras se mantengan las condiciones del tramo.',
  balance: 'Acumulación · estimar por tramos con tasas, límites y eventos pertinentes.',
  deadline: 'Plazo · anticipar cuándo revisar. El vencimiento por sí solo no prueba el resultado.',
  external: 'Externa · conservar la última lectura con su hora. Usar escenarios para el futuro.',
  derived: 'Derivada · recalcular desde las entradas disponibles, heredando sus dudas.'
});

const rows = [];
// Cada bloque comparte ámbito y fuente prevista. Las entradas son referencias de
// dependencia, no fórmulas ni instrucciones para leer otra pantalla.
function group(domain, source, dimensions, definitions) {
  const keys = Object.freeze(['world', 'account', ...dimensions]);
  for (const [id, label, unit, regime, review, inputs = []] of definitions) {
    rows.push(Object.freeze({ id, label, domain, source, keys, unit, regime, review,
      inputs: Object.freeze(inputs) }));
  }
}

const world = 'Mundo y cuenta';
group(world, 'Perfil y ajustes', [], [
  ['world.id', 'Mundo', 'id', 'identity', 'Cambio de mundo'],
  ['account.id', 'Cuenta', 'id', 'identity', 'Cambio de sesión'],
  ['world.version', 'Versión del juego', 'texto', 'setting', 'Actualización o cambio de interfaz'],
  ['world.rules', 'Reglas y bonificaciones del mundo', 'reglas', 'setting', 'Cambio de versión o discrepancia'],
  ['world.clock', 'Hora de referencia del juego', 'instante', 'event', 'Inicio de sesión o desfase de reloj'],
  ['world.zone', 'Zona horaria', 'zona', 'setting', 'Cambio de servidor o desfase'],
  ['account.name', 'Nombre visible', 'texto', 'setting', 'Cambio de alias'],
  ['account.government', 'Forma de gobierno', 'estado', 'setting', 'Cambio de gobierno'],
  ['account.vacation', 'Modo vacaciones', 'sí/no', 'event', 'Reanudación de actividad'],
  ['account.cities', 'Ciudades de la cuenta', 'lista de id', 'event', 'Fundación, traslado o abandono'],
  ['account.capital', 'Capital de la cuenta', 'id', 'event', 'Cambio de capital'],
  ['account.ambrosia', 'Ambrosía observada', 'ambrosía', 'event', 'Abono o gasto']
]);

const geography = 'Islas y territorio';
group(geography, 'Mapa insular', ['island'], [
  ['island.id', 'Isla', 'id', 'identity', 'Cambio de territorio'],
  ['island.name', 'Nombre de isla', 'texto', 'setting', 'Cambio de mapa'],
  ['island.location', 'Coordenadas de isla', 'par x,y', 'setting', 'Migración de mundo'],
  ['island.luxury', 'Recurso de lujo', 'recurso', 'setting', 'Cambio de isla o de reglas'],
  ['island.sites', 'Emplazamientos libres', 'plazas', 'external', 'Antes de planificar una colonia'],
  ['island.towns', 'Ciudades y propietarios visibles', 'lista de id', 'external', 'Cambio territorial o de vecino'],
  ['island.wonder', 'Maravilla de la isla', 'tipo', 'setting', 'Cambio territorial'],
  ['island.wonderLevel', 'Nivel de maravilla', 'nivel', 'external', 'Mejora colectiva'],
  ['island.faith', 'Fe insular', '%', 'external', 'Uso de milagro o cambio de sacerdotes']
]);
group(geography, 'Explotación insular', ['island', 'resource'], [
  ['site.level', 'Nivel de la explotación', 'nivel', 'external', 'Ampliación insular'],
  ['site.donated', 'Contribuciones a la mejora', 'unidades', 'external', 'Donación o mejora'],
  ['site.finish', 'Fin anunciado de mejora', 'instante', 'deadline', 'Alcanzar el plazo o cambio de obra']
]);

const city = 'Ciudad e infraestructura';
group(city, 'Vista de ciudad', ['city'], [
  ['city.id', 'Ciudad', 'id', 'identity', 'Cambio de ciudad'],
  ['city.name', 'Nombre visible de ciudad', 'texto', 'setting', 'Renombrado'],
  ['city.island', 'Isla de la ciudad', 'id', 'setting', 'Traslado de ciudad'],
  ['city.location', 'Coordenadas de ciudad', 'par x,y', 'setting', 'Traslado de ciudad'],
  ['city.capital', 'Indicador de capital', 'sí/no', 'event', 'Cambio de capital'],
  ['city.plots', 'Parcelas y ocupación', 'lista de parcelas', 'event', 'Nueva obra o demolición'],
  ['city.actions', 'Puntos de acción libres', 'puntos', 'event', 'Movimiento o regreso'],
  ['city.actionLimit', 'Límite de puntos de acción', 'puntos', 'setting', 'Mejora o efecto']
]);
group(city, 'Parcela y panel del edificio', ['city', 'plot'], [
  ['building.type', 'Edificio de la parcela', 'tipo', 'event', 'Construcción o demolición'],
  ['building.level', 'Nivel terminado', 'nivel', 'event', 'Finalización comprobada o demolición'],
  ['building.active', 'Nivel en construcción', 'nivel', 'event', 'Inicio, fin o cancelación'],
  ['building.finish', 'Fin anunciado de obra', 'instante', 'deadline', 'Vencimiento, aceleración o cancelación'],
  ['building.offer', 'Nivel ofrecido', 'nivel', 'event', 'Cambio de requisitos o de nivel'],
  ['building.requirements', 'Requisitos de mejora', 'lista de requisitos', 'setting', 'Nueva oferta o versión'],
  ['building.duration', 'Duración ofrecida', 's', 'event', 'Cambio de bonificación o de nivel']
]);
group(city, 'Cola de construcción', ['city', 'plot', 'order'], [
  ['building.queued', 'Nivel en cola', 'nivel', 'event', 'Cambio de cola o paso a obra activa'],
  ['building.position', 'Orden de ejecución', 'posición', 'event', 'Reordenación o cancelación']
]);
group(city, 'Oferta de mejora', ['city', 'plot', 'level', 'resource'], [
  ['building.cost', 'Coste mostrado por material', 'unidades', 'event', 'Cambio de nivel, descuento o requisito']
]);

const stocks = 'Producción y almacenes';
group(stocks, 'Panel de recursos', ['city', 'resource'], [
  ['resource.stock', 'Saldo físico observado', 'unidades', 'balance', 'Gasto, llegada, saqueo o cambio de tasa'],
  ['resource.capacity', 'Capacidad de almacenamiento', 'unidades', 'setting', 'Edificio o efecto que altere la capacidad'],
  ['resource.protected', 'Cantidad protegida mostrada', 'unidades', 'setting', 'Cambio de almacén o bonificación'],
  ['resource.production', 'Producción observada', 'unidades/h', 'rate', 'Cambios de trabajadores, explotación o efectos'],
  ['resource.workers', 'Trabajadores asignados', 'personas', 'event', 'Reasignación o cambio de población'],
  ['resource.extraWorkers', 'Trabajadores adicionales', 'personas', 'event', 'Reasignación'],
  ['resource.workerLimit', 'Límite ordinario', 'personas', 'setting', 'Mejora insular o tecnológica']
]);
group(stocks, 'Taberna', ['city'], [
  ['wine.serving', 'Servicio de vino seleccionado', 'nivel', 'setting', 'Ajuste de taberna'],
  ['wine.consumption', 'Consumo efectivo de vino', 'unidades/h', 'rate', 'Ajuste de servicio, ahorro o agotamiento'],
  ['wine.displayedTime', 'Autonomía mostrada en la taberna', 'duración o sin límite', 'deadline', 'Cambio de servicio, consumo o vino'],
  ['wine.saved', 'Ahorro de vino mostrado', 'unidades/h', 'rate', 'Cambio de servicio o bonificación']
]);

const citizens = 'Población y cultura';
group(citizens, 'Intendencia y museo', ['city'], [
  ['population.total', 'Población', 'personas', 'balance', 'Crecimiento, reclutamiento o colonización'],
  ['population.limit', 'Capacidad de población', 'personas', 'setting', 'Cambio de intendencia o efecto'],
  ['population.free', 'Ciudadanos libres', 'personas', 'balance', 'Empleo, reclutamiento o crecimiento'],
  ['population.growth', 'Crecimiento mostrado', 'personas/h', 'rate', 'Cambio de satisfacción o capacidad'],
  ['population.priests', 'Sacerdotes', 'personas', 'event', 'Reasignación'],
  ['population.mood', 'Estado de ánimo', 'estado', 'event', 'Cambio de satisfacción'],
  ['population.satisfaction', 'Satisfacción', 'puntos', 'event', 'Población, vino, corrupción o cultura'],
  ['population.corruption', 'Corrupción', '%', 'event', 'Colonia, gobierno, palacio o residencia'],
  ['culture.exhibits', 'Bienes culturales expuestos', 'bienes', 'event', 'Redistribución o tratado'],
  ['culture.capacity', 'Espacios culturales', 'plazas', 'setting', 'Mejora de museo'],
  ['culture.bonus', 'Bonificación cultural', 'puntos', 'event', 'Cambio de museo o exposición']
]);

const money = 'Tesoro y ciencia';
group(money, 'Balance financiero', [], [
  ['gold.balance', 'Tesoro observado', 'oro', 'balance', 'Comercio, cambio de tasa o gasto'],
  ['gold.income', 'Ingresos', 'oro/h', 'rate', 'Población, gobierno o efectos'],
  ['gold.maintenance', 'Mantenimiento', 'oro/h', 'rate', 'Tropas, flotas o desplazamientos'],
  ['gold.science', 'Gasto científico', 'oro/h', 'rate', 'Cambio de personal o bonificación'],
  ['gold.bonuses', 'Otros ajustes de ingresos', 'oro/h', 'rate', 'Activación o fin del modificador'],
  ['gold.net', 'Variación neta mostrada', 'oro/h', 'rate', 'Cambio de ingresos o costes']
]);
group(money, 'Intendencia y academia', ['city'], [
  ['gold.local', 'Ingreso local', 'oro/h', 'rate', 'Cambio de población o trabajo'],
  ['research.scientists', 'Científicos asignados', 'personas', 'event', 'Reasignación'],
  ['research.capacity', 'Capacidad de la academia', 'personas', 'setting', 'Cambio de academia']
]);
group(money, 'Asesor de investigación', [], [
  ['research.points', 'Puntos de investigación', 'puntos', 'balance', 'Investigación, experimento o cambio de tasa'],
  ['research.rate', 'Producción científica', 'puntos/h', 'rate', 'Científicos o bonificación'],
  ['research.target', 'Objetivo seleccionado', 'id', 'event', 'Selección o cambio de tecnología']
]);
group(money, 'Árbol de investigación', ['technology'], [
  ['research.known', 'Tecnología y nivel conseguidos', 'nivel', 'event', 'Investigación confirmada'],
  ['research.cost', 'Coste de investigación', 'puntos', 'setting', 'Nivel o cambio de reglas'],
  ['research.requirements', 'Requisitos de investigación', 'lista de id', 'setting', 'Versión o cambio de nivel']
]);

const logistics = 'Flota y transporte';
group(logistics, 'Resumen de flota mercante', ['shipClass'], [
  ['fleet.purchased', 'Mercantes comprados', 'barcos', 'event', 'Compra o corrección confirmada'],
  ['fleet.loginBonus', 'Mercantes del bonus de conexión', 'barcos', 'event', 'Nueva lectura o vencimiento'],
  ['fleet.bonusUntil', 'Fin conocido del bonus de conexión', 'instante', 'deadline', 'Vencimiento o renovación'],
  ['fleet.upgradeLevel', 'Mejoras de carga por mercante', 'nivel', 'setting', 'Mejora o corrección confirmada'],
  ['fleet.total', 'Flota de la clase', 'barcos', 'event', 'Alta, baja o caducidad'],
  ['fleet.free', 'Barcos libres mostrados', 'barcos', 'event', 'Carga, expedición o regreso'],
  ['fleet.away', 'Estacionados fuera', 'barcos', 'event', 'Despliegue o retorno'],
  ['fleet.capacity', 'Carga por barco', 'unidades/barco', 'setting', 'Clase, efecto o regla del mundo']
]);
group(logistics, 'Puerto comercial', ['city'], [
  ['port.routes', 'Rutas comerciales configuradas', 'lista de id', 'setting', 'Alta, desactivación o cambio de ruta'],
  ['port.rate', 'Velocidad de carga mostrada', 'unidades/min', 'rate', 'Puerto, gobierno o bonificación'],
  ['port.queue', 'Cola de carga', 'lista de id', 'event', 'Inicio, fin o cancelación de carga'],
  ['port.blockade', 'Bloqueo de puerto', 'estado', 'external', 'Alerta o previsión de salida']
]);
group(logistics, 'Movimientos y avisos', ['movement'], [
  ['movement.origin', 'Ciudad de salida', 'id', 'identity', 'Identificación del movimiento'],
  ['movement.destination', 'Ciudad de destino', 'id', 'event', 'Desvío o cancelación'],
  ['movement.class', 'Clase de transporte', 'tipo', 'event', 'Identificación de flota'],
  ['movement.ships', 'Barcos asignados', 'barcos', 'event', 'Cambio de movimiento'],
  ['movement.phase', 'Fase observada', 'estado', 'event', 'Carga, viaje, entrega, retorno o cancelación'],
  ['movement.loadingDue', 'Fin de carga anunciado', 'instante', 'deadline', 'Cambio de cola o de velocidad'],
  ['movement.departure', 'Salida acreditada', 'instante', 'event', 'Evidencia de salida'],
  ['movement.duration', 'Duración mostrada del trayecto', 's', 'event', 'Cambio de ruta, flota o efecto'],
  ['movement.eta', 'Llegada anunciada', 'instante', 'deadline', 'Cambio de ruta o plazo de recepción'],
  ['movement.receipt', 'Recepción acreditada', 'instante', 'event', 'Evidencia de recepción'],
  ['movement.returnDue', 'Regreso previsto', 'instante', 'deadline', 'Plazo o cambio de trayecto'],
  ['movement.returned', 'Regreso acreditado', 'instante', 'event', 'Evidencia del retorno']
]);
group(logistics, 'Detalle de carga', ['movement', 'resource'], [
  ['movement.cargo', 'Carga por material', 'unidades', 'event', 'Confirmación o corrección de carga']
]);

const trade = 'Comercio y mercado';
group(trade, 'Tienda y mercado', ['offer'], [
  ['trade.owner', 'Oferente', 'id', 'identity', 'Cambio de oferta'],
  ['trade.location', 'Ciudad del anuncio', 'id', 'external', 'Revisión de oferta'],
  ['trade.side', 'Compra o venta', 'tipo', 'external', 'Cambio de anuncio'],
  ['trade.item', 'Bien ofertado', 'id', 'external', 'Cambio de oferta'],
  ['trade.price', 'Precio unitario', 'oro/unidad', 'external', 'Antes de valorar un intercambio'],
  ['trade.quantity', 'Cantidad disponible', 'unidades', 'external', 'Operación o cambio de anuncio'],
  ['trade.expiry', 'Vencimiento anunciado', 'instante', 'deadline', 'Plazo de oferta'],
  ['trade.filled', 'Cantidad ejecutada', 'unidades', 'event', 'Informe o actualización de la operación']
]);
const forces = 'Ejército y armada';
group(forces, 'Guarnición por propietario y clase', ['city', 'owner', 'unit'], [
  ['force.present', 'Unidades presentes', 'unidades', 'event', 'Despliegue, combate, llegada o reclutamiento'],
  ['force.available', 'Unidades disponibles', 'unidades', 'event', 'Cambio de misión o disponibilidad'],
  ['force.offense', 'Mejora ofensiva', 'nivel', 'setting', 'Taller o cambio de nivel'],
  ['force.defense', 'Mejora defensiva', 'nivel', 'setting', 'Taller o cambio de nivel']
]);
group(forces, 'Intendencia y control militar', ['city'], [
  ['force.landLimit', 'Límite de guarnición terrestre', 'unidades', 'setting', 'Cambio de infraestructura'],
  ['force.seaLimit', 'Límite de guarnición naval', 'unidades', 'setting', 'Cambio de infraestructura'],
  ['force.occupation', 'Ocupación de ciudad', 'estado', 'external', 'Alerta o cambio de control']
]);
group(forces, 'Cuartel y astillero', ['city', 'order', 'unit'], [
  ['force.training', 'Cantidad en formación', 'unidades', 'event', 'Alta, baja o cambio de cola'],
  ['force.finish', 'Fin de formación anunciado', 'instante', 'deadline', 'Vencimiento o cancelación']
]);
group(forces, 'Asesor militar', ['mission'], [
  ['military.type', 'Tipo de misión', 'tipo', 'event', 'Orden o informe'],
  ['military.route', 'Origen y destino de la misión', 'ruta', 'event', 'Retirada o cambio de misión'],
  ['military.composition', 'Composición conocida', 'unidades por tipo', 'event', 'Combate, envío o informe'],
  ['military.arrival', 'Hora anunciada de llegada', 'instante', 'deadline', 'Cambio de ruta o llegada prevista'],
  ['military.threat', 'Amenaza entrante', 'estado', 'external', 'Alerta o límite de vigilancia']
]);
group(forces, 'Parte de batalla', ['battle', 'side', 'round'], [
  ['battle.phase', 'Estado de la batalla', 'estado', 'external', 'Nuevo informe, refuerzos o retirada'],
  ['battle.morale', 'Moral visible', '%', 'external', 'Siguiente ronda'],
  ['battle.losses', 'Bajas por tipo', 'unidades por tipo', 'external', 'Siguiente parte'],
  ['battle.loot', 'Botín registrado', 'unidades por recurso', 'event', 'Informe o entrega'],
  ['battle.next', 'Próxima ronda anunciada', 'instante', 'deadline', 'Vencimiento o fin de batalla']
]);

const diplomacy = 'Diplomacia y espionaje';
group(diplomacy, 'Embajada y clasificación', ['player'], [
  ['player.name', 'Alias público', 'texto', 'external', 'Cambio de jugador o mapa'],
  ['player.alliance', 'Alianza visible', 'id', 'external', 'Cambio de membresía'],
  ['player.points', 'Puntuación publicada', 'puntos', 'external', 'Nueva clasificación'],
  ['player.status', 'Situación visible', 'estado', 'external', 'Antes de usar la información']
]);
group(diplomacy, 'Diplomacia', ['agreement'], [
  ['treaty.type', 'Tipo de acuerdo', 'tipo', 'event', 'Nueva propuesta'],
  ['treaty.partner', 'Contraparte', 'id', 'identity', 'Nuevo acuerdo'],
  ['treaty.status', 'Estado del acuerdo', 'estado', 'external', 'Aceptación, ruptura o vencimiento'],
  ['treaty.end', 'Fin anunciado', 'instante', 'deadline', 'Vencimiento o cambio de condiciones']
]);
group(diplomacy, 'Embajada', [], [
  ['diplomacy.points', 'Puntos diplomáticos disponibles', 'puntos', 'event', 'Acuerdo o cambio de embajada'],
  ['diplomacy.messages', 'Avisos pendientes', 'avisos', 'external', 'Nueva notificación o revisión']
]);
group(diplomacy, 'Escondite', ['city'], [
  ['spy.free', 'Espías libres', 'personas', 'event', 'Envío, formación o regreso'],
  ['spy.away', 'Espías desplazados', 'personas', 'event', 'Cambio de misión']
]);
group(diplomacy, 'Informe de espionaje', ['mission'], [
  ['spy.target', 'Objetivo de la misión', 'id', 'identity', 'Nueva misión'],
  ['spy.end', 'Final anunciado', 'instante', 'deadline', 'Vencimiento de la misión'],
  ['spy.report', 'Información de terceros observada', 'informe', 'external', 'Nuevo informe o uso posterior']
]);

const bonuses = 'Religión y efectos';
group(bonuses, 'Templo y santuario', ['city', 'deity'], [
  ['cult.level', 'Nivel de culto', 'nivel', 'event', 'Mejora u ofrenda'],
  ['cult.progress', 'Progreso mostrado', 'puntos', 'event', 'Cambio de progreso'],
  ['cult.blessing', 'Bendición vigente', 'estado', 'event', 'Asignación o caducidad'],
  ['cult.ready', 'Próxima activación anunciada', 'instante', 'deadline', 'Vencimiento o cambio de efecto']
]);
group(bonuses, 'Efectos activos', ['effect', 'target'], [
  ['effect.type', 'Milagro, objeto, evento o servicio', 'tipo', 'event', 'Nueva activación'],
  ['effect.modifier', 'Modificador con su unidad', 'magnitud y unidad', 'setting', 'Cambio de nivel o efecto'],
  ['effect.end', 'Vencimiento anunciado', 'instante', 'deadline', 'Caducidad o renovación']
]);
const missions = 'Misiones e inventario';
group(missions, 'Lista de tareas', ['cycle', 'mission'], [
  ['task.condition', 'Condición de misión', 'reglas', 'setting', 'Nueva misión o reinicio'],
  ['task.progress', 'Progreso visible', 'unidades de objetivo', 'event', 'Acción relacionada o revisión'],
  ['task.reward', 'Recompensa ofrecida', 'magnitud y unidad', 'event', 'Cambio de misión'],
  ['task.claimed', 'Recompensa cobrada', 'sí/no', 'event', 'Confirmación de cobro'],
  ['task.reset', 'Reinicio anunciado', 'instante', 'deadline', 'Fin del ciclo']
]);
group(missions, 'Resumen de tareas', [], [
  ['favor.balance', 'Favor disponible', 'favor', 'event', 'Canje o ingreso'],
  ['favor.pending', 'Favor reclamable', 'favor', 'event', 'Misión, cobro o reinicio']
]);
group(missions, 'Inventario', ['item', 'batch'], [
  ['inventory.count', 'Cantidad de objetos', 'objetos', 'event', 'Uso, compra, premio o caducidad'],
  ['inventory.expiry', 'Caducidad del lote', 'instante', 'deadline', 'Vencimiento o consumo']
]);

const special = 'Piratería, bárbaros y eventos';
group(special, 'Fortaleza pirata', [], [
  ['piracy.points', 'Puntos de captura', 'puntos', 'external', 'Incursión o cambio de ciclo'],
  ['piracy.crew', 'Fuerza de tripulación', 'puntos', 'event', 'Conversión o bonificación'],
  ['piracy.finish', 'Fin anunciado de misión', 'instante', 'deadline', 'Vencimiento o cambio de objetivo']
]);
group(special, 'Objetivo del mundo', ['target'], [
  ['barbarian.level', 'Nivel del asentamiento', 'nivel', 'event', 'Informe de combate'],
  ['barbarian.ready', 'Próxima ventana anunciada', 'instante', 'deadline', 'Fin de espera'],
  ['event.phase', 'Fase de evento o jefe', 'estado', 'external', 'Cambio de fase o nueva visita'],
  ['event.progress', 'Progreso colectivo visible', 'puntos', 'external', 'Actividad de terceros'],
  ['event.reward', 'Recompensa disponible', 'magnitud y unidad', 'external', 'Resultado o cobro'],
  ['event.end', 'Fin anunciado del evento', 'instante', 'deadline', 'Vencimiento o cambio de calendario']
]);

const internal = 'Decisiones y trazabilidad';
group(internal, 'Reglas del jugador', ['city', 'resource'], [
  ['policy.minimum', 'Mínimo a conservar', 'unidades', 'setting', 'Cambio de objetivo o de ciudad'],
  ['policy.export', 'Exportación permitida', 'sí/no', 'setting', 'Cambio de instrucciones']
]);
group(internal, 'Registro interno', ['operation', 'city', 'resource'], [
  ['plan.reserved', 'Compromiso pendiente de reflejar', 'unidades', 'event', 'Reserva o evidencia de consumo o liberación']
]);
group(internal, 'Registro interno', ['operation', 'shipClass'], [
  ['plan.ships', 'Barcos comprometidos sin reflejar', 'barcos', 'event', 'Reserva o conciliación']
]);
group(internal, 'Evidencia de cambio', ['incident'], [
  ['change.notice', 'Aviso de intervención', 'declaración', 'event', 'Aviso del jugador o del sistema'],
  ['change.scope', 'Alcance de la intervención', 'referencias', 'event', 'Nueva información sobre campos afectados'],
  ['change.proof', 'Evidencia vinculada', 'referencia', 'event', 'Prueba nueva o contradicción'],
  ['change.cause', 'Atribución y grado de respaldo', 'estado', 'derived', 'Revisión de evidencia',
    ['change.notice', 'change.scope', 'change.proof']]
]);
group(internal, 'Cálculo local', ['city', 'resource'], [
  ['resource.available', 'Saldo utilizable para planificar', 'unidades', 'derived', 'Cambio de saldo, reserva o mínimo',
    ['resource.stock', 'plan.reserved', 'policy.minimum']],
  ['resource.space', 'Espacio físico libre', 'unidades', 'derived', 'Cambio de saldo o capacidad',
    ['resource.capacity', 'resource.stock']]
]);
group(internal, 'Cálculo local', ['city'], [
  ['wine.net', 'Variación neta del vino', 'unidades/h', 'derived', 'Cambio de tasas',
    ['resource.production', 'wine.consumption']],
  ['wine.coverage', 'Cobertura estimada por encima del mínimo', 'h', 'derived', 'Nueva lectura, tasa, reserva o movimiento',
    ['resource.available', 'wine.net', 'resource.capacity', 'movement.origin', 'movement.destination',
      'movement.cargo', 'movement.eta', 'movement.phase', 'movement.departure', 'movement.receipt']]
]);
group(internal, 'Cálculo local', ['shipClass'], [
  ['fleet.available', 'Barcos utilizables para planificar', 'barcos', 'derived', 'Cambio en flota o reserva',
    ['fleet.free', 'plan.ships']]
]);

export const catalog = Object.freeze(rows);
