# H1.5.1 · Diccionario de variables

Generado desde [el catálogo](../src/catalog.mjs) con [este programa](../examples/catalog.mjs). La [guía del subhito](../README.md#h151) explica cómo leerlo y probarlo.

Hay **184 definiciones en 14 áreas**. Cada fila describe un tipo. El saldo de cinco materiales en dos ciudades ocupa diez valores de un solo tipo.

Todas las claves incluyen mundo y cuenta. Se indican solo las dimensiones adicionales. Las fuentes y los motivos de revisión son propuestas para validar. Una definición tampoco garantiza que exista una lectura para la versión o el mundo actuales.

## Cómo cambia cada dato

| Clase | Tipos | Tratamiento previsto |
|---|---:|---|
| `identity` | 8 | Identidad · conservar la clave y comprobar el contexto al cambiar de entidad. |
| `setting` | 34 | Configuración · conservar el valor y su versión hasta que haya indicios de cambio. |
| `event` | 71 | Cambio por evento · actualizar con evidencia de la transición y conservar el hecho anterior. |
| `rate` | 12 | Tasa · aplicable solo mientras se mantengan las condiciones del tramo. |
| `balance` | 5 | Acumulación · estimar por tramos con tasas, límites y eventos pertinentes. |
| `deadline` | 20 | Plazo · anticipar cuándo revisar. El vencimiento por sí solo no prueba el resultado. |
| `external` | 28 | Externa · conservar la última lectura con su hora. Usar escenarios para el futuro. |
| `derived` | 6 | Derivada · recalcular desde las entradas disponibles, heredando sus dudas. |

## Áreas

- [Mundo y cuenta](#area-1) · 12
- [Islas y territorio](#area-2) · 12
- [Ciudad e infraestructura](#area-3) · 18
- [Producción y almacenes](#area-4) · 11
- [Población y cultura](#area-5) · 11
- [Tesoro y ciencia](#area-6) · 15
- [Flota y transporte](#area-7) · 25
- [Comercio y mercado](#area-8) · 8
- [Ejército y armada](#area-9) · 19
- [Diplomacia y espionaje](#area-10) · 15
- [Religión y efectos](#area-11) · 7
- [Misiones e inventario](#area-12) · 9
- [Piratería, bárbaros y eventos](#area-13) · 9
- [Decisiones y trazabilidad](#area-14) · 13

<a id="area-1"></a>

## Mundo y cuenta

| Variable y unidad | Clase | Clave adicional | Fuente prevista | Cuándo revisar |
|---|---|---|---|---|
| **Mundo** · `world.id` · id | identity | — | Perfil y ajustes | Cambio de mundo |
| **Cuenta** · `account.id` · id | identity | — | Perfil y ajustes | Cambio de sesión |
| **Versión del juego** · `world.version` · texto | setting | — | Perfil y ajustes | Actualización o cambio de interfaz |
| **Reglas y bonificaciones del mundo** · `world.rules` · reglas | setting | — | Perfil y ajustes | Cambio de versión o discrepancia |
| **Hora de referencia del juego** · `world.clock` · instante | event | — | Perfil y ajustes | Inicio de sesión o desfase de reloj |
| **Zona horaria** · `world.zone` · zona | setting | — | Perfil y ajustes | Cambio de servidor o desfase |
| **Nombre visible** · `account.name` · texto | setting | — | Perfil y ajustes | Cambio de alias |
| **Forma de gobierno** · `account.government` · estado | setting | — | Perfil y ajustes | Cambio de gobierno |
| **Modo vacaciones** · `account.vacation` · sí/no | event | — | Perfil y ajustes | Reanudación de actividad |
| **Ciudades de la cuenta** · `account.cities` · lista de id | event | — | Perfil y ajustes | Fundación, traslado o abandono |
| **Capital de la cuenta** · `account.capital` · id | event | — | Perfil y ajustes | Cambio de capital |
| **Ambrosía observada** · `account.ambrosia` · ambrosía | event | — | Perfil y ajustes | Abono o gasto |

<a id="area-2"></a>

## Islas y territorio

| Variable y unidad | Clase | Clave adicional | Fuente prevista | Cuándo revisar |
|---|---|---|---|---|
| **Isla** · `island.id` · id | identity | island | Mapa insular | Cambio de territorio |
| **Nombre de isla** · `island.name` · texto | setting | island | Mapa insular | Cambio de mapa |
| **Coordenadas de isla** · `island.location` · par x,y | setting | island | Mapa insular | Migración de mundo |
| **Recurso de lujo** · `island.luxury` · recurso | setting | island | Mapa insular | Cambio de isla o de reglas |
| **Emplazamientos libres** · `island.sites` · plazas | external | island | Mapa insular | Antes de planificar una colonia |
| **Ciudades y propietarios visibles** · `island.towns` · lista de id | external | island | Mapa insular | Cambio territorial o de vecino |
| **Maravilla de la isla** · `island.wonder` · tipo | setting | island | Mapa insular | Cambio territorial |
| **Nivel de maravilla** · `island.wonderLevel` · nivel | external | island | Mapa insular | Mejora colectiva |
| **Fe insular** · `island.faith` · % | external | island | Mapa insular | Uso de milagro o cambio de sacerdotes |
| **Nivel de la explotación** · `site.level` · nivel | external | island, resource | Explotación insular | Ampliación insular |
| **Contribuciones a la mejora** · `site.donated` · unidades | external | island, resource | Explotación insular | Donación o mejora |
| **Fin anunciado de mejora** · `site.finish` · instante | deadline | island, resource | Explotación insular | Alcanzar el plazo o cambio de obra |

<a id="area-3"></a>

## Ciudad e infraestructura

| Variable y unidad | Clase | Clave adicional | Fuente prevista | Cuándo revisar |
|---|---|---|---|---|
| **Ciudad** · `city.id` · id | identity | city | Vista de ciudad | Cambio de ciudad |
| **Nombre visible de ciudad** · `city.name` · texto | setting | city | Vista de ciudad | Renombrado |
| **Isla de la ciudad** · `city.island` · id | setting | city | Vista de ciudad | Traslado de ciudad |
| **Coordenadas de ciudad** · `city.location` · par x,y | setting | city | Vista de ciudad | Traslado de ciudad |
| **Indicador de capital** · `city.capital` · sí/no | event | city | Vista de ciudad | Cambio de capital |
| **Parcelas y ocupación** · `city.plots` · lista de parcelas | event | city | Vista de ciudad | Nueva obra o demolición |
| **Puntos de acción libres** · `city.actions` · puntos | event | city | Vista de ciudad | Movimiento o regreso |
| **Límite de puntos de acción** · `city.actionLimit` · puntos | setting | city | Vista de ciudad | Mejora o efecto |
| **Edificio de la parcela** · `building.type` · tipo | event | city, plot | Parcela y panel del edificio | Construcción o demolición |
| **Nivel terminado** · `building.level` · nivel | event | city, plot | Parcela y panel del edificio | Finalización comprobada o demolición |
| **Nivel en construcción** · `building.active` · nivel | event | city, plot | Parcela y panel del edificio | Inicio, fin o cancelación |
| **Fin anunciado de obra** · `building.finish` · instante | deadline | city, plot | Parcela y panel del edificio | Vencimiento, aceleración o cancelación |
| **Nivel ofrecido** · `building.offer` · nivel | event | city, plot | Parcela y panel del edificio | Cambio de requisitos o de nivel |
| **Requisitos de mejora** · `building.requirements` · lista de requisitos | setting | city, plot | Parcela y panel del edificio | Nueva oferta o versión |
| **Duración ofrecida** · `building.duration` · s | event | city, plot | Parcela y panel del edificio | Cambio de bonificación o de nivel |
| **Nivel en cola** · `building.queued` · nivel | event | city, plot, order | Cola de construcción | Cambio de cola o paso a obra activa |
| **Orden de ejecución** · `building.position` · posición | event | city, plot, order | Cola de construcción | Reordenación o cancelación |
| **Coste mostrado por material** · `building.cost` · unidades | event | city, plot, level, resource | Oferta de mejora | Cambio de nivel, descuento o requisito |

<a id="area-4"></a>

## Producción y almacenes

| Variable y unidad | Clase | Clave adicional | Fuente prevista | Cuándo revisar |
|---|---|---|---|---|
| **Saldo físico observado** · `resource.stock` · unidades | balance | city, resource | Panel de recursos | Gasto, llegada, saqueo o cambio de tasa |
| **Capacidad de almacenamiento** · `resource.capacity` · unidades | setting | city, resource | Panel de recursos | Edificio o efecto que altere la capacidad |
| **Cantidad protegida mostrada** · `resource.protected` · unidades | setting | city, resource | Panel de recursos | Cambio de almacén o bonificación |
| **Producción observada** · `resource.production` · unidades/h | rate | city, resource | Panel de recursos | Cambios de trabajadores, explotación o efectos |
| **Trabajadores asignados** · `resource.workers` · personas | event | city, resource | Panel de recursos | Reasignación o cambio de población |
| **Trabajadores adicionales** · `resource.extraWorkers` · personas | event | city, resource | Panel de recursos | Reasignación |
| **Límite ordinario** · `resource.workerLimit` · personas | setting | city, resource | Panel de recursos | Mejora insular o tecnológica |
| **Servicio de vino seleccionado** · `wine.serving` · nivel | setting | city | Taberna | Ajuste de taberna |
| **Consumo efectivo de vino** · `wine.consumption` · unidades/h | rate | city | Taberna | Ajuste de servicio, ahorro o agotamiento |
| **Autonomía mostrada en la taberna** · `wine.displayedTime` · duración o sin límite | deadline | city | Taberna | Cambio de servicio, consumo o vino |
| **Ahorro de vino mostrado** · `wine.saved` · unidades/h | rate | city | Taberna | Cambio de servicio o bonificación |

<a id="area-5"></a>

## Población y cultura

| Variable y unidad | Clase | Clave adicional | Fuente prevista | Cuándo revisar |
|---|---|---|---|---|
| **Población** · `population.total` · personas | balance | city | Intendencia y museo | Crecimiento, reclutamiento o colonización |
| **Capacidad de población** · `population.limit` · personas | setting | city | Intendencia y museo | Cambio de intendencia o efecto |
| **Ciudadanos libres** · `population.free` · personas | balance | city | Intendencia y museo | Empleo, reclutamiento o crecimiento |
| **Crecimiento mostrado** · `population.growth` · personas/h | rate | city | Intendencia y museo | Cambio de satisfacción o capacidad |
| **Sacerdotes** · `population.priests` · personas | event | city | Intendencia y museo | Reasignación |
| **Estado de ánimo** · `population.mood` · estado | event | city | Intendencia y museo | Cambio de satisfacción |
| **Satisfacción** · `population.satisfaction` · puntos | event | city | Intendencia y museo | Población, vino, corrupción o cultura |
| **Corrupción** · `population.corruption` · % | event | city | Intendencia y museo | Colonia, gobierno, palacio o residencia |
| **Bienes culturales expuestos** · `culture.exhibits` · bienes | event | city | Intendencia y museo | Redistribución o tratado |
| **Espacios culturales** · `culture.capacity` · plazas | setting | city | Intendencia y museo | Mejora de museo |
| **Bonificación cultural** · `culture.bonus` · puntos | event | city | Intendencia y museo | Cambio de museo o exposición |

<a id="area-6"></a>

## Tesoro y ciencia

| Variable y unidad | Clase | Clave adicional | Fuente prevista | Cuándo revisar |
|---|---|---|---|---|
| **Tesoro observado** · `gold.balance` · oro | balance | — | Balance financiero | Comercio, cambio de tasa o gasto |
| **Ingresos** · `gold.income` · oro/h | rate | — | Balance financiero | Población, gobierno o efectos |
| **Mantenimiento** · `gold.maintenance` · oro/h | rate | — | Balance financiero | Tropas, flotas o desplazamientos |
| **Gasto científico** · `gold.science` · oro/h | rate | — | Balance financiero | Cambio de personal o bonificación |
| **Otros ajustes de ingresos** · `gold.bonuses` · oro/h | rate | — | Balance financiero | Activación o fin del modificador |
| **Variación neta mostrada** · `gold.net` · oro/h | rate | — | Balance financiero | Cambio de ingresos o costes |
| **Ingreso local** · `gold.local` · oro/h | rate | city | Intendencia y academia | Cambio de población o trabajo |
| **Científicos asignados** · `research.scientists` · personas | event | city | Intendencia y academia | Reasignación |
| **Capacidad de la academia** · `research.capacity` · personas | setting | city | Intendencia y academia | Cambio de academia |
| **Puntos de investigación** · `research.points` · puntos | balance | — | Asesor de investigación | Investigación, experimento o cambio de tasa |
| **Producción científica** · `research.rate` · puntos/h | rate | — | Asesor de investigación | Científicos o bonificación |
| **Objetivo seleccionado** · `research.target` · id | event | — | Asesor de investigación | Selección o cambio de tecnología |
| **Tecnología y nivel conseguidos** · `research.known` · nivel | event | technology | Árbol de investigación | Investigación confirmada |
| **Coste de investigación** · `research.cost` · puntos | setting | technology | Árbol de investigación | Nivel o cambio de reglas |
| **Requisitos de investigación** · `research.requirements` · lista de id | setting | technology | Árbol de investigación | Versión o cambio de nivel |

<a id="area-7"></a>

## Flota y transporte

| Variable y unidad | Clase | Clave adicional | Fuente prevista | Cuándo revisar |
|---|---|---|---|---|
| **Mercantes comprados** · `fleet.purchased` · barcos | event | shipClass | Resumen de flota mercante | Compra o corrección confirmada |
| **Mercantes del bonus de conexión** · `fleet.loginBonus` · barcos | event | shipClass | Resumen de flota mercante | Nueva lectura o vencimiento |
| **Fin conocido del bonus de conexión** · `fleet.bonusUntil` · instante | deadline | shipClass | Resumen de flota mercante | Vencimiento o renovación |
| **Mejoras de carga por mercante** · `fleet.upgradeLevel` · nivel | setting | shipClass | Resumen de flota mercante | Mejora o corrección confirmada |
| **Flota de la clase** · `fleet.total` · barcos | event | shipClass | Resumen de flota mercante | Alta, baja o caducidad |
| **Barcos libres mostrados** · `fleet.free` · barcos | event | shipClass | Resumen de flota mercante | Carga, expedición o regreso |
| **Estacionados fuera** · `fleet.away` · barcos | event | shipClass | Resumen de flota mercante | Despliegue o retorno |
| **Carga por barco** · `fleet.capacity` · unidades/barco | setting | shipClass | Resumen de flota mercante | Clase, efecto o regla del mundo |
| **Rutas comerciales configuradas** · `port.routes` · lista de id | setting | city | Puerto comercial | Alta, desactivación o cambio de ruta |
| **Velocidad de carga mostrada** · `port.rate` · unidades/min | rate | city | Puerto comercial | Puerto, gobierno o bonificación |
| **Cola de carga** · `port.queue` · lista de id | event | city | Puerto comercial | Inicio, fin o cancelación de carga |
| **Bloqueo de puerto** · `port.blockade` · estado | external | city | Puerto comercial | Alerta o previsión de salida |
| **Ciudad de salida** · `movement.origin` · id | identity | movement | Movimientos y avisos | Identificación del movimiento |
| **Ciudad de destino** · `movement.destination` · id | event | movement | Movimientos y avisos | Desvío o cancelación |
| **Clase de transporte** · `movement.class` · tipo | event | movement | Movimientos y avisos | Identificación de flota |
| **Barcos asignados** · `movement.ships` · barcos | event | movement | Movimientos y avisos | Cambio de movimiento |
| **Fase observada** · `movement.phase` · estado | event | movement | Movimientos y avisos | Carga, viaje, entrega, retorno o cancelación |
| **Fin de carga anunciado** · `movement.loadingDue` · instante | deadline | movement | Movimientos y avisos | Cambio de cola o de velocidad |
| **Salida acreditada** · `movement.departure` · instante | event | movement | Movimientos y avisos | Evidencia de salida |
| **Duración mostrada del trayecto** · `movement.duration` · s | event | movement | Movimientos y avisos | Cambio de ruta, flota o efecto |
| **Llegada anunciada** · `movement.eta` · instante | deadline | movement | Movimientos y avisos | Cambio de ruta o plazo de recepción |
| **Recepción acreditada** · `movement.receipt` · instante | event | movement | Movimientos y avisos | Evidencia de recepción |
| **Regreso previsto** · `movement.returnDue` · instante | deadline | movement | Movimientos y avisos | Plazo o cambio de trayecto |
| **Regreso acreditado** · `movement.returned` · instante | event | movement | Movimientos y avisos | Evidencia del retorno |
| **Carga por material** · `movement.cargo` · unidades | event | movement, resource | Detalle de carga | Confirmación o corrección de carga |

<a id="area-8"></a>

## Comercio y mercado

| Variable y unidad | Clase | Clave adicional | Fuente prevista | Cuándo revisar |
|---|---|---|---|---|
| **Oferente** · `trade.owner` · id | identity | offer | Tienda y mercado | Cambio de oferta |
| **Ciudad del anuncio** · `trade.location` · id | external | offer | Tienda y mercado | Revisión de oferta |
| **Compra o venta** · `trade.side` · tipo | external | offer | Tienda y mercado | Cambio de anuncio |
| **Bien ofertado** · `trade.item` · id | external | offer | Tienda y mercado | Cambio de oferta |
| **Precio unitario** · `trade.price` · oro/unidad | external | offer | Tienda y mercado | Antes de valorar un intercambio |
| **Cantidad disponible** · `trade.quantity` · unidades | external | offer | Tienda y mercado | Operación o cambio de anuncio |
| **Vencimiento anunciado** · `trade.expiry` · instante | deadline | offer | Tienda y mercado | Plazo de oferta |
| **Cantidad ejecutada** · `trade.filled` · unidades | event | offer | Tienda y mercado | Informe o actualización de la operación |

<a id="area-9"></a>

## Ejército y armada

| Variable y unidad | Clase | Clave adicional | Fuente prevista | Cuándo revisar |
|---|---|---|---|---|
| **Unidades presentes** · `force.present` · unidades | event | city, owner, unit | Guarnición por propietario y clase | Despliegue, combate, llegada o reclutamiento |
| **Unidades disponibles** · `force.available` · unidades | event | city, owner, unit | Guarnición por propietario y clase | Cambio de misión o disponibilidad |
| **Mejora ofensiva** · `force.offense` · nivel | setting | city, owner, unit | Guarnición por propietario y clase | Taller o cambio de nivel |
| **Mejora defensiva** · `force.defense` · nivel | setting | city, owner, unit | Guarnición por propietario y clase | Taller o cambio de nivel |
| **Límite de guarnición terrestre** · `force.landLimit` · unidades | setting | city | Intendencia y control militar | Cambio de infraestructura |
| **Límite de guarnición naval** · `force.seaLimit` · unidades | setting | city | Intendencia y control militar | Cambio de infraestructura |
| **Ocupación de ciudad** · `force.occupation` · estado | external | city | Intendencia y control militar | Alerta o cambio de control |
| **Cantidad en formación** · `force.training` · unidades | event | city, order, unit | Cuartel y astillero | Alta, baja o cambio de cola |
| **Fin de formación anunciado** · `force.finish` · instante | deadline | city, order, unit | Cuartel y astillero | Vencimiento o cancelación |
| **Tipo de misión** · `military.type` · tipo | event | mission | Asesor militar | Orden o informe |
| **Origen y destino de la misión** · `military.route` · ruta | event | mission | Asesor militar | Retirada o cambio de misión |
| **Composición conocida** · `military.composition` · unidades por tipo | event | mission | Asesor militar | Combate, envío o informe |
| **Hora anunciada de llegada** · `military.arrival` · instante | deadline | mission | Asesor militar | Cambio de ruta o llegada prevista |
| **Amenaza entrante** · `military.threat` · estado | external | mission | Asesor militar | Alerta o límite de vigilancia |
| **Estado de la batalla** · `battle.phase` · estado | external | battle, side, round | Parte de batalla | Nuevo informe, refuerzos o retirada |
| **Moral visible** · `battle.morale` · % | external | battle, side, round | Parte de batalla | Siguiente ronda |
| **Bajas por tipo** · `battle.losses` · unidades por tipo | external | battle, side, round | Parte de batalla | Siguiente parte |
| **Botín registrado** · `battle.loot` · unidades por recurso | event | battle, side, round | Parte de batalla | Informe o entrega |
| **Próxima ronda anunciada** · `battle.next` · instante | deadline | battle, side, round | Parte de batalla | Vencimiento o fin de batalla |

<a id="area-10"></a>

## Diplomacia y espionaje

| Variable y unidad | Clase | Clave adicional | Fuente prevista | Cuándo revisar |
|---|---|---|---|---|
| **Alias público** · `player.name` · texto | external | player | Embajada y clasificación | Cambio de jugador o mapa |
| **Alianza visible** · `player.alliance` · id | external | player | Embajada y clasificación | Cambio de membresía |
| **Puntuación publicada** · `player.points` · puntos | external | player | Embajada y clasificación | Nueva clasificación |
| **Situación visible** · `player.status` · estado | external | player | Embajada y clasificación | Antes de usar la información |
| **Tipo de acuerdo** · `treaty.type` · tipo | event | agreement | Diplomacia | Nueva propuesta |
| **Contraparte** · `treaty.partner` · id | identity | agreement | Diplomacia | Nuevo acuerdo |
| **Estado del acuerdo** · `treaty.status` · estado | external | agreement | Diplomacia | Aceptación, ruptura o vencimiento |
| **Fin anunciado** · `treaty.end` · instante | deadline | agreement | Diplomacia | Vencimiento o cambio de condiciones |
| **Puntos diplomáticos disponibles** · `diplomacy.points` · puntos | event | — | Embajada | Acuerdo o cambio de embajada |
| **Avisos pendientes** · `diplomacy.messages` · avisos | external | — | Embajada | Nueva notificación o revisión |
| **Espías libres** · `spy.free` · personas | event | city | Escondite | Envío, formación o regreso |
| **Espías desplazados** · `spy.away` · personas | event | city | Escondite | Cambio de misión |
| **Objetivo de la misión** · `spy.target` · id | identity | mission | Informe de espionaje | Nueva misión |
| **Final anunciado** · `spy.end` · instante | deadline | mission | Informe de espionaje | Vencimiento de la misión |
| **Información de terceros observada** · `spy.report` · informe | external | mission | Informe de espionaje | Nuevo informe o uso posterior |

<a id="area-11"></a>

## Religión y efectos

| Variable y unidad | Clase | Clave adicional | Fuente prevista | Cuándo revisar |
|---|---|---|---|---|
| **Nivel de culto** · `cult.level` · nivel | event | city, deity | Templo y santuario | Mejora u ofrenda |
| **Progreso mostrado** · `cult.progress` · puntos | event | city, deity | Templo y santuario | Cambio de progreso |
| **Bendición vigente** · `cult.blessing` · estado | event | city, deity | Templo y santuario | Asignación o caducidad |
| **Próxima activación anunciada** · `cult.ready` · instante | deadline | city, deity | Templo y santuario | Vencimiento o cambio de efecto |
| **Milagro, objeto, evento o servicio** · `effect.type` · tipo | event | effect, target | Efectos activos | Nueva activación |
| **Modificador con su unidad** · `effect.modifier` · magnitud y unidad | setting | effect, target | Efectos activos | Cambio de nivel o efecto |
| **Vencimiento anunciado** · `effect.end` · instante | deadline | effect, target | Efectos activos | Caducidad o renovación |

<a id="area-12"></a>

## Misiones e inventario

| Variable y unidad | Clase | Clave adicional | Fuente prevista | Cuándo revisar |
|---|---|---|---|---|
| **Condición de misión** · `task.condition` · reglas | setting | cycle, mission | Lista de tareas | Nueva misión o reinicio |
| **Progreso visible** · `task.progress` · unidades de objetivo | event | cycle, mission | Lista de tareas | Acción relacionada o revisión |
| **Recompensa ofrecida** · `task.reward` · magnitud y unidad | event | cycle, mission | Lista de tareas | Cambio de misión |
| **Recompensa cobrada** · `task.claimed` · sí/no | event | cycle, mission | Lista de tareas | Confirmación de cobro |
| **Reinicio anunciado** · `task.reset` · instante | deadline | cycle, mission | Lista de tareas | Fin del ciclo |
| **Favor disponible** · `favor.balance` · favor | event | — | Resumen de tareas | Canje o ingreso |
| **Favor reclamable** · `favor.pending` · favor | event | — | Resumen de tareas | Misión, cobro o reinicio |
| **Cantidad de objetos** · `inventory.count` · objetos | event | item, batch | Inventario | Uso, compra, premio o caducidad |
| **Caducidad del lote** · `inventory.expiry` · instante | deadline | item, batch | Inventario | Vencimiento o consumo |

<a id="area-13"></a>

## Piratería, bárbaros y eventos

| Variable y unidad | Clase | Clave adicional | Fuente prevista | Cuándo revisar |
|---|---|---|---|---|
| **Puntos de captura** · `piracy.points` · puntos | external | — | Fortaleza pirata | Incursión o cambio de ciclo |
| **Fuerza de tripulación** · `piracy.crew` · puntos | event | — | Fortaleza pirata | Conversión o bonificación |
| **Fin anunciado de misión** · `piracy.finish` · instante | deadline | — | Fortaleza pirata | Vencimiento o cambio de objetivo |
| **Nivel del asentamiento** · `barbarian.level` · nivel | event | target | Objetivo del mundo | Informe de combate |
| **Próxima ventana anunciada** · `barbarian.ready` · instante | deadline | target | Objetivo del mundo | Fin de espera |
| **Fase de evento o jefe** · `event.phase` · estado | external | target | Objetivo del mundo | Cambio de fase o nueva visita |
| **Progreso colectivo visible** · `event.progress` · puntos | external | target | Objetivo del mundo | Actividad de terceros |
| **Recompensa disponible** · `event.reward` · magnitud y unidad | external | target | Objetivo del mundo | Resultado o cobro |
| **Fin anunciado del evento** · `event.end` · instante | deadline | target | Objetivo del mundo | Vencimiento o cambio de calendario |

<a id="area-14"></a>

## Decisiones y trazabilidad

| Variable y unidad | Clase | Clave adicional | Fuente prevista | Cuándo revisar |
|---|---|---|---|---|
| **Mínimo a conservar** · `policy.minimum` · unidades | setting | city, resource | Reglas del jugador | Cambio de objetivo o de ciudad |
| **Exportación permitida** · `policy.export` · sí/no | setting | city, resource | Reglas del jugador | Cambio de instrucciones |
| **Compromiso pendiente de reflejar** · `plan.reserved` · unidades | event | operation, city, resource | Registro interno | Reserva o evidencia de consumo o liberación |
| **Barcos comprometidos sin reflejar** · `plan.ships` · barcos | event | operation, shipClass | Registro interno | Reserva o conciliación |
| **Aviso de intervención** · `change.notice` · declaración | event | incident | Evidencia de cambio | Aviso del jugador o del sistema |
| **Alcance de la intervención** · `change.scope` · referencias | event | incident | Evidencia de cambio | Nueva información sobre campos afectados |
| **Evidencia vinculada** · `change.proof` · referencia | event | incident | Evidencia de cambio | Prueba nueva o contradicción |
| **Atribución y grado de respaldo** · `change.cause` · estado | derived | incident | Evidencia de cambio | Revisión de evidencia |
| **Saldo utilizable para planificar** · `resource.available` · unidades | derived | city, resource | Cálculo local | Cambio de saldo, reserva o mínimo |
| **Espacio físico libre** · `resource.space` · unidades | derived | city, resource | Cálculo local | Cambio de saldo o capacidad |
| **Variación neta del vino** · `wine.net` · unidades/h | derived | city | Cálculo local | Cambio de tasas |
| **Cobertura estimada por encima del mínimo** · `wine.coverage` · h | derived | city | Cálculo local | Nueva lectura, tasa, reserva o movimiento |
| **Barcos utilizables para planificar** · `fleet.available` · barcos | derived | shipClass | Cálculo local | Cambio en flota o reserva |

## Dependencias de cálculo

Las referencias señalan tipos que pueden influir. Para cada caso hay que seleccionar sus instancias por mundo, cuenta, recurso, ciudad, ruta y tiempo. Una entrada desconocida conserva su incertidumbre.

| Resultado | Entradas que revisar |
|---|---|
| `change.cause` | `change.notice`, `change.scope`, `change.proof` |
| `resource.available` | `resource.stock`, `plan.reserved`, `policy.minimum` |
| `resource.space` | `resource.capacity`, `resource.stock` |
| `wine.net` | `resource.production`, `wine.consumption` |
| `wine.coverage` | `resource.available`, `wine.net`, `resource.capacity`, `movement.origin`, `movement.destination`, `movement.cargo`, `movement.eta`, `movement.phase`, `movement.departure`, `movement.receipt` |
| `fleet.available` | `fleet.free`, `plan.ships` |
