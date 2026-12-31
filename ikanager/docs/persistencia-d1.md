# H4.2 · ¿Qué queda guardado si se interrumpe una reserva?

A tiene 1.000 unidades de vino y debe conservar 600. En B caben otras 400 y hay un mercante. Si se aceptó una reserva por 240 pero la conexión se cortó antes de recibir el recibo, quedan **160 asignables en A, 160 huecos libres en B y cero mercantes disponibles**. El reintento debe averiguar qué sucedió antes de comprometer nada más.

## Cómo repetir la comprobación

Con Node 24, desde la raíz del repositorio y sin credenciales del juego, ejecutar las pruebas locales.

```sh
node --test ikanager/tests/managed-journal.test.mjs
```

El [doble local](../tests/managed-db.mjs) reproduce en SQLite la interfaz de preparación y ejecución por lotes que usa el adaptador. Las pruebas abren archivos nuevos, fuerzan errores intermedios, ensayan ambos ganadores y comparan los resultados con el motor local. La ejecución sobre D1 se realizó aparte en un entorno privado con los mismos datos ficticios.

Para contrastar una descarga del ensayo cerrado, guardar el JSON que devuelve el panel privado y ejecutar el verificador con su ruta.

```sh
node ikanager/examples/managed-check.mjs Ikanager-H4.2-Export.json
```

El [verificador](../examples/managed-check.mjs) calcula una referencia a partir del [escenario conocido](../examples/managed-fixture.mjs). Crea cuatro archivos SQLite temporales y reconstruye cada vista a su propia hora mediante el lector de H3.5. Compara los objetos completos antes de imprimir la tabla y borra los temporales al terminar. Una discrepancia termina el proceso con error. Esta comprobación solo acepta las variantes previstas del ensayo.

## Qué se escribe

El motor local prepara cada transición y sus compromisos. El [adaptador](../src/managed-journal.mjs) almacena el resultado en el [esquema D1](../src/managed.sql). El servidor selecciona el diario y la cuenta y solo usa transiciones del motor de confianza. Una transición incluye la secuencia, la versión y la huella anteriores, el nuevo hecho con su recibo, la huella resultante y los compromisos.

Una lectura recupera en el mismo lote cabecera, control, compromisos, hechos, recibos y estado de cierre. Verifica la secuencia del diario, la cadena de huellas, la correspondencia de los recibos y la referencia de los compromisos.

1. Si la clave ya existe y la entrada coincide, se devuelve el recibo registrado. Cambiar el contenido de esa entrada produce `key_reused`.
2. Para una clave nueva, el adaptador comprueba la versión y la secuencia. Vuelve a comprobarlas dentro del lote de escritura junto con el estado de cierre y el control.
3. En el mismo lote se guardan hecho, recibo, cabecera, compromisos y control. Si falla una condición, una inserción en `ik_guard` infringe su restricción y cancela el lote. Un cambio de cero filas por sí solo podría dejar que las demás sentencias se ejecutasen. Véase [D1 y la ejecución por lotes](https://developers.cloudflare.com/d1/worker-api/d1-database/#batch).
4. Tras un error se vuelve a leer. Una solicitud idéntica confirmada por otro escritor recupera su recibo. Una decisión sobre una versión antigua recibe `version_conflict` y exige volver a calcular.

## Resultados del ensayo gestionado

| Prueba | Cómo se provocó | Qué se observó |
|---|---|---|
| P05 | Un proceso registró la lectura y terminó. Otro la recuperó con un segundo perfil autorizado. | Coincidieron identidad, origen, unidad, valor, versión y las dos horas. El dato de las 08:59:53 se registró a las 09:00:00 de Madrid. Un perfil ajeno no recibió datos. |
| P06 | Fallo en la última sentencia del lote. En otra ejecución, respuesta vacía tras confirmar. | El primer caso conservó la secuencia 2 sin reserva. El segundo recuperó el recibo de la secuencia 3 y una única reserva de 240. Cambiar el contenido produjo un rechazo. |
| P07 | Dos peticiones simultáneas para reservar 240 o 300 desde la misma versión. También se forzó un fallo entre la cabecera y los compromisos. | En este ensayo se aceptó la de 240 y la de 300 recibió un conflicto. El fallo intermedio revirtió todos los cambios. |
| P08 | Restauración en dos destinos lógicos vacíos. | Ambos reprodujeron el original. Se rechazaron copias alteradas, divergentes, de otra cuenta o con compromisos distintos y se protegió el destino ya ocupado. |

El diario de concurrencia tiene dos propuestas y una reserva. Mide exclusión entre escrituras. La adjudicación por [prioridad](prioridad.md) sigue correspondiendo al motor antes de reservar. En el diario principal se registró además un intento ficticio con resultado desconocido. Una reserva confirmada en la base acredita la protección de los recursos. Para acreditar la salida o la entrega aún se requiere evidencia del movimiento.

## Alcance del cierre

El [banco de ensayo](../examples/managed-lab.mjs) usa perfiles ficticios bajo un único acceso privado y pasos predefinidos. Los errores fueron inyectados. Las dos restauraciones se hicieron en la misma base, con una tabla de control separada de la copia y con el original disponible. La referencia local se generó por separado. Quedan fuera el desastre regional, la pérdida conjunta de original y control, la autenticación entre cuentas reales y el rendimiento de diarios largos.

El cierre bloqueó nuevas escrituras del adaptador. La versión final del servicio conserva la consulta y la descarga. Ningún paso envía órdenes al juego. La consulta desde un nuevo chat se ensayará en H4.3.
