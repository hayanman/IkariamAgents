# H1.5.5 · Catálogo de fuentes

Generado con [el ejemplo](../examples/sync.mjs) desde [las definiciones](../src/sources.mjs). Vistas comprobadas en una sesión de lectura de la interfaz española. La disponibilidad puede cambiar por cuenta y versión. Las columnas de indicios requieren contraste. Las vistas marcadas con † solo se usan si consta acceso.

| Vista | Alcance | Tipos con información visible | Indicios | Límites |
|---|---|---|---|---|
| Ciudad y cabecera | Ciudad | `city.id`, `city.name`, `city.plots`, `city.actions`, `building.type`, `building.level`, `resource.stock`, `population.total`, `population.free`, `fleet.free`, `fleet.total`, `world.clock`, `world.zone`, `world.version` | `gold.balance` | Identificar la ciudad por el selector y su enlace. El título puede seguir un contador de otra ciudad. Oro abreviado. |
| Ayuda del recurso en la cabecera | En la página | `resource.stock`, `resource.capacity`, `resource.production`, `wine.consumption` | — | Pasar el cursor. Verificar el material del recuadro. La tasa puede faltar. La capacidad se muestra en unidades. |
| Informe del imperio · un material † | Un material | `account.cities`, `city.id`, `city.name`, `resource.stock`, `resource.production`, `resource.workers`, `resource.workerLimit`, `wine.consumption`, `wine.displayedTime` | `site.level`, `movement.cargo` | Cubre las ciudades con fila. Solo vino muestra consumo. El tiempo hasta el límite no es capacidad. Separar carga y total. Una tasa puede faltar. |
| Informe · Todas las materias primas † | Imperio | — | `resource.stock` | Agrega materiales por ciudad. No permite desglosar saldos ni demostrar llegadas. |
| Palacio de la capital · Ciudades del imperio | Imperio | `account.government`, `island.name`, `island.location`, `island.luxury` | `city.name`, `city.island`, `building.level`, `account.cities` | Una fila por ciudad propia. El icono indica el recurso de la isla. Validar las identidades antes de asociar niveles. Los costes de ampliación no son existencias. |
| Informe · Ciudadanos † | Imperio | `population.total`, `population.limit`, `population.growth`, `population.satisfaction`, `population.free`, `population.priests`, `research.scientists`, `research.capacity` | `resource.workers` | Separar los ciudadanos libres del espacio disponible y los trabajadores de su límite. |
| Informe · Edificio † | Imperio | — | `building.type`, `building.level`, `building.finish` | Los niveles pueden estar sumados. Un contador no distingue obra activa y cola. Contrastar la parcela en la ciudad. |
| Flota mercante | Imperio | `fleet.free`, `fleet.total`, `movement.phase`, `movement.ships`, `movement.cargo` | `movement.origin`, `movement.destination`, `movement.loadingDue`, `movement.eta` | Una carga por fila y recurso, aunque se repita la etiqueta. No se verificó un identificador estable entre pantallas. |
| Puerto comercial | Ciudad | `port.rate`, `port.queue`, `building.cost`, `building.duration` | — | Distinguir velocidad individual y total. La oferta de mejora no indica una obra en marcha. |
| Depósito | Ciudad | `resource.protected`, `resource.stock` | `resource.capacity` | Separar total, protegido y expuesto. Si la capacidad está abreviada, comprobar la ayuda del recurso. |
| Taberna | Ciudad | `wine.consumption`, `wine.saved`, `population.growth` | `wine.serving` | Comprobar el gasto visible sin modificar el servicio. |
| Intendencia | Ciudad | `population.total`, `population.limit`, `population.free`, `population.satisfaction`, `population.corruption`, `city.actions`, `city.actionLimit`, `force.landLimit`, `force.seaLimit`, `gold.local`, `resource.production` | — | Solo tasas mostradas. Puede haber diferencias de redondeo entre vistas. |
| Balances | Imperio | `gold.income`, `gold.maintenance`, `gold.net`, `gold.local` | — | Distinguir los importes por ciudad del balance global. Conservar el neto mostrado. |
| Informe militar · Unidades † | Imperio | `force.present` | — | Unidades por ciudad y tipo. En marcha y costes tienen filas propias. |
| Informe militar · Barcos † | Imperio | `force.present` | — | Barcos de guerra por ciudad y tipo. No acreditan la disponibilidad de mercantes. |

