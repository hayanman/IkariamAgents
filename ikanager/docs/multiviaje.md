# H1.5.9.4 · Planificador logístico multiviaje

**¿Cuándo estarán disponibles los materiales de una obra?** La simulación aplica la carga en origen y acredita la mercancía al llegar. Recibir bienes no consume tiempo ni ocupa el muelle de destino. Entre ciudades propias los mercantes quedan libres en ese mismo instante. Los transportes con otros jugadores mantienen ocupados los barcos hasta terminar la vuelta. Si falta un material, la obra queda sin fecha y se cuantifica el déficit.

## Probarlo sin conexión

Desde la raíz con Node 24, ejecutar el [ejemplo de una residencia](../examples/multi-trip.mjs) y las pruebas.

```sh
node ikanager/examples/multi-trip.mjs
node --test ikanager/tests/multi-trip.test.mjs ikanager/tests/trade*.test.mjs ikanager/tests/construction.test.mjs
```

En el ejemplo ficticio un barco admite 100 unidades. La residencia necesita importar 250 de madera y un lote militar requiere 100. El origen dispone de 200 y produce otras 500 por hora. La carga de 100 tarda un minuto y la ida dos. Las tres ciudades son propias y el destino recibe el material al llegar. Con la flota libre, el simulador puede esperar hasta reunir el siguiente lote de producción.

| Hora UTC de inicio de carga | En paz | Con guerra desde las 08:02 UTC |
|---|---|---|
| 08:00 | 100 para la obra | 100 para la obra. Ya están en camino al cambiar el modo. |
| 08:03 | 100 para la obra | 100 para el lote militar |
| 08:06 | 50 para la obra | Se espera a reunir la carga. |
| 08:12 | Se espera a reunir la carga. | 100 para la obra |
| 08:18 | 100 para el lote militar | 50 para la obra |
| **Materiales reunidos** | **08:08:30** | **08:20:30** |

## Preparar el escenario

Conservar la cuenta, el mapa de islas, las políticas, los proyectos y la [oferta del edificio](construccion.md) del escenario privado. Añadir `multiTrip` y sustituir las rutas de una sola salida por trayectos con tiempos en segundos. Este fragmento reproduce la configuración de transporte del segundo ensayo.

```json
{
  "horizonMinutes": 60,
  "mode": "peace",
  "fleet": {"availableShips": 1, "perShip": 100},
  "lanes": [
    {"from": "1", "to": "2", "open": true, "outboundSeconds": 120},
    {"from": "1", "to": "3", "open": true, "outboundSeconds": 120}
  ],
  "multiTrip": {
    "ports": {
      "1": {"loadPerMinute": 100}
    },
    "modeChanges": [{"atSeconds": 120, "mode": "war"}],
    "batchShips": 1,
    "productionStepSeconds": 1800
  }
}
```

```sh
node ikanager/bin/trade.mjs sesion 2026-02-02T08:00:00Z escenario.json
```

La [consulta de sesión](../src/trade-session.mjs) abre SQLite en modo de solo lectura. Sin `multiTrip` conserva la salida de [H1.5.9.3](comercio.md), incluidas las rutas con `minutes`. El horizonte de la copia vigente sigue limitado a 24 horas.

| Parámetro | Significado |
|---|---|
| `fleet` | [Lectura de mercantes y cambios durante el horizonte](reservas.md) o pareja fija para reproducir un escenario antiguo. Excluir regresos inciertos y contar una sola vez cada compromiso. |
| `lanes` | Una entrada por dirección, con ida positiva y acceso comprobado. Entre ciudades propias se omite la vuelta o se indica cero. `limit` limita las unidades por expedición. |
| `ports` | Velocidad conjunta de carga por minuto en cada origen. Solo hace falta declarar los puertos que cargan. `busyUntilSeconds` reserva un muelle de carga al inicio. Se admite el antiguo campo `unloadPerMinute` sin aplicarlo. |
| `modeChanges` | Instantes distintos dentro del horizonte en segundos desde el corte. Se puede alternar entre `peace` y `war`. |
| `batchShips` | Tamaño preferido del lote de nueva producción, expresado en mercantes. Por defecto uno. El primer excedente, la flota libre, el último pedido y el plazo pueden dar cargas menores. |
| `productionStepSeconds` | Intervalo de comprobación adicional de oportunidades de carga, por defecto 1.800 s. El cálculo de existencias conserva las fracciones entre eventos. |
| `routeBusySeconds` | Duración de ocupación desde la salida del horario comercial, por identificador de ruta. Una medición explícita tiene preferencia. En su ausencia se suman la carga y la ida si se conoce el trayecto. Sin datos se reserva hasta el final del horizonte. |

### Transportes con otros jugadores

