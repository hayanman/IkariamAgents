# H1.5.9.3 · Exportación e importación

Para reutilizar la flota y simular cambios de prioridad durante el horizonte, consultar el [calendario multiviaje de H1.5.9.4](multiviaje.md). Esta guía describe el balance compartido y el modo de una sola salida.

Una ciudad tiene 240 de vino, consume 60/h y necesita cubrir las próximas ocho horas. Para ese plazo faltan **240**. Para mantener estable su inventario durante un día completo necesitaría **1.440 al día**. Confundir ambas cantidades llenaría depósitos antes de tiempo y ocuparía barcos que pueden servir a otros destinos.

## Reproducir el ejemplo

Desde la raíz del repositorio con Node 24, sin conexión con el juego.

```sh
node ikanager/examples/trade.mjs
node ikanager/examples/residence.mjs
node --test ikanager/tests/trade*.test.mjs ikanager/tests/construction.test.mjs
```

El [ejemplo ficticio](../examples/trade.mjs) tiene cuatro ciudades en tres islas. El horizonte es de ocho horas desde el corte, sin reserva adicional de taberna. Las tres propuestas caben en tres mercantes de 300 unidades.

| Origen | Destino | Carga | Cálculo |
|---|---|---|---|
| A | B | 240 de vino y 60 de madera | B necesita 480 de vino y tiene 240. La obra cuesta 70 de madera y B producirá 10 antes del plazo. |
| C | B | 60 de mármol | B y C comparten isla. B dispone de 20 y producirá 20 más antes de una obra de 100. El traslado desde C sigue siendo necesario. |
| A | D | 50 de madera | La ciudad de azufre tiene 30 y producirá 15 antes de reclutar por 95. Cubre el azufre localmente. |

Si el viaje de A a B tarda cinco horas, el vino se agota antes de la recepción. El plazo de cobertura se cuenta desde la consulta. Para cubrir ocho horas a partir de una llegada en dos horas habría que simular diez horas desde el corte.

## Quién puede pedir y quién puede ofrecer

| Motivo | Destinos admitidos | Materiales y cálculo |
|---|---|---|
| Taberna | Ciudades cuya especialidad es distinta de vino | Reposición calculada automáticamente a partir del servicio, plazo, reserva y stock utilizable. |
| Construcción | Todas las ciudades | Madera, vino, mármol, cristal y azufre. Solo la parte del coste pendiente que no se cubra localmente antes del plazo. |
| Unidades militares | Ciudades de vino o azufre | Madera o azufre. Se rechazan otros materiales o ciudades en vez de eliminar líneas en silencio. |
| Exportación | Productores con tasa positiva | Madera y especialidad de la isla. El saldo almacenado por sí solo no habilita reexportación. |

En una ciudad vinícola, el déficit de la taberna pide revisión del origen. Una obra sí puede solicitar vino allí. Dos ciudades de la misma isla conservan depósitos independientes. El balance de la isla suma ofertas y peticiones por separado. Su clave es el identificador de isla, nunca el nombre del recurso.

## Preparar el escenario privado

Las coordenadas, las políticas, los proyectos y los informes reales se guardan fuera del repositorio. La siguiente entrada ficticia supone que el perfil contiene dos ciudades. Para ejecutar la consulta real hay que indicar todas las ciudades de la [sesión vigente](persistencia.md).

```json
{
  "account": {"worldId": "test", "accountId": "user"},
  "islandByCity": {"1": "norte", "2": "sur"},
  "horizonMinutes": 480,
  "bufferMinutes": 60,
  "policies": {
    "1": {"floor": {"wine": 300}, "held": {"wood": 100}},
    "2": {"desiredWinePerHour": 60}
  },
  "jobs": [
    {"id": "obra-1", "cityId": "2", "kind": "construction", "costs": {"wood": 400, "marble": 320}, "dueMinutes": 240},
    {"id": "tropa-1", "cityId": "1", "kind": "military", "costs": {"wood": 200, "sulfur": 80}, "dueMinutes": 360}
  ],
  "fleet": {"availableShips": 3, "perShip": 300},
  "lanes": [
    {"from": "1", "to": "2", "minutes": 120, "open": true},
    {"from": "2", "to": "1", "minutes": 180, "open": true, "limit": 400}
  ]
}
```

```sh
node ikanager/bin/trade.mjs sesion 2026-02-02T08:00:00Z escenario.json
```