## Cobertura respecto a H1.5.1

Se cuenta una vez cada tipo del [diccionario](variables.md). Una columna visible puede carecer de valor en algunas filas. La [guía](sincronizacion.md) detalla qué datos se incorporan a SQLite y cómo se decide la siguiente lectura.

### Con fuente directa · 49

`world.version`, `world.clock`, `world.zone`, `account.government`, `account.cities`, `island.name`, `island.location`, `island.luxury`, `city.id`, `city.name`, `city.plots`, `city.actions`, `city.actionLimit`, `building.type`, `building.level`, `building.duration`, `building.cost`, `resource.stock`, `resource.capacity`, `resource.protected`, `resource.production`, `resource.workers`, `resource.workerLimit`, `wine.consumption`, `wine.displayedTime`, `wine.saved`, `population.total`, `population.limit`, `population.free`, `population.growth`, `population.priests`, `population.satisfaction`, `population.corruption`, `gold.income`, `gold.maintenance`, `gold.net`, `gold.local`, `research.scientists`, `research.capacity`, `fleet.total`, `fleet.free`, `port.rate`, `port.queue`, `movement.ships`, `movement.phase`, `movement.cargo`, `force.present`, `force.landLimit`, `force.seaLimit`

### Solo indicios · 9

`site.level`, `city.island`, `building.finish`, `wine.serving`, `gold.balance`, `movement.origin`, `movement.destination`, `movement.loadingDue`, `movement.eta`

### Internos o derivados · 13

`policy.minimum`, `policy.export`, `plan.reserved`, `plan.ships`, `change.notice`, `change.scope`, `change.proof`, `change.cause`, `resource.available`, `resource.space`, `wine.net`, `wine.coverage`, `fleet.available`

### Pendientes de verificación · 113

`world.id`, `account.id`, `world.rules`, `account.name`, `account.vacation`, `account.capital`, `account.ambrosia`, `island.id`, `island.sites`, `island.towns`, `island.wonder`, `island.wonderLevel`, `island.faith`, `site.donated`, `site.finish`, `city.location`, `city.capital`, `building.active`, `building.offer`, `building.requirements`, `building.queued`, `building.position`, `resource.extraWorkers`, `population.mood`, `culture.exhibits`, `culture.capacity`, `culture.bonus`, `gold.science`, `gold.bonuses`, `research.points`, `research.rate`, `research.target`, `research.known`, `research.cost`, `research.requirements`, `fleet.purchased`, `fleet.loginBonus`, `fleet.bonusUntil`, `fleet.upgradeLevel`, `fleet.away`, `fleet.capacity`, `port.routes`, `port.blockade`, `movement.class`, `movement.departure`, `movement.duration`, `movement.receipt`, `movement.returnDue`, `movement.returned`, `trade.owner`, `trade.location`, `trade.side`, `trade.item`, `trade.price`, `trade.quantity`, `trade.expiry`, `trade.filled`, `force.available`, `force.offense`, `force.defense`, `force.occupation`, `force.training`, `force.finish`, `military.type`, `military.route`, `military.composition`, `military.arrival`, `military.threat`, `battle.phase`, `battle.morale`, `battle.losses`, `battle.loot`, `battle.next`, `player.name`, `player.alliance`, `player.points`, `player.status`, `treaty.type`, `treaty.partner`, `treaty.status`, `treaty.end`, `diplomacy.points`, `diplomacy.messages`, `spy.free`, `spy.away`, `spy.target`, `spy.end`, `spy.report`, `cult.level`, `cult.progress`, `cult.blessing`, `cult.ready`, `effect.type`, `effect.modifier`, `effect.end`, `task.condition`, `task.progress`, `task.reward`, `task.claimed`, `task.reset`, `favor.balance`, `favor.pending`, `inventory.count`, `inventory.expiry`, `piracy.points`, `piracy.crew`, `piracy.finish`, `barbarian.level`, `barbarian.ready`, `event.phase`, `event.progress`, `event.reward`, `event.end`
