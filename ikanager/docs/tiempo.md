# H1.5.2 · ¿Cuánto vino habrá a las 16:00?

[Motor](../src/temporal.mjs) · [Ejemplo con SQLite](../examples/temporal.mjs) · [Pruebas](../tests/temporal.test.mjs) · [Referencia independiente](../tests/temporal-reference.test.mjs) · [Diccionario](variables.md)

El tiempo transcurrido, la producción y el consumo permiten estimar un saldo entre dos observaciones. Para incorporar un transporte necesitamos además la hora en que cambia el saldo de **esa ciudad**. Conviene distinguir la orden de envío, el descuento en el origen y la recepción en destino.

## 1. Partir de una lectura

En una ciudad ficticia observamos **2.000 de vino a las 10:00**. Recibimos la lectura a las 10:02. Se producen 100 unidades por hora y se consumen 60. El almacén admite 3.000. Todas las horas del ejemplo son de Madrid el 28 de diciembre de 2026.

El reloj empieza a las 10:00. Los dos minutos que tarda el registro también cuentan. El momento en que conocimos la lectura determina si podíamos usarla para decidir.

## 2. Calcular el ritmo de cambio

Restamos el consumo a la producción. El resultado es la **tasa neta**, con signo y unidad. La variación es la cantidad acumulada durante un intervalo. La varianza es un concepto estadístico distinto que mide dispersión.

| Concepto | Operación | Resultado |
|---|---|---|
| Tasa neta | 100 − 60 | +40 unidades por hora |
| Aumento en 15 minutos | 40 × 15 / 60 | +10 unidades |
| Aumento en seis horas | 40 × 6 | +240 unidades |
| Saldo sin otros cambios a las 16:00 | 2.000 + 240 | **2.240 unidades** |

Si la tasa es negativa se reduce el saldo. Si es cero, el saldo permanece estable entre cambios. Si falta una de las tasas, el motor pide ese dato y se abstiene de dar una cifra. Usar cero exige declararlo.

## 3. Avanzar hasta cada cambio

Añadimos una recepción ficticia de 500 a las 12:00 y una salida de 300 a las 14:00. Las dos están acreditadas en este ejemplo. A las 14:00 hacemos la proyección para las 16:00.

| Hora | Qué sucede | Variación | Saldo |
|---|---|---:|---:|
| 10:00 | Lectura inicial | — | 2.000 |
| 12:00 | Dos horas de producción y consumo | +80 | 2.080 |
| 12:00 | Recepción | +500 | 2.580 |
| 14:00 | Dos horas más | +80 | 2.660 |
| 14:00 | Descuento de la salida | −300 | 2.360 |
| 16:00 | Últimas dos horas | +80 | **2.440** |

Cada periodo sin cambios es un tramo. El motor calcula su duración en segundos, aplica la tasa neta y respeta los límites. Después aplica el cambio puntual y repite. Para cualquier tramo se cumple la siguiente regla.

```text
variación = (producción por hora − consumo por hora) × segundos / 3.600
saldo antes del cambio = mínimo(capacidad, máximo(0, saldo anterior + variación))
```

El signo de un movimiento procede de su clase. La entrada suma su cantidad y la salida la resta. Los importes se expresan siempre como cantidades positivas.

## 4. Entender por qué importa el orden

Repetimos el ejemplo con una capacidad de **2.600**. La recepción deja 2.580 a las 12:00. Queda espacio para 20 unidades y producimos 40 netas por hora. A las **12:30** se llena el almacén.

Hasta las 14:00 el exceso de producción neta asciende a 60. A esa hora salen 300 y quedan 2.300. Tras dos horas más quedan **2.380**. Aplicar el límite solo al final daría 2.440 y sobreestimaría el saldo en 60.

El límite inferior también importa. Con 60 unidades iniciales, producción cero y consumo de 60 por hora, el saldo llega a cero a las 11:00. Una entrega de 500 a las 12:00 deja 500 y queda registrado un déficit previo de 60. El modelo no arrastra deuda de consumo. El primer agotamiento sigue visible aunque el saldo final sea positivo.

