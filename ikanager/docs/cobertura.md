# H3.3 · ¿Cuánto vino hay que enviar?

Una ciudad dispone de 160 unidades y consume 40 por hora. La otra puede ceder hasta 250 de sus 900 porque debe conservar 650. Un mercante libre puede transportar 500. Las cifras del [ejemplo](../examples/offline-coverage.mjs) son ficticias.

**¿Qué significa «cubrir siete horas»?** Si el viaje dura una hora y media, quedan 100 unidades al llegar. El plazo puede contar desde la consulta o desde la entrega. Con la misma ruta, la segunda opción exige otras 60 unidades.

| Objetivo | Viaje | Carga mínima | Saldo tras la entrega | Cobertura desde ahora |
|---|---:|---:|---:|---:|
| Siete horas desde ahora | 1 h 30 min | 120 | 220 | 7 h |
| Siete horas desde la llegada | 1 h 30 min | 180 | 280 | 8 h 30 min |
| Siete horas desde ahora | 5 h | Inviable | Sin propuesta | 4 h hasta el corte |

En la tercera fila la ciudad se queda sin vino una hora antes de recibir ayuda. Aumentar el envío posterior deja intacto ese intervalo. Para mantener el suministro hay que conseguir una llegada anterior o reducir el consumo a tiempo.

## Repetir el ejercicio

Desde la raíz del repositorio con Node 24, sin conexión al juego.

```sh
node ikanager/examples/offline-coverage.mjs
node --test ikanager/tests/offline-coverage.test.mjs
node --test ikanager/tests/*.test.mjs
npm test
```

La [sesión de H3](../src/offline-session.mjs) usa la cuenta, el escenario y las reglas de la base local. Cada consulta exige una sesión al día y un instante UTC, con precisión de segundo. Para configurar mínimos al crear el escenario se puede añadir a las reglas `floors: [{cityId: 'A', units: 650}]`. El límite queda incluido en la copia y también se aplica al reservar.

```js
const result = session.simulate({
  kind: 'coverage', originId: 'A', destinationId: 'B',
  knownAt: '2026-03-01T08:00:00Z',
  travelSeconds: 5400, horizonSeconds: 7 * 3600, reference: 'now'
});
```

Usar `reference: 'arrival'` para contar desde la entrega. El tiempo de viaje incluye la carga y cualquier espera hasta la recepción. Los recursos y el barco deben poder reservarse en el corte actual. La [simulación del viaje](prototipo.md) con una carga ya elegida sigue disponible.

## Cómo se toma la decisión

1. **Fijar el plazo.** Con referencia a la llegada se suma la duración completa del viaje al horizonte. Si el destino ya alcanza el objetivo, hacen falta cero unidades.
2. **Comprobar el intervalo anterior a la entrega.** Con consumo neto positivo, el saldo calculado para ahora dividido por el consumo neto da la autonomía sin ayuda. Se permite llegar exactamente al agotarse el saldo. Si hay una interrupción dentro del plazo, devolver `late_arrival` y la duración de la espera hasta la llegada.
3. **Calcular la carga.** Restar el saldo calculado para ahora al consumo neto de todo el plazo. Redondear el déficit hacia arriba al entero siguiente solo si hay fracción. El [motor temporal](../src/temporal.mjs) trabaja con segundos y tasas de hasta seis decimales. No redondea el saldo intermedio para decidir.
4. **Comprobar límites.** Se usa el menor de los topes de origen, destino y flota. El origen conserva su mínimo al salir y al terminar el plazo. Para el destino se exige espacio observado y espacio previsto al llegar. La producción futura y el hueco futuro por sí solos no autorizan la carga.
5. **Devolver el resultado.** `advisory` indica una cantidad viable en ese corte. `covered` indica que no hace falta viajar. `blocked` devuelve un motivo y `recommendedUnits: null`. Si el viaje es tardío, tampoco existe una carga mínima capaz de evitar el corte. Cuando faltan recursos puede conocerse la necesidad teórica aunque no se pueda cubrir.

La [consulta](../src/offline-coverage.mjs) devuelve la hora de llegada, el vencimiento del objetivo, los límites físicos y la versión de cálculo. La autonomía sin agotamiento a tasas constantes se representa con `null`. La respuesta conserva el saldo observado y su hora junto al valor estimado. Simular o repetir el cálculo deja el diario y las reservas intactos.

## Vigencia y revalidación

`firstExpiry` indica el primer vencimiento conocido de los campos, la flota o una bonificación. Un cambio anterior también puede invalidar el cálculo. Al alcanzar la hora límite ya se requiere renovar el dato afectado. Un resumen de flota sin desglose conserva el plazo conocido del bonus mientras siga sin aclararse. Recalcular si cambia el instante de decisión o la ruta. La respuesta de simulación no confiere derechos sobre el inventario.

`session.stockOutlook({cityId, knownAt, forecast})` permite cotejar una previsión externa opcional con el último saldo observado. La previsión identifica mundo, cuenta, escenario, ciudad, recurso, unidades, hora de cálculo y hora de aplicación. Se muestra solo para ese instante. No se guarda ni renueva las lecturas. El control de reservas sigue comprobando la ciudad, aunque dos ciudades usen la misma parcela. Una denegación queda registrada para poder repetir la solicitud sin crear compromisos.

## Alcance y controles

Se ensaya un viaje de vino entre ciudades propias, a tasas constantes desde la última lectura, sin otros intentos ni reservas. La [batería de pruebas](../tests/offline-coverage.test.mjs) compara 144 escenarios con el simulador de eventos y comprueba cargas de una unidad menos, tasas fraccionarias, vencimientos, cambios de depósito, reservas, débitos simultáneos y restauración. Los casos con compromisos o intentos previos requieren conciliación separada. No se decide aquí entre varias rutas ni se inicia un transporte.
