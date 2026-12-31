# H4.3 · Consultar una operación en dos pantallas

**¿Por qué sigue pendiente V-001?** Hay una reserva guardada y un intento sin respuesta. Falta vincular el movimiento. A las 09:01:30 de Madrid se mantienen protegidos 240 de vino, 240 huecos en B y un mercante. Hasta que se identifique el movimiento, repetir el envío podría duplicarlo.

## Reproducción local

Desde la raíz, con Node 24, se pueden leer tres momentos de un envío ficticio. El último comando ejecuta las pruebas del contrato.

```sh
node ikanager/examples/private-consult.mjs
node ikanager/examples/private-consult.mjs transito detalle
node ikanager/examples/private-consult.mjs entrega resumen
node --test ikanager/tests/private-query.test.mjs
```

El tercer parámetro opcional acepta una exportación cerrada del [ensayo de H4.2](persistencia-d1.md). El lector comprueba primero los cuatro diarios y solo expone la operación principal.

```sh
node ikanager/examples/private-consult.mjs pendiente detalle Ikanager-H4.2-Export.json
```

## De dónde sale cada respuesta

El [generador](../examples/private-fixture.mjs) reproduce el diario con el motor de H3.5 y genera las fichas mediante el [lector de H4.1](consulta.md). Las dos continuaciones se calculan sobre una reconstrucción temporal. La hora se fija en el servidor para que el ensayo sea reproducible.

| Momento en Madrid, 1 de marzo de 2026 | Qué se sabe | Qué hay que comprobar |
|---|---|---|
| 09:01:30 · Pendiente | Un intento, sin movimiento vinculado. Se conservan las tres protecciones. | Identificar el movimiento antes de afirmar que salió. |
| 09:01:50 · En tránsito | Se ha identificado el movimiento y acreditado su salida. Siguen protegidos los recursos. | Buscar la recepción del mismo movimiento. |
| 09:30:00 · Entrega | La recepción cuenta una vez. Los saldos han caducado. Las reservas del transporte se han cerrado. | Renovar las lecturas. Comprobar la disponibilidad del barco por separado. |

La primera fila corresponde al diario de ensayo. Las demás son continuaciones hipotéticas. En la tercera, cero mercantes retenidos en esta reserva sigue siendo compatible con desconocer cuántos están libres.

## Contrato de la consulta

El servicio privado expone una herramienta de lectura, `consultar_operacion`. Una petición mínima es `{"operacion":"V-001"}`. También se puede usar su referencia opaca. El parámetro opcional `fase` selecciona `pendiente`, `transito` o `entrega`. Con `vista` se elige `resumen` o `detalle`.

- El anfitrión autoriza cada petición y selecciona el diario. El identificador de operación y el del corte son referencias públicas dentro del ámbito privado. Ninguno concede acceso. Los argumentos de cuenta, identidad, reloj o rutas se rechazan.
- La [consulta](../src/private-query.mjs) comprueba la huella, la secuencia, la versión, el cierre y los compromisos de la lectura contrastada de D1 frente al caso de referencia. El lector de almacenamiento ha comprobado antes los hechos y recibos. Si las condiciones fallan, se ocultan los saldos.
- El resumen incluye el estado, el instante UTC, su hora en Madrid, la vigencia por campo, los compromisos, el motivo y el siguiente paso. El servicio añade un enlace privado para ese corte. El detalle conserva los mismos valores y añade lecturas, horas de registro y hechos pertinentes.
- El parámetro `corte` conserva la vista exacta. La versión corta de siete caracteres permite comparar las pantallas. Los enlaces usan el identificador completo. Si ya hay una recepción, el enlace emitido antes de recibirla sigue mostrando la vista anterior. Mezclar una fase incompatible con ese corte produce «Operación no disponible».
- La hora local se presenta con `Europe/Madrid`. Dos instantes UTC diferentes pueden mostrar la misma hora local al terminar el horario de verano. La hora impresa por sí sola no identifica la consulta.

## Comprobación en el entorno privado

En un chat nuevo pide a Ikanager el estado de V-001, el código del corte y el enlace. Abre esa referencia en el móvil. Contrasta código, hora y compromisos. En «Verificar esta consulta» comprueba el ancho real y las pruebas de 360 y 1.280 píxeles. Abre «En tránsito», después «Entrega» y recupera el enlace inicial del chat. Debe conservar el intento sin respuesta.

El servicio de este hito es de solo lectura y usa datos sintéticos. El repositorio público contiene la lógica compartida y sus pruebas. La configuración de acceso y el alojamiento permanecen en el sitio privado. Una reproducción local correcta por sí sola no acredita una conexión desde otra conversación.
