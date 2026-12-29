# H2.2 · Flota mercante y reservas

Una operación puede comprometer recursos de una ciudad, espacio de otra y barcos de toda la cuenta. Las tres comprobaciones se hacen juntas. Una propuesta fallida deja los tres saldos intactos. Las observaciones del juego siguen siendo independientes del registro local.

[Mercantes](../src/merchant-fleet.mjs) · [Registro](../src/reservations.mjs) · [Contabilidad](../src/reservation-balance.mjs) · [Ejemplo ficticio](../examples/reservations.mjs) · [Ciclo de vida](operaciones.md)

## Actualizar los mercantes

En el JSON del [planificador](multiviaje.md), actualizar `fleet` al comprobar la cabecera. Los instantes se expresan en UTC con precisión de un segundo. En este ejemplo ficticio hay 15 barcos, cuatro ocupados y 11 libres. Dos mejoras permiten cargar 540 por barco y 5.940 en la primera salida.

```json
{
  "fleet": {
    "observedAt": "2026-03-01T08:00:00Z",
    "total": 15,
    "free": 11,
    "upgradeLevel": 2
  }
}
```

El total visible ya incluye los mercantes de conexión. El desglose puede quedar desconocido. `fleetReading(inspeccion, nivel)` adapta el resultado de [inspectFleet](../src/fleet.mjs). También se puede introducir `perShip` en lugar de `upgradeLevel`. Cada mejora añade 20 unidades a las 500 iniciales. Si se facilitan nivel y capacidad, deben coincidir. La ausencia de ambos exige comprobarlos.

Si se conocen las compras y el bonus, se puede utilizar el siguiente formato. `busyShips` representa ocupaciones externas al calendario. También se puede indicar `free`. La suma de comprados y bonificados debe coincidir con `total` cuando se aporta la cabecera.

```json
{
  "fleet": {
    "observedAt": "2026-03-01T08:00:00Z",
    "purchasedShips": 12,
    "bonusShips": 3,
    "bonusUntil": "2026-03-01T08:30:00Z",
    "busyShips": 4,
    "upgradeLevel": 2,
    "changes": [
      {"at": "2026-03-01T08:15:00Z", "purchasedShips": 13},
      {"at": "2026-03-01T08:45:00Z", "upgradeLevel": 3}
    ]
  }
}
```

| Hora UTC | Suceso del escenario | Total | Libres | Carga individual | Máximo libre |
|---|---|---:|---:|---:|---:|
| 08:00 | Lectura inicial | 15 | 11 | 540 | 5.940 |
| 08:15 | Compra de un barco | 16 | 12 | 540 | 6.480 |
| 08:30 | Vence el bonus | 13 | 9 | 540 | 4.860 |
| 08:45 | Mejora de carga | 13 | 9 | 560 | 5.040 |

- `fleetTimeline(fleet, knownAt)` calcula `current`, las transiciones `steps` y el estado `at(segundosDesdeElCorte)`. Cada cambio posterior al corte expresa valores absolutos en orden cronológico. Una renovación sustituye el bonus e indica su propio vencimiento si se conoce. Si coinciden caducidad y renovación se calcula un único estado.
- Sin vencimiento conocido, el escenario mantiene el último valor hasta que llegue otro dato. No presume hora de reinicio, renovación, premio diario ni desglose. Para pasar de una cabecera sin desglose a una cifra de compras se necesitan también los barcos bonificados. En el calendario de simulación, una cabecera nueva sin desglose sustituye la composición antigua.
- La simulación admite `changes` para hipótesis futuras. Al jugar, renovar los datos observados y el instante real de lectura. La vía de reserva solo acepta lecturas fechadas sin hipótesis. El formato anterior `{availableShips, perShip}` queda disponible para simulaciones fijas.
- Los barcos libres pueden caer hasta cero. Las ocupaciones se conservan incluso si se reduce el total. Un viaje ya cargado mantiene sus barcos y su carga original.

En el diario de reservas, [H2.6](limites.md) conserva un vencimiento conocido si llega el mismo total sin desglose o si cambia la cifra de compras manteniendo el mismo bonus. Cambiar la composición o prolongar el bonus exige una observación posterior. Cuando el total cambia sin indicar cuántos barcos son temporales, la lectura pierde vigencia al llegar al vencimiento conocido y se pide una nueva comprobación. La fecha de registro no sustituye la fecha de observación.

### Efecto en los cálculos

La salida única usa el corte inicial. El calendario multiviaje recalcula lotes, número de mercantes y capacidad al inicio de cada carga. El final de la carga añade el tiempo de navegación. La entrega es inmediata al llegar. Entre ciudades propias se liberan entonces los barcos. Con terceros se exige la vuelta. Una mejora durante el trayecto solo afecta a cargas posteriores.

La simulación protege los barcos durante todo el intervalo desde el inicio de la carga hasta la liberación, excluido el instante final. Si se prevé una pérdida de barcos, limita los nuevos viajes que atravesarían ese cambio. Es un criterio prudente de planificación. La caída del contador por sí sola nunca cancela un viaje real. Las rutas programadas conservan su importe y usan la capacidad vigente a su hora de carga. `plan.fleet.conflicts` indica cuándo esas reservas previas superarían la flota disponible y cuántos barcos faltarían.

