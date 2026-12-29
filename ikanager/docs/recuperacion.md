# H2.5 · Recuperar un transporte al cambiar de sesión

Una sesión reserva **320 de madera** en un mercante y guarda una copia. Después registra el intento y una consulta sin coincidencias. Al volver, otra sesión solo tiene la copia con la reserva. Si repitiera el envío, podría mover la madera dos veces.

El diario contiene dos entradas posteriores al guardado. La sesión nueva reconoce que le faltan, se pone al día y recupera el justificante. **El transporte sigue pendiente de identificar.** Saber cuál es el último intento y saber si llegó son preguntas distintas.

[Ejemplo](../examples/recovery.mjs) · [Diario](../src/attempt-journal.mjs) · [Control de vigencia](../src/session-head.mjs) · [Copias y comparación](../src/session-recovery.mjs) · [Pruebas](../tests/session-recovery.test.mjs)

Con Node 24, desde la raíz del repositorio, ejecutar los dos comandos en un entorno local.

```sh
node ikanager/examples/recovery.mjs
node --test ikanager/tests/session-recovery.test.mjs
```

## Qué se conserva

| Elemento | Contenido | Uso |
|---|---|---|
| Diario compartido · `sessions.transport.v1` | Identidad única, estado inicial de H2.2, historial ordenado, justificantes y huella acumulada | Único lugar donde puede confirmarse un intento de la sesión |
| Archivo de control · sufijo `.head.sqlite` | Identidad del diario, secuencia y huella de la última confirmación | Detectar la restauración parcial de cualquiera de los dos archivos |
| Referencia privada del anfitrión | Mundo, cuenta, identificador del diario, ruta e identidad de ambos archivos locales | Localizar el par original y rechazar un archivo ausente o sustituido |
| Copia portátil · `copy.transport.v1` | Estado inicial, entradas, secuencia y huella. Carece de rutas y de permisos de escritura | Recuperar el punto conocido al terminar una sesión |
| Huella de publicación | Valor de `checksum` custodiado por el anfitrión al confirmar la publicación de una copia | Contrastar el corte publicado desde otra conversación sin acceso al diario |

El alta es explícita y se hace **una sola vez** sobre una reserva o un estado inicial verificado. El anfitrión mantiene una referencia por cuenta y mundo. Una sesión ordinaria nunca crea un diario al arrancar. Se conserva la API de [H2.3](intentos.md) para sus ensayos de archivo único. Esos archivos siguen siendo independientes. La apertura antigua rechaza el modelo nuevo.

## Al abrir una sesión

1. Comprobar la referencia de la cuenta y la identidad de los archivos. Si se aporta una copia, reconstruir su estado desde las entradas, incluido el recálculo de cada justificante.
2. Leer el diario y el control bajo la misma transacción. Comprobar continuidad, índices, modelo, cuenta y suma acumulada. Exigir que ambos archivos coincidan.
3. Buscar en el diario el punto exacto en que se guardó la copia. Una secuencia menor solo significa que faltan entradas si también coincide la huella en ese punto. La hora del archivo y la cantidad de reservas no permiten escoger una rama.
4. Si el historial es anterior y compatible, mostrar el estado conocido en el diario y bloquear las escrituras hasta sincronizar la sesión. Volver a contrastar el punto actual bajo el bloqueo de escritura antes de cada cambio.

| Resultado | Significado | Acción permitida |
|---|---|---|
| `current` | La sesión conoce el último corte confirmado | Aplicar los controles ordinarios de H2.2 a H2.4 |
| `stale` | La sesión conserva una parte inicial exacta del diario | Consultar y llamar a `synchronize(at)` |
| `ahead` | La copia aporta más entradas que la referencia | Detener la recuperación y comprobar cuál era la referencia vigente |
| `diverged` | El contenido difiere en una secuencia común | Conservar las dos historias para revisión |
| `head_mismatch` | El control y el diario discrepan | Bloquear la apertura y revisar la restauración |
| `invalid_copy`, `foreign_account`, `foreign_journal` | Copia incompleta o de otro ámbito | Descartar su uso en esa sesión |
| `unbound`, `unavailable` | Falta una referencia fiable o uno de los archivos originales | Solo consulta histórica independiente |

