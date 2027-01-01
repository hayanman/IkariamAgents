# H4.5 · Reservar y conciliar

Una reserva de ensayo protege recursos del plan. Para acreditar que salió un envío hace falta una prueba de salida vinculada al viaje. Para contar una entrega hace falta una recepción. El servicio trabaja con datos ficticios y carece de conexión al juego.

## Reproducción local

Desde la raíz, con Node 24, se pueden ejecutar los 13 casos, imprimir el historial de un caso y ejecutar las pruebas.

```sh
node ikanager/examples/plan-demo.mjs
node ikanager/examples/plan-demo.mjs recibido
node ikanager/examples/plan-demo.mjs viajes
node --test ikanager/tests/plan.test.mjs
```

Los [casos](../examples/plan-cases.mjs) usan el identificador de la primera alternativa del [comparador de vino](registro-y-cobertura.md). El [servicio](../src/plan-store.mjs) recalcula la propuesta a partir de la captura concreta, los parámetros y el instante. Se rechazan cambios de referencia, salidas hipotéticas, datos vencidos y propuestas inviables.

| Observación o cambio | Qué se puede afirmar |
|---|---|
| A tiene 1.000, mínimo 600, B tiene 400 huecos y hay un mercante. | Se pueden dedicar 400 unidades a la ruta. |
| Se reservan 240 en el plan. | Siguen observadas 1.000. Quedan 160 asignables en A, 160 huecos libres en B y cero mercantes asignables. No se ha acreditado ningún envío. |
| Se recibe un aviso manual. | Se conserva autor, hora y operación si se conoce. Falta identificar el movimiento. La carga permanece protegida. |
| Solo se acredita que el barco está libre. | El barco queda libre. Se mantienen los 240 de carga y los 240 huecos protegidos. |
| Otra rama acredita una salida. | La carga figura en tránsito. La entrega sigue sin acreditarse. |
| Dos fuentes acreditan la misma recepción. | Un débito y un ingreso de 240. La disponibilidad de la flota se verifica por separado. |
| Otra rama informa de 239 en destino para una salida de 240. | Se muestran las pruebas, se suspende la atribución y se conserva la protección mientras se revisa. |

## Uso desde el anfitrión

El [contrato](../src/plan-tools.mjs) distingue cuatro operaciones. El anfitrión transmite la identidad del usuario al servicio fuera de los argumentos. Los planes con prefijo `demo-` son de lectura para el usuario. Solo el servicio de ensayo puede cargar esos ejemplos. Los planes personales quedan separados por propietario.

1. `reservar_propuesta` abre un plan con una alternativa concreta o con todas las solicitudes de una ronda. La alternativa de vino recibe el identificador de operación `Vino-1`. La misma función revalida una solicitud aplazada con su identificador.
2. `declarar_envio` registra un aviso. Si falta `operacion` bloquea la asignación del plan y pide identificar el viaje. Con `aviso` y `operacion` se vincula una declaración previa sin alterar la hora original. Un aviso tardío se conserva con una advertencia.
3. `registrar_evidencia` recibe pruebas de ensayo en un lote atómico. La normalización y la conciliación proceden de [shipment-events.mjs](../src/shipment-events.mjs). Ningún identificador de usuario, saldo o autorización se deduce del texto de una prueba.
4. `consultar_plan` muestra el último estado o una versión concreta con su recibo. El enlace de detalle fija la versión y el segundo. El enlace de estado actual consulta el último registro disponible.

Cada modificación lleva `plan`, `version` previa y `clave` estable. La primera usa la versión 0. Para recuperar un recibo se repite exactamente la petición original, incluso si hay versiones posteriores. Si la clave se utiliza con datos distintos se rechaza. Si otro escritor confirmó una decisión sobre la misma versión se exige volver a consultar. Las [tablas](../src/plan.sql) guardan petición, apertura, secuencia y huella encadenada con su cabecera en un mismo lote. Las huellas detectan incoherencias con la cabecera conservada en la misma base. La recuperación de toda la base pertenece al ensayo posterior.

## Rondas y vigencia

Se usa la [política anterior](prioridad.md). Las solicitudes completas entran juntas y se ordenan por prioridad efectiva, prioridad base e identificador estable. Todas comparten vencimiento. Cada adjudicación descuenta los tres presupuestos antes de estudiar la siguiente. La mayor prioridad inviable no consume nada. La solicitud aplazada se conserva y solo se reconsidera mediante otra petición de revalidación.

| Escenario | Taberna, 300 | Ejército, 250 | Queda asignable |
|---|---|---|---:|
| Paz | 90, reservada | 40, aplazada | 100 |
| Paz con prioridades invertidas | 40, aplazada | 90, reservada | 150 |
| Guerra | 90, aplazada | 100 efectiva, reservada | 150 |

En ambos órdenes de presentación se obtiene el mismo resultado. Sin aviso, la reserva vence a los 60 segundos o antes si caduca un dato. Al alcanzar el límite se libera sin asignar a nadie de forma automática. Una declaración pendiente conserva la protección. La consulta puede avanzar el reloj simulado sin escribir. `segundo` se cuenta desde las 09:00 de Madrid del 1 de marzo de 2026. Si se omite se usa el último instante registrado. La fecha real de inserción se conserva aparte.

## Pruebas independientes

Cada prueba identifica una fuente de ensayo, su clave y el segundo observado. La hora física es opcional. Se admite que los informes lleguen desordenados y se rechazan datos futuros. Solo un vínculo explícito de cotejo atribuye un movimiento. Un mismo movimiento atribuido a dos operaciones envía ambas a revisión. Dos viajes que comparten turno mantienen sus propias pruebas, carga, huecos y mercantes.

El [motor](../src/plan-engine.mjs) separa las observaciones de los efectos. Para cada movimiento y material se contabiliza un solo débito si se prueba el gasto o la recepción, y un solo ingreso si se acredita la recepción. Una entrega sin prueba de salida no inventa la hora ni la confirmación de salida. Un mercante deja de estar retenido al cerrar el viaje, pero sin acreditación de disponibilidad queda por confirmar. Al caducar los datos, los valores asignables pasan a cero por prudencia. No implica que se hayan agotado los saldos.

El plan `materiales` reutiliza las rutas ficticias del ejemplo H3.4. Este lleva 320 de mármol de A a B. Oeste lleva 820 de azufre de C a D. La recepción de Este deja intactos los dos barcos, la carga y los huecos de Oeste.

**Límites de este ensayo.** Cada nombre de plan abre un escenario independiente. Las ramas no comparten un inventario real entre sí ni con V-001. Cada plan conoce una ronda inicial de hasta ocho solicitudes, una captura de apertura, un material por viaje, hasta diez pruebas por lote y hasta 64 cambios. Cada evidencia se trata como dato sintético declarado con procedencia compatible. Quedan fuera la adquisición de pruebas del juego, las acciones externas y la reanudación tras perder la base.
