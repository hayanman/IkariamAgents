# H3.2 · ¿Qué demuestra un mercante libre?

Un barco libre vuelve a estar disponible. Para afirmar que el vino llegó hace falta una prueba de recepción vinculada al intento. En este ejercicio se puede observar la diferencia sin abrir el juego.

## Repetir el ejemplo

Desde la raíz del repositorio con Node 24, sin instalar dependencias.

```sh
node ikanager/examples/offline-evidence.mjs
node --test ikanager/tests/offline-evidence.test.mjs ikanager/tests/offline.test.mjs
```

El [ejemplo](../examples/offline-evidence.mjs) arranca con el [corte de H3.1](prototipo.md). Una ciudad A con 900 de vino intenta enviar 330 a B. B tiene 160 y capacidad para 1.100. Las cifras son ficticias. Hay un único mercante y se estudia un transporte interno.

| Prueba conocida | Estado | Recibido | Reserva de vino | Gasto sobre el saldo anterior | Mercantes libres |
|---|---|---:|---:|---:|---:|
| Intento interrumpido | Desconocido | 0 | 330 | 0 | 0 |
| A · Vínculo y salida repetida | Enviado | 0 | 330 | 0 | 0 |
| A · Recepción repetida | Entregado | 330 | 0 | 330 | 1 |
| B · Solo flota, desde el corte inicial | Desconocido | 0 | 330 | 0 | 1 |

**¿Por qué sigue habiendo 570 disponibles en A en los dos desenlaces?** En el primero se han gastado 330 de los 900 observados. En el segundo hay que reservar 330 por si se gastaron. En ambos quedan 610 de hueco libre en B. La lectura de 160 es anterior y todavía hay que proteger el espacio de la carga. Si se reciben lecturas posteriores de 570 y 490, el ajuste pendiente desaparece. Descontar otra vez las 330 unidades daría una disponibilidad errónea de 240.

## Cómo se identifica una prueba

1. **Registro.** El sistema anota cuándo recibió la prueba. La misma observación puede llegar en otro registro o tras un reinicio.
2. **Hecho.** La combinación de fuente e identificador de prueba distingue una observación en la cuenta y el escenario. Si coincide todo el hecho, se devuelve el justificante original sin avanzar la secuencia ni la versión. Reutilizar su clave con otra carga, ruta u hora de observación invalida el lote.
3. **Movimiento.** Dos fuentes distintas pueden corroborar la misma recepción. El [registro de envíos](../src/shipment-events.mjs) genera un único efecto por mundo, cuenta, movimiento, fase y recurso. El [análisis del intento](../src/transport-evidence.mjs) exige un vínculo explícito y un trayecto compatible. Solo las recepciones que concuerdan en ambos registros aparecen en `view.imports`.

El ensayo distingue la hora física, la observación y la incorporación al registro. Una salida en el segundo 8, observada en el 10, puede registrarse en el 101. A los 90 segundos el corte histórico aún la desconoce. En este ejemplo el vínculo procede de un cotejo ficticio del justificante. La mera coincidencia de ciudades y cantidades deja el caso pendiente. Las contradicciones requieren revisión.

## Recuperar una continuación

La función [evidenceTrial](../src/offline-evidence.mjs) recibe la copia original, su posición de confianza, el instante de partida, el nombre del ensayo, la hora de consulta y una lista de pruebas. Para retomar un ensayo se añade su último archivo y su huella.

```js
const parent = {scope, copy, anchor, baseAt: at(90)};
const sent = evidenceTrial(parent, 'delivery', at(110), [link, departure]);
const done = evidenceTrial(parent, 'delivery', at(160), [receipt, receipt], sent.checkpoint);
const fleet = evidenceTrial(parent, 'fleet', at(160), [free]);
```

Cada llamada reconstruye la copia en SQLite en memoria y admite exclusivamente evidencias. Vuelve a calcular el historial y contrasta las tablas antes de devolver resultados. Si surge un error, se descarta la operación completa y el archivo anterior sigue siendo válido. La vista lleva el identificador de ensayo, `simulated: true` y `canWrite: false`. Carece de autorización para iniciar un transporte.

El archivo `checkpoint.data` guarda la referencia al corte, el nombre del ensayo, su hora de partida y las pruebas aceptadas. No incluye credenciales, rutas ni una copia operativa. Para detectar cambios, guardar `checkpoint.hash` por separado y comprobar la referencia de H3.1 con una fuente independiente. Una huella incluida junto al propio archivo no acredita que se trate de la versión más reciente. El ensayo tampoco comprueba la autenticidad externa de las pruebas ficticias.

## Qué se ha comprobado

Las [pruebas](../tests/offline-evidence.test.mjs) cubren la reapertura entre duplicados, los 30 órdenes posibles de un vínculo, dos salidas y dos recepciones, la corroboración por dos fuentes, las contradicciones y el intercambio indebido de archivos. Comparan el resultado con una sesión persistente. Una propuesta repetida sigue bloqueada tras liberar el barco. Una lectura posterior a la entrega retira el ajuste de saldos una sola vez. La [regresión del registro](../tests/offline.test.mjs) comprueba además el reenvío del mismo hecho bajo otro identificador.

Este ejercicio utiliza un historial corto, un recurso y traslados entre ciudades propias. Quedan fuera las decisiones de aprovisionamiento y la coordinación entre equipos.