Un error de integridad, acceso o transacción también interrumpe la operación. Nunca se elige la historia más larga ni se combinan dos ramas automáticamente.

## Uso del diario local

```js
import {createSessionJournal,openTransportSession} from '../src/attempt-journal.mjs';

// Solo en el alta del ensayo. El anfitrión conserva ref fuera de los respaldos.
const ref=createSessionJournal(path,account,initialSnapshot);

// En otra sesión se recibe la referencia del anfitrión y una copia opcional.
const session=openTransportSession(ref,account,previousCopy);
try {
  let view=session.review(now);
  if(view.recovery.status==='stale')view=session.synchronize(now);
  // Revisar view.operations, sus justificantes y las pruebas pendientes.
  const text=session.checkpoint();
} finally {session.close();}
```

- `review(at)` muestra el estado reconstruido del diario y la distancia entre las dos secuencias. Leer el estado conserva el bloqueo de una sesión atrasada.
- `synchronize(at)` adopta el último punto compatible después de una lectura correcta. Mantiene las horas de observación y los vencimientos. No inicia ninguna operación.
- `record`, `refresh`, `reserveBatch` y `checkpoint` rechazan con `stale_session` el uso de una sesión atrasada. `tryOnce` devuelve `blocked` con ese motivo y el siguiente paso `synchronize`. La secuencia de entradas avanza incluso si se registra una propuesta que deja intacta la versión de saldos.
- Después de sincronizar, la petición original con idéntico contenido devuelve `replay`. Otra clave de intento para la misma operación da `already_attempted`. Si únicamente existía una reserva, sigue siendo necesario comprobar su vigencia, versión, flota, carga, espacio y reglas.
- `checkpoint()` devuelve texto JSON. Solo el anfitrión decide dónde se publica. Copias y referencias contienen información privada.

### Conversación sin acceso a los archivos activos

`inspectSessionCopy(text,account,at)` muestra el historial de una copia validada con `canWrite:false`. Si el anfitrión conserva por separado la huella del último corte publicado, `recoverPublishedSession(account,at,{previous,confirmed,checksum})` comprueba la copia confirmada y su relación con la anterior. Informa de los compromisos en ese corte y de qué evidencia falta. Una huella incorrecta produce `unconfirmed`. Obtener la huella de la propia copia que se quiere verificar anularía el contraste.

Una publicación puede quedar por detrás del diario. Ninguna de las dos consultas offline ofrece saldos disponibles ni habilita el simulador. Para trabajar sobre el presente se vuelve a abrir la referencia activa. Una copia truncada o una discrepancia exige recuperar los datos de la fuente.

## Garantías verificadas y límites

Las dos bases SQLite del anfitrión se mantienen en el mismo directorio local. Se adjunta el control a la conexión y se exige el modo de diario `DELETE` y sincronización `FULL` en ambos archivos. El intento, la secuencia y la actualización condicionada del control se escriben en la misma transacción. Solo después de que se confirme la escritura se llama al simulador. Si la sesión se interrumpe después de guardar y antes de llamar, puede haber cero llamadas. [H2.4](evidencia.md) indica qué evidencia resuelve el resultado.

Las pruebas interrumpen procesos antes y después de confirmar, hacen competir dos sesiones, impiden actualizar el control y restauran solo uno de los dos archivos. También comprueban copias truncadas, más largas o incompatibles de igual longitud. La prueba local no demuestra tolerancia a un fallo físico del disco.

El anfitrión debe proporcionar el mismo par de archivos y una referencia fiable. Si se retroceden conjuntamente el diario, el control y todas las referencias independientes, el sistema carece de información para demostrar que existió una versión posterior. Las huellas detectan diferencias. No autentican a quien entrega una copia. El modelo presupone un almacenamiento local estable y una única alta por cuenta. Quedan fuera la coordinación distribuida de escritores, la integración con la base del imperio y cualquier conexión al juego.
