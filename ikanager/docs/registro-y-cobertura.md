# H4.4 · ¿Hasta cuándo hay vino en B?

A las 09:00 de Madrid del 1 de marzo de 2026 hay 240 unidades en B. Con un consumo de 60 por hora, producción nula y sin otras entradas, se agotarán a las 13:00. El viaje desde A dura dos horas. **Las 11:00 son la última salida teórica** sin margen para imprevistos. Los datos del ejemplo vencen a las 09:30. Cualquier salida posterior exige volver a comprobarlos.

| Objetivo | Salida | Llegada | Vino en B al llegar | Carga mínima | Resultado |
|---|---|---|---:|---:|---|
| Ocho horas desde ahora | 09:00 | 11:00 | 120 | 240 | B sube a 360. Quedan 760 en A. Cubre hasta las 17:00. |
| Ocho horas desde la llegada | 09:00 | 11:00 | 120 | 360 | B sube a 480. Quedan 640 en A. Cubre hasta las 19:00. |
| Ocho horas desde ahora, esperando tres horas | 12:00 | 14:00 | 0 | Inviable | De 13:00 a 14:00 habría una hora sin servicio. |

La primera carga cubre 8 × 60 − 240. La segunda cubre también la navegación, 10 × 60 − 240. En la tercera alternativa una carga mayor llegaría igualmente tarde. La salida aplazada es una hipótesis. No hay órdenes ni reservas.

## Reproducción sin red

Desde la raíz del repositorio con Node 24 se pueden ejecutar los siguientes casos. El segundo argumento opcional cambia la espera en minutos.

```sh
node ikanager/examples/supply-demo.mjs
node ikanager/examples/supply-demo.mjs inicial 120
node ikanager/examples/supply-demo.mjs inicial 121
node ikanager/examples/supply-demo.mjs deposito
node ikanager/examples/supply-demo.mjs bono
node --test ikanager/tests/supply.test.mjs
```

El ejemplo utiliza SQLite en memoria con la misma interfaz de lotes que el registro gestionado. Las [pruebas](../tests/supply.test.mjs) cotejan 24 combinaciones con la sesión H3. Para el contraste, H3 recibe el tiempo total hasta la llegada. El [comparador](../src/supply-comparison.mjs) conserva por separado la espera, la salida, el viaje y la llegada. Ambos usan el mismo [balance exacto](../src/temporal.mjs).

## Registro y consulta

El [servicio](../src/supply-service.mjs) presupone que el anfitrión comprueba el acceso privado al escenario. El permiso de escritura procede del anfitrión y se comprueba también para repetir una captura. Los argumentos carecen de campos de usuario, identidad del juego o reloj real.

| Operación | Ejemplo de argumentos | Respuesta |
|---|---|---|
| `registrar_lectura` | `{"lote":[{"captura":"lote1","vinoB":240,"consumoB":60}]}` | Un recibo por captura distinta, campos aceptados, versiones, horas y dudas. |
| `consultar_cobertura` | `{"captura":"lote1"}` | Autonomía de B. No se requiere origen. |
| `comparar_envios` | `{"captura":"inicial","esperaMin":180,"viajeMin":120,"horas":8}` | Tres alternativas, sus límites y el enlace reproducible. |
| `comparar_envios` | `{"captura":"bono","anterior":"bono","avanceMin":10}` | Cambio desde las 09:00 con los mismos parámetros. A las 09:10 termina la bonificación. |

El [registro](../src/supply-store.mjs) guarda en [tablas independientes](../src/supply.sql) entre una y ocho lecturas completas por lote. Normaliza las claves del objeto. La igualdad incluye la procedencia de los valores. Repetir una captura idéntica recupera su recibo y la hora original. La misma clave con otro contenido activa una restricción dentro del lote. La base revierte incluso las filas previas del lote. La huella comprueba coherencia con el contenido guardado. No acredita la veracidad de una observación externa.

El identificador de captura empieza por una letra latina y admite hasta 32 letras ASCII, números, guiones y guiones bajos. `ultima` queda reservado a consultas y se resuelve en el enlace con la referencia concreta. Sin identificador, se abre `inicial`. Cada captura representa un escenario independiente. Una corrección requiere un nombre nuevo. El campo `anterior` compara con el estado a las 09:00 de otra captura o de la misma, manteniendo el objetivo, el viaje y la espera. Los identificadores de alternativa dependen del recibo, los parámetros y el instante simulado. No confieren permisos.

## Supuestos y límites

- Los instantes se conservan en UTC y las horas visibles se muestran en Madrid. El día del ensayo es fijo. `guardadaUTC` recoge la hora real de inserción. `edadMin` fija la antigüedad de cada campo en el ensayo. `avanceMin` adelanta la evaluación hasta un día sin tocar la observación. Cada lectura vence al cumplir 30 minutos.
- `vinoB` es obligatorio. Omitir `consumoB` exige observarlo. El cero explícito es válido. `previsionB` tiene procedencia y hora propias. No renueva la lectura ni se usa como saldo. Un traslado pendiente bloquea el cálculo hasta aclararlo.
- Se permite un origen A o C en P1 o P2, un destino B y un recurso. El origen permanece constante y no aporta producción futura. Los valores omitidos de la ruta son supuestos del ejemplo. Hay 1.000 unidades en A, mínimo de 600, capacidad de B de 640, producción nula y un mercante de 500. Un extra requiere su vencimiento y solo se cuenta si está vigente al salir.
- El mínimo de la carga se redondea hacia arriba después de comprobar continuidad. Se acepta llegar justo al agotamiento. El hueco disponible es el menor entre el observado y el previsto al llegar. Con un depósito de 540 se admiten 300 unidades, aunque el consumo posterior pueda abrir más espacio.
- Los [nueve ejemplos](../examples/supply-cases.mjs) están aislados de la operación histórica V-001. No alteran su inventario, su diario ni sus compromisos. H4.4 no modela un turno real ni reserva propuestas.