Estas son convenciones del simulador para tasas constantes por tramos. La granularidad del reloj del servidor, sus redondeos y posibles cambios de comportamiento al agotarse el vino requieren contraste posterior. El déficit expresa demanda que la hipótesis de consumo habría exigido y no pudo cubrir.

## 5. Saber cuándo la cifra deja de ser defendible

- Una llegada futura prevista permite comparar dos escenarios. La consulta por defecto la excluye. Con `includePlanned: true` se incluye como supuesto. Ambos resultados llevan `status: 'scenario'` si hay planes en el intervalo.
- Un plazo que ya ha vencido sin evidencia o un movimiento incierto dentro del intervalo devuelve `unresolved`. Una cantidad que excede el espacio o el saldo disponible indica cuánto falta y detiene el cálculo. No se presupone que una entrega sea parcial.
- Si el jugador actúa sin que el sistema lo sepa, una proyección puede seguir siendo matemáticamente correcta para sus entradas y equivocarse sobre la realidad. La próxima observación permite medir el desfase y recalcular desde esa hora.
- Toda proyección conserva la naturaleza de estimación. No sustituye a la evidencia ni concede permiso de gasto. Los mínimos de seguridad y compromisos se aplicarán al decidir qué parte se puede usar.

## 6. Repetir la demostración

Desde la raíz del repositorio, con Node.js 24 y sin paquetes adicionales, se pueden ejecutar el ejemplo y las comprobaciones.

```sh
node ikanager/examples/temporal.mjs
node --test ikanager/tests/*.test.mjs
```

La demostración crea una base SQLite en memoria. Tras consultar los tres escenarios se conserva la única lectura inicial y hay cero previsiones guardadas. Se puede [cambiar el ejemplo](../examples/temporal.mjs) para practicar. El adaptador de H1 sigue admitiendo su previsión lineal original.

### Calcular sin base de datos

```js
import { simulateStock } from './ikanager/src/temporal.mjs';

const key = {worldId: 'demo', accountId: 'A01', cityId: 'C02', resource: 'wine'};
const result = simulateStock({
  reading: {...key, readingId: 'L1', units: 2000,
    observedAt: '2026-12-28T09:00:00Z', recordedAt: '2026-12-28T09:02:00Z'},
  knownAt: '2026-12-28T13:00:00Z', targetAt: '2026-12-28T15:00:00Z',
  maxAgeMinutes: 360, productionPerHour: 100, consumptionPerHour: 60, capacity: 3000,
  changes: [
    {...key, id: 'A', kind: 'import', units: 500, state: 'confirmed',
      at: '2026-12-28T11:00:00Z', recordedAt: '2026-12-28T11:00:00Z'},
    {...key, id: 'B', kind: 'export', units: 300, state: 'confirmed',
      at: '2026-12-28T13:00:00Z', recordedAt: '2026-12-28T13:00:00Z'}
  ],
  trace: true
});
console.log(result.estimatedUnits); // 2440
```

### Contrato del motor

| Entrada | Significado |
|---|---|
| `reading` | Saldo inicial entero y no negativo con identificador de lectura, mundo, cuenta, ciudad, material, hora observada y hora de registro. |
| `knownAt`, `targetAt` | Corte de conocimiento y momento objetivo. El objetivo debe ser igual o posterior al corte. Las fechas se expresan en UTC con precisión de segundo, como en H1. |
| `maxAgeMinutes` | Máxima antigüedad de la observación al decidir, en minutos enteros. El límite es inclusivo. Las seis horas del ejemplo son una hipótesis de prueba. |
| `productionPerHour`, `consumptionPerHour`, `capacity` | Condiciones iniciales del escenario aplicables desde la hora observada. El llamante debe proporcionar los supuestos disponibles en el corte. Las tasas son no negativas con hasta seis decimales. La capacidad es entera. |
| `changes` | Lista opcional. Cada cambio lleva las mismas cuatro claves de serie, un `id` estable, hora de efecto `at`, hora de registro `recordedAt` y estado `confirmed`, `planned` o `uncertain`. |
| `kind` | Una `import` o `export` exige `units` enteras positivas. Un cambio `conditions` sustituye las dos tasas y la capacidad desde ese instante. Se entrega el conjunto completo de condiciones nuevas. |
| `order` | Si varios cambios seleccionados coinciden en un segundo, todos necesitan un orden explícito, entero, no negativo y diferente. |
| `includePlanned`, `trace` | Por defecto ambos son falsos. El primero incorpora supuestos futuros. El segundo añade el detalle de los tramos para estudiar o auditar el resultado. |