`minimumShipLoads` es una cota optimista que admite la mejor capacidad prevista antes del plazo. `shipLoads` suma los mercantes efectivamente asignados en los distintos viajes simulados. Un mismo mercante puede contribuir varias veces.

## Decidir entre solicitudes

Desde la raíz del repositorio, con Node 24 y sin credenciales.

```sh
node ikanager/examples/reservations.mjs
node --test ikanager/tests/{reservations,merchant-fleet,multi-trip,trade-session}.test.mjs
```

En S05 se presentan dos solicitudes completas sobre la versión 7 de un mismo saldo de 400. La prioridad va de 1 a 100 y se recalcula al decidir. En guerra la necesidad militar obtiene 100 y la civil queda limitada a 99. Gana la prioridad efectiva más alta, luego la de base, el vencimiento anterior y las claves estables. Para evitar que una línea urgente eleve toda una carga mixta, se usa la menor prioridad de sus líneas.

| Modo | Construcción, 300 | Militar, 250 | Se reserva | Saldo libre | Versión final |
|---|---:|---:|---:|---:|---:|
| Paz | 80 | 40 | 300 | 100 | 8 |
| Guerra | 80 | 100 | 250 | 150 | 8 |

El escritor usa una versión global por cuenta. Cada aceptación consume esa versión. Las demás solicitudes válidas sobre el mismo corte reciben `version_conflict` y deben recalcularse, incluso si podrían caber. Para sustituir una propuesta vencida por cambios de versión, cancelar primero los tramos aún activos sin intento. Repetir exactamente la clave y la petición devuelve el justificante original, incluso tras el vencimiento. La consulta del estado vigente se hace con `review`. Reutilizar la clave con contenido distinto produce un error.

## Interfaz del registro

1. Abrir `reservationBook(account, opening)`. La lectura completa contiene `worldId`, `accountId`, `recordedAt`, `version` entera, `rulesVersion`, `mode`, `maxAgeSeconds`, `fleet` y `balances`. Cada fila lleva `cityId`, `resource`, `observedAt`, `stock` y `capacity`. Si falta el tope de un depósito, se puede ofrecer su saldo observado, pero hace falta medir el espacio antes de recibir. `floor` protege mínimos, `held` otras salidas e `incoming` otras entradas. Excluir compromisos que ya gestione el registro. La vigencia se aplica por lectura. Una previsión reciente no rejuvenece su fuente.
2. Obtener por primera vez `{intent, ranks}` por viaje con `plannedLoads(plan)`. Crear con `record` una propuesta de [H2.1](operaciones.md) añadiendo `ranks` por línea con `kind` y `basePriority`, y `slot` si se vincula a una parcela. `stateVersion` es el texto decimal de la versión consultada. Mantener los tramos y las claves de necesidad al replanificar.
3. Enviar juntas a `reserveBatch` las candidatas del mismo instante. Cada petición incluye `operationId`, `proposalId`, `reservationId`, `eventId`, `recordedAt`, `originId`, `destinationId` y la parcela comprobada si procede. La respuesta respeta el orden de entrada. El registro comprueba también que la carga requiera exactamente los barcos declarados. La reserva es inmediata. Un viaje futuro del calendario debe comprobarse cuando corresponda.
4. Incorporar lecturas completas mediante `refresh` con la siguiente versión. `review(utc)` muestra compromisos y déficits. Si cambia la capacidad, el modo o las reglas, o si faltan recursos, vigencia o barcos, `revalidate` explica por qué se bloquea el intento. Una reserva pendiente conserva la protección hasta cancelar o vencer. Un intento conserva el justificante inicial incluso si cambia la flota.
5. Usar `record` para cancelaciones, intentos simulados y evidencias. Antes del intento, cancelar o llegar a la caducidad libera la reserva. Después, una desconexión deja el resultado pendiente aunque pase el plazo. `ships_free` puede resolver solo los barcos. El espacio sigue reservado hasta que un saldo posterior refleje la recepción. El débito acreditado se imputa al saldo antiguo una sola vez. Un saldo estrictamente posterior a la prueba ya lo incorpora. En igualdad de segundo se mantiene la protección. `busyOperations` identifica opcionalmente las operaciones ya incluidas en la ocupación de cabecera. Requiere salidas vinculadas y capacidad ocupada suficiente.
6. `snapshot()` conserva la entrada y el historial para ensayos. `restoreReservations(account, saved)` reconstruye las decisiones. Para consultar el pasado se reproduce la copia correspondiente. La consulta ordinaria parte del último cambio aceptado.

**Alcance.** Este contrato presupone un escritor único en memoria y un historial completo. El [diario de H2.3](intentos.md) registra el intento antes de actuar y ensaya la competencia de dos procesos sobre el mismo archivo. H3 deberá integrar esta verificación con el resto del prototipo. La disponibilidad de puntos de acción y el ajuste del favor divino siguen pendientes.
