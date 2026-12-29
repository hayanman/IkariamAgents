# H1.5.9.3 · Necesidades de construcción y prioridades

El objetivo se elige una vez. Al recibir el presupuesto visible de la próxima ampliación, el [generador](../src/construction.mjs) obtiene los importes finales y el [balance](../src/trade-balance.mjs) calcula la parte que necesita importar cada ciudad. Cada recurso con déficit genera una línea identificable por proyecto y recurso. Una línea cubierta localmente queda en el informe de la obra.

## Prueba de la residencia del gobernador

Desde la raíz, con Node 24, se puede ejecutar [el ejemplo ficticio](../examples/residence.mjs) sin conexión.

```sh
node ikanager/examples/residence.mjs
node --test ikanager/tests/construction.test.mjs ikanager/tests/trade*.test.mjs
```

La residencia de B pasa del nivel 8 al 9. Necesita 130 de madera, dispone de 10 y producirá 20 en dos horas. El resto de los materiales se cubre en la ciudad, incluido el vino de la taberna. B pide 100 de madera. C necesita otras 100 para reclutar. El único mercante de A admite 100 y tarda 45 minutos hasta cualquiera de los dos destinos.

| Modo | Primer pedido | Carga propuesta | Qué queda pendiente |
|---|---|---|---|
| Paz | Obra de B, 60 | 100 de madera a B | C, 100 de madera. B aún espera hasta el minuto 120 para reunir la producción local. |
| Guerra | Tropas de C, 100 | 100 de madera a C | B, 100 de madera. La obra queda sin hora de acopio. |

## De la pantalla a la simulación

1. Comprobar la cuenta, la ciudad y la cola. Con la vista de ampliación ya cargada, `readVisibleUpgrade()` lee el reloj, el nombre de la ciudad, el edificio y el texto de `#buildingUpgrade`. Solo usa elementos visibles. No abre la página ni pulsa controles.
2. Añadir a esa lectura la cuenta y el identificador de ciudad verificados, la hora original de observación en UTC, la confirmación de renovación y el estado. `offered` requiere comprobar que la obra sigue pendiente de pago, sin iniciar y fuera de la cola. La hora de inspección de una pantalla conservada no renueva el presupuesto.
3. Añadir la intención a `upgrades` en el [escenario privado de comercio](comercio.md). El siguiente fragmento corresponde a una vista ficticia. El plazo expresa minutos de acopio desde el corte. El tiempo de construcción empieza después del pago.
4. Ejecutar `node ikanager/bin/trade.mjs sesion 2026-02-02T08:00:00Z escenario.json`. El escenario debe contener también la cuenta y el mapa de islas de la sesión. Cada nueva consulta recalcula la demanda a partir de las lecturas vigentes.

```json
{
  "mode": "peace",
  "horizonMinutes": 120,
  "bufferMinutes": 0,
  "upgrades": [{
    "id": "residencia",
    "cityId": "2",
    "building": "Residencia del Gobernador",
    "target": 9,
    "dueMinutes": 120,
    "priority": 60,
    "quote": {
      "account": {"worldId": "test", "accountId": "user"},
      "cityId": "2",
      "city": "[1:2] B",
      "building": "Residencia del Gobernador",
      "clock": "02.02.2026 9:00:00 CET",
      "observedAt": "2026-02-02T08:00:00Z",
      "settled": true,
      "status": "offered",
      "text": "Ampliar Nivel 8 Demoler Necesario para el nivel 9: Madera: 130 Vino: 30 Mármol: 100 Cristal: 25 Azufre: 50 Tiempo de construcción: 2D 10h"
    }
  }]
}
```

Se usan los costes de la pantalla en español, con las reducciones locales ya aplicadas. Se comprueba el nivel siguiente, la coincidencia del perfil, la antigüedad máxima del perfil con tope de 24 horas y el último censo disponible. Un cambio de nivel, de descuento o de cola exige renovar la vista. Una discrepancia, una parcela ambigua o una oferta ya pagada requiere revisión. La capital tiene palacio.