- La cuenta debe coincidir con la del perfil. La especialidad se deduce de los recursos de producción del perfil. Las ciudades de una misma isla deben compartir especialidad.
- El horizonte admite de 1 a 1.440 minutos. El valor predeterminado es un día y la reserva adicional de taberna es de una hora. En una consulta con datos anteriores al corte se puede acortar el horizonte para respetar su vigencia.
- `floor` protege un mínimo adicional y `held` recoge compromisos internos aún sin debitar. Excluir importes ya pagados, incorporados a un proyecto o retenidos por un horario. La reserva de taberna se suma al mínimo adicional.
- `jobs` permite introducir proyectos elegidos con su coste pendiente después de descuentos. Para un lote militar se introduce el total del lote. Un proyecto pagado deja de figurar. Los plazos indican minutos desde el corte.
- `upgrades` genera los proyectos desde el panel del edificio. Registrar cada objetivo una sola vez. Las claves de proyecto son únicas entre ambas listas. [El ejemplo de la residencia](construccion.md) explica el formato, las prioridades por material y cómo alternar entre paz y guerra.
- `lanes` representa trayectos concretos entre ciudades. La duración incluye la carga y el tiempo hasta disponer del material. `limit` es un máximo opcional para esa pareja. `fleet` recoge los barcos libres para la simulación, descontando compromisos previos. Si faltan rutas, flota, acceso o capacidad del destino, la necesidad sigue visible y se explica la parte pendiente.

## Cómo se hace el cálculo

1. **Reconstruir el corte.** [El lector](../src/trade-session.mjs) abre SQLite en modo de solo lectura y contrasta identidad, antigüedad, movimientos, horario y [santuario](santuario.md). Una recepción posterior a la apertura entra una vez. Una recepción ya incluida no se suma de nuevo. Los movimientos inciertos o las tasas incompatibles marcan la serie afectada para revisión.
2. **Proteger el servicio.** Se usa el mayor consumo entre el efectivo, el seleccionado y el solicitado. Un servicio interrumpido requiere comprobación. Se trabaja con el extremo bajo de la [banda de existencias](incertidumbre.md) para el saldo utilizable y con el alto para el espacio de llegada. Sin capacidad conocida, se conserva como máximo el saldo observado, se descuenta el consumo neto y se evita anticipar ganancias de producción.
3. **Liquidar los costes locales.** [El balance](../src/trade-balance.mjs) reserva primero para los proyectos de mayor prioridad. Simula el pago de cada uno en su fecha. La producción caduca al terminar su vigencia. Una obra libera espacio al gastarse los recursos. La producción perdida antes por depósito lleno no se recupera.
4. **Calcular la oferta.** Se limita la salida por el saldo libre inicial y por el menor margen que deja cada vencimiento. Se apartan las salidas automáticas del horizonte aunque su ejecución siga en duda. Una orden futura no produce un abono en destino. Si ya hay una ruta al destino para el mismo material, se requiere resolverla antes de proponer otra carga.
5. **Simular una salida conjunta.** [El reparto](../src/trade-plan.mjs) procesa las peticiones de 100 a 1, con preferencia militar absoluta en guerra. A igualdad de prioridad efectiva y original se atiende el plazo y después los identificadores. Prueba primero los trayectos más rápidos. Puede repartir un pedido entre orígenes y compartir barcos entre materiales de una misma pareja. Cada propuesta consume una vez el excedente, los barcos y el espacio de llegada. El reparto es determinista y puede dejar una solución global mejor sin explorar.

## Leer el resultado

| Campo | Qué responde |
|---|---|
| `balance.islands` | Oferta disponible e importación pendiente por isla y recurso. Una serie incompleta figura en `review`. |
| `balance.exports`, `balance.imports` | Origen de cada excedente y destino, motivo, prioridad, plazo y cantidad de cada petición. |
| `construction` | Para cada ampliación, coste, aportación local, importación, proveedores, carencias y tiempo estimable de acopio. |
| `balance.allocations`, `balance.reviews` | Parte local de cada proyecto y datos que requieren revisión. |
| `routes` | Comparación de la próxima salida con la demanda del horizonte y el ritmo diario de esa pareja. El máximo inmediato hipotético al sustituir una ruta no se reserva. |
| `plan` | Propuestas de una sola salida, solicitudes pendientes y motivos. Una línea propuesta no acredita la llegada ni habilita una obra. |
| `maintenance` | Alternativa de reposición diaria del vino a tasas constantes, sustituyendo el horario completo. A igual prioridad empieza por la menor autonomía y atribuye una sola vez el excedente diario de las productoras. Es un balance económico previo a comprobar los viajes. |

Los ritmos diarios no incluyen obras puntuales ni compromisos ajenos a la taberna. Las propuestas inmediatas y el rediseño diario son escenarios independientes. No se suman. El módulo no modifica saldos, horarios, reservas, edificios, unidades ni rutinas.