La sesión SQLite trabaja con ciudades de la cuenta. El motor independiente `multiTripPlan` también admite un balance de simulación con ciudades de otros jugadores. Los dos extremos deben figurar en ese balance. La propiedad se indica por trayecto con `ownership`. El valor predeterminado es `own`. Para `external` hay que indicar un tiempo positivo de regreso, que puede diferir del de ida.

```json
{"from": "1", "to": "4", "open": true, "ownership": "external", "outboundSeconds": 120, "returnSeconds": 180}
```

Con un minuto de carga y entrega inmediata, la misma flota se puede reutilizar a los tres minutos en una ruta propia y a los seis en este trayecto externo. La mercancía llega en el minuto tres en ambos casos.

## Criterios de reparto

1. El [balance](../src/trade-balance.mjs) descuenta las reservas, la taberna y las aportaciones locales para cada proyecto. Se conserva la demanda pendiente del corte. Una ruta comercial programada retiene saldo, barcos y el muelle de carga incluso si se prevé que faltará material. Su destino queda protegido contra duplicados. Si faltan el horario o la conciliación de transportes se detienen los despachos.
2. En cada liberación de barcos o de muelles, revisión de producción y cambio de modo, el [simulador](../src/multi-trip.mjs) reconsidera lo pendiente. La prioridad efectiva desciende de 100 a 1. En guerra los pedidos militares reciben 100 y los civiles llegan a 99. Se desempata por puntuación inicial, vencimiento e identificadores. Una expedición que ya empezó a cargar mantiene su destino y su puntuación original.
3. Para el primer pedido viable se compara cuánto puede aportar cada trayecto. Se prefiere la mayor aportación a esa línea y después la entrega más temprana. Se combinan materiales de igual prioridad y plazo para el mismo par de ciudades. La carga se reduce si no cabe antes del límite de recepción o si la ocupación de los barcos se solaparía con otra reserva. Un pedido bloqueado permanece pendiente y el siguiente puede aprovechar la capacidad libre.
4. El [calendario](../src/voyage-calendar.mjs) reserva una flota común y un muelle por ciudad con su velocidad conjunta. Dos orígenes pueden cargar en paralelo. Las operaciones que comparten muelle se ordenan por reserva. La carga se redondea hacia arriba a segundos enteros. El muelle de origen queda libre al zarpar. Varias cargas pueden llegar a la vez. Al segundo exacto de liberación se puede empezar de nuevo. Con otros jugadores, la última entrega puede caber aunque la vuelta termine después del horizonte.
5. El [cálculo de oferta](../src/voyage-supply.mjs) descuenta la carga al comenzar y acredita la producción neta hasta el tope comprobado. Sin capacidad conocida en origen solo se repone el espacio vaciado hasta el saldo inicial. Si hay pagos locales o salidas protegidas de ese material, se limita al excedente inicial para evitar contabilizar dos veces su producción. En destino se exige capacidad verificada y se reservan también las cantidades en tránsito. Se conservan las fechas de caducidad de las lecturas.

## Interpretar el resultado

- `plan.voyages` presenta carga por material, barcos, líneas con prioridad, segundos desde el corte y fechas UTC. Los tiempos distinguen inicio de carga, salida, llegada y liberación de los barcos (`released`). Se conserva `dock` por compatibilidad. `arrive`, `dock` y `delivered` siempre coinciden. `minutes` redondea hacia arriba el tiempo hasta la entrega desde el corte.
- `plan.shipLoads` suma las veces que se usa cada mercante. Puede superar la flota física. `freeShips` indica el saldo libre al cierre. `holds` detalla las reservas de horario. `loadEnd` marca cuándo se libera el muelle de origen y `end` cuándo se libera la flota. `sources` permite contrastar lo cargado con la oferta inicial y la producción aprovechada.
- `plan.requests` conserva la cantidad solicitada, la propuesta, el saldo pendiente y los obstáculos encontrados. `minimumGap` es un mínimo de escasez dentro del modelo. Asigna a cada petición toda la oferta admisible hasta la última salida teórica, sin competencia, saturación ni restricciones de flota. La diferencia entre esa cota y el saldo pendiente depende del calendario y de los recursos compartidos.
- `construction[].readyAt` es la primera hora de acopio con el reparto calculado. El componente local mantiene la precisión de un minuto del balance. Si hay déficit, datos dudosos o pagos compartidos que impiden fechar el acopio se devuelve `null`. La duración de obra empieza tras el pago y se conserva por separado.

El método propone un calendario factible según las entradas. Las prioridades ordenan las solicitudes disponibles en cada decisión y el método no busca el óptimo global. Las estimaciones se deben actualizar al cambiar las tasas, los puertos, las órdenes, el acceso o la flota. Se modelan recursos, muelles y mercantes. La simulación no comprueba puntos de acción futuros ni inicia operaciones en el juego.

[H2.1](operaciones.md) permite identificar qué parte de cada necesidad cubre una expedición y detectar propuestas duplicadas al recuperar un intento interrumpido.