Para la residencia 8 a 9 se exigen los cinco importes positivos. Si otro edificio omite algún material, solo se permite declararlo en `quote.zeroCost` tras confirmar que es gratuito. Se rechazan importes abreviados, materiales repetidos y objetivos duplicados para la misma ciudad y edificio. Los lotes manuales en `jobs` siguen admitidos. Evitar registrar dos veces una misma obra bajo identificadores diferentes.

## Cómo cambia el orden

Cada petición conserva su prioridad original (`basePriority`) y la aplicada en la consulta (`priority`). Ambas son enteros de **1 a 100**. La puntuación mayor se atiende primero.

| Motivo | Por defecto en paz | Durante la guerra |
|---|---:|---:|
| Taberna | 90 | Valor original hasta 99 |
| Construcción | 60 | Valor original hasta 99 |
| Producción militar | 40 | 100 |

- `mode` vale `peace` por defecto. Al pasar a `war` se recalcula el reparto completo. Al volver a paz se recuperan los valores originales. La guerra es una condición explícita del escenario. La lectura del juego no la activa.
- `priority` se asigna en cada proyecto. `resourcePriorities` permite excepciones por material, por ejemplo `{"wood":85}` si la obra cuesta madera. Para una taberna se usa `policies[cityId].tavernPriority`. Se rechazan valores fraccionarios, textos y números fuera del intervalo.
- Los empates se resuelven por prioridad original descendente, plazo más próximo y después identificadores de ciudad, petición y recurso. Así se conserva el orden interno de los lotes militares incluso cuando todos reciben 100.
- Solo las ciudades de vino o azufre pueden solicitar madera o azufre para producción militar. Siguen protegidos los mínimos, el servicio local, los recursos comprometidos y las salidas programadas. El reparto de barcos solo usa excedentes exportables.
- En la misma ciudad, los pagos se simulan en su vencimiento. Si una obra vence antes que un pedido de mayor prioridad, puede consumir lo que se reponga a tiempo. Se respeta la capacidad del depósito durante toda la trayectoria.
- El simulador intenta cada importación en orden. Un puerto cerrado, una llegada tardía o una falta de oferta dejan pendiente la cantidad afectada con su motivo. La capacidad libre que ese pedido no puede aprovechar pasa al siguiente. Los barcos, el espacio y la oferta se descuentan una única vez.

## Cómo leer el informe de obra

| Campo de `construction[]` | Interpretación |
|---|---|
| `materials` | Coste final, saldo conservador, saldo utilizable, aportación de existencias y de producción antes del plazo. Para cada línea comprobada, `cost = fromStock + fromProduction + requested`. |
| `offers` y `supplyGapNow` en cada material | Excedentes actuales y déficit que persistiría incluso si se dedicaran a esa línea. Son límites optimistas previos al reparto. |
| `arrivals`, `remaining`, `reasons` | Trayectos propuestos, cantidad pendiente y causas. Solo las llegadas comprobadas modifican el saldo real. |
| `importUnits` y `minimumShipLoads` | Demanda agregada y mínimo teórico de cargas completas o parciales con la capacidad indicada. El origen, los trayectos y otras solicitudes pueden elevar esa cifra. |
| `readyInMinutes` | Primer minuto en que el reparto elegido cubriría el coste completo. Combina la producción necesaria y la última llegada. Queda en `null` si hay carencias, revisión, capacidad sin comprobar o pagos y viajes compartidos que exigen otra simulación. |
| `duration` | Tiempo de obra tal como se muestra en pantalla. |

La salida `trade.balance.v2` incorpora las prioridades. Hay que regenerar cualquier balance v1 antes de repartir cargas. La simulación predeterminada contempla una salida conjunta. Con [el calendario multiviaje de H1.5.9.4](multiviaje.md), la misma consulta reutiliza los barcos al entregar en una ciudad propia y añade `readyAt` en UTC cuando la obra queda cubierta. Ambos modos son de solo lectura.