**Fronteras temporales.** Se usa el intervalo abierto a la izquierda y cerrado a la derecha `(observedAt, targetAt]`. La apertura se entiende posterior a todos los movimientos del mismo segundo. Si la fuente no puede garantizar ese orden, hay que resolver la ambigüedad antes de llamar al motor. Un cambio recibido después del corte queda fuera, incluso cuando ocurrió antes. Una confirmación anterior al hecho es inválida.

**Repeticiones.** Un mismo identificador se aplica una sola vez cuando el contenido coincide, aunque varíe la hora de recepción de los reintentos. Las contradicciones visibles requieren conciliación. El motor recibe una lista de cambios normalizados por serie. El enlace automático de órdenes, avisos, evidencias y cambios de estado de una misma operación queda para H1.5.3.

**Precisión y coste.** El motor trabaja con enteros en una escala común de 3.600 millones de fracciones por unidad. Solo convierte a números de presentación al devolver resultados. El recuento de unidades completas se calcula antes de convertir. El tiempo de cómputo depende del número de cambios y de ordenarlos. Una proyección de un año sin cambios se resuelve en un tramo. Los cálculos exploratorios no escriben filas ni llaman a un modelo.

### Leer la respuesta

| Resultado | Interpretación |
|---|---|
| `estimatedUnits`, `wholeUnits` | Estimación numérica y parte entera del saldo físico. El resultado lleva modelo, serie, lectura, corte y objetivo. |
| `firstEmptyAt`, `firstFullAt` | Primer segundo entero en el que se alcanza cada límite, incluida la apertura. Un valor nulo indica que el límite no se alcanzó dentro de la proyección. |
| `overflow`, `unmet` | Exceso acumulado de producción neta y demanda teórica sin cubrir. No son movimientos de transporte. |
| `changesApplied`, `plansIncluded`, `plansExcluded` | Cambios aplicados y planes futuros incluidos o excluidos. |
| `steps` | Detalle opcional del antes y después de cada tramo o cambio. |

Si el motor devuelve `no_reading`, `stale`, `missing_rate`, `missing_capacity`, `inconsistent_capacity`, `conflict`, `unresolved`, `ambiguous_order`, `insufficient_stock` o `insufficient_space`, no hay cifra final. Los errores de formato, secuencia temporal imposible o mezcla de series generan excepciones. El puente `simulateWine(ledger, city, scenario)` consulta la última lectura de vino visible en H1 y respeta su detección de conflictos. Para comparar alternativas con una sola lectura se reutiliza el objeto de entrada de `simulateStock`.

## 7. Qué se comprobó

El [contraste independiente](../tests/temporal-reference.test.mjs) recorre 1.080 escenarios sintéticos de 901 segundos con diferentes saldos, tasas, cambios de ritmo, entradas y salidas. Compara el cálculo por tramos con un segundo algoritmo que actualiza el saldo cada segundo. Se comparan el primer agotamiento, el primer llenado, las unidades, los excedentes, el déficit y los bloqueos.

Otros [casos específicos](../tests/temporal.test.mjs) comprueban decimales, tiempos, lecturas tardías, conflictos, repeticiones, límites y persistencia de H1. Estos ensayos verifican el cálculo para las reglas declaradas. La precisión de predicción sobre una cuenta real se evaluará aparte.
