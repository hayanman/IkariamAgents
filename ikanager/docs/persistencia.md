# H1.5.5.4 · Recuperar una sesión sin abrir el juego

**Pregunta de arranque.** ¿Qué se sabía al cerrar la sesión anterior, qué ha quedado en duda y qué hace falta comprobar antes de decidir?

El primer paso de una visita es `start`. El resultado depende del índice privado, la copia confirmada, el reloj y las evidencias del registro. El historial conserva sus horas originales. El arranque nunca emite una orden de juego ni inicia una visita al navegador. Si faltan datos devuelve una propuesta de revisión.

## Diseño

| Elemento | Función |
|---|---|
| Código de la rama Ikanager | Define el esquema compatible, el formato de copia y los cálculos. Solo usa ejemplos ficticios en el repositorio. |
| Índice privado `<alias>-Inicio.json` | Indica qué generación está confirmada, su huella SHA-256, la identidad de los archivos, el perfil esperado y la generación anterior. Guarda además una alerta mínima de envíos pendientes para una recuperación parcial. |
| Archivo inmutable por generación | Incluye `estado.sqlite`, `perfil.json` y `control.json`. El control vincula la copia a su predecesora y contiene el recuento por tabla, las huellas lógicas y el último instante registrado. |
| Carpeta de sesión | Incluye una copia de trabajo, el perfil y la referencia de partida. Es temporal. Se puede descartar después de confirmar el guardado. |
| Recibo | Es la salida normal para el modelo. Los registros completos y las referencias privadas permanecen en el programa. |

El índice es el punto de confianza del almacenamiento privado. Las huellas detectan diferencias respecto de ese índice. No protegen frente a alguien con permiso para reescribir todos los objetos. El ZIP está comprimido y carece de cifrado propio. Mantener el índice, los archivos y la carpeta de trabajo fuera del repositorio.

## Arranque

1. El [controlador](../src/session-host.mjs) obtiene los metadatos de la carpeta de la cuenta y localiza un único índice por ruta exacta. Rechaza listados incompletos o ambiguos.
2. El [comando de sesión](../bin/session.py) resuelve el archivo indicado en el índice por nombre, identidad y versión. No elige el último ZIP por fecha. Una copia que quedó a medio publicar no puede convertirse en la activa por sí sola.
3. El [lector de copias](../src/checkpoint.py) comprueba huella, formato, perfil, nombres de miembros, esquema SQLite, integridad, claves externas, ámbito, ciudades y cronología. Extrae solo los miembros previstos a archivos con nombres fijos. No abre la base con un inicializador que pueda rellenar tablas ausentes.
4. Si el archivo falta o falla su huella, prueba la referencia anterior. La recuperación de emergencia queda en modo de consulta histórica, con cero campos habilitados para decidir. Si falla también el respaldo, se interrumpe el arranque. Un cambio de cuenta, identidad remota o esquema exige revisión.
5. Con la base abierta para lectura, el [resumen](../bin/recovery.mjs) calcula la antigüedad de cada campo y reconstruye las evidencias de movimientos. El informe de control usa la época de la observación. Copiar o volver a abrir un archivo no rejuvenece las cifras.
6. El controlador comprueba si ha cambiado la versión del índice durante la carga. Si ha cambiado, la carpeta se descarta para la toma de decisiones y se abre una sesión nueva.

### Qué significa un aviso manual

Si el jugador dice que envió recursos pero desconoce el detalle, el [registro del aviso](../bin/manual.mjs) añade una única evidencia de sesión con actividad de transporte. La fecha corresponde al aviso. Un identificador estable permite reintentar el registro. Faltan las cantidades, la ruta, los barcos y las horas físicas del viaje.

El inventario queda intacto en disco. En la consulta operativa, los saldos anteriores o simultáneos al aviso pasan a revisión y dejan de aportar valores disponibles. Las tasas siguen su propio plazo. Un saldo posterior renueva solo el dato medido. La comprobación de movimientos se tramita aparte. Un aviso agregado no crea por sí solo un viaje, un descuento, una entrega ni un crédito en destino.

El recibo sugiere primero `merchant`, la flota mercante. El [registro de eventos](../src/shipment-events.mjs) acepta una revisión documentada `session_review` con referencia al aviso, fecha posterior y fundamento. Debe incorporarse después de contrastar el conjunto y registrar las evidencias correspondientes. No se debe cerrar el aviso solo por antigüedad, por haber visto un saldo nuevo o por abrir la flota. Las proyecciones de transporte quedan pendientes mientras falte esa revisión. El cierre tampoco renueva los saldos antiguos.

## Guardado

1. Terminar las escrituras locales y mantener la sesión sin nuevos cambios mientras se publica. La [API de copia de SQLite](https://www.sqlite.org/backup.html) genera una instantánea coherente. La prueba incluye un diario WAL con una transacción confirmada y otra pendiente.
2. Comparar el historial lógico de todas las tablas con el de partida. Una sesión sin cambios no crea un ZIP. Este formato admite nuevos registros y rechaza la pérdida o alteración de filas previas. Una migración de perfil o de esquema requiere una versión explícita.
3. Comprimir y comprobar el nuevo archivo. Publicarlo con una identidad nueva y verificarlo leyéndolo del almacenamiento de destino.
4. Volver a contrastar el índice y el estado de trabajo. Actualizar el mismo índice exigiendo su identificador y la versión de apertura. Si otro escritor se adelantó, conservar su versión y volver a procesar los registros pendientes por sus claves de evento. No hay fusión automática de bases divergentes.
5. Considerar terminada la publicación cuando se confirma la versión. Un retraso de visibilidad del catálogo solo provoca nuevas lecturas acotadas. Si se interrumpió después de crear el ZIP, se puede reanudar con el recibo de ese archivo. Ante una escritura de resultado incierto se comprueba primero el destino.

Una caída antes de confirmar el índice deja activa la generación anterior. Una intervención puede perderse si únicamente se guardó en un directorio temporal que desaparece. Por eso se debe cerrar y confirmar un corte después de recibir evidencia relevante y antes de descartar la sesión.

## Cómo se integra en un turno

Se ha probado en Linux, con Node.js 24 y Python 3.12 con SQLite y JSON integrados. Los ejecutables solo requieren sus bibliotecas estándar. El adaptador de almacenamiento pertenece al anfitrión y se ejecuta en una sesión activa.

```js
import {sessionHost} from './ikanager/src/session-host.mjs';
const sesiones = sessionHost('Ikanager-Ejemplo', {catalog, run, upload});
const result = await sesiones.start('private/turno-nuevo');
// Comprobar result.estado, result.revisarEnvios y los campos pendientes.
// Procesar aquí las nuevas evidencias locales y terminar las escrituras.
const confirmed = await sesiones.save('private/turno-nuevo');
```

| Función inyectada | Contrato |
|---|---|
| `catalog()` | Lista completa y reciente de la carpeta privada `/Ikanager`. Cada archivo incluye `path`, `kind`, `name`, `library_file_id`, `file_id`, `version_id` y `size_bytes`. |
| `run(args, list)` | Ejecuta el comando con `args` como vector. Para `start` y `propose` pasa la lista íntegra por entrada estándar y un descargador del entorno con `--download`. Para `prepare` usa solo la sesión. Devuelve el JSON del comando o propaga el error. |
| `upload(work, name, condition)` | Publica el archivo de `salida`. Con `create` crea una vez. Con `replace` exige en el almacenamiento el ID y la versión indicada en el mismo acto de sustitución. Devuelve `{id, version}` con versión textual. |

El descargador recibe `{result, selection, destination}` por entrada estándar, escribe debajo de la carpeta temporal y conserva los atributos de identidad y versión del archivo. La función `start` necesita acceso al almacenamiento privado. Los archivos ya descargados también admiten la modalidad local, sin red. Tras el alta inicial, la cuenta se abre por su alias. El alta se reserva a una única inicialización desde una copia previa comprobada.

### Ejemplo local

Con un archivo inicial del formato de H1.5.5.3, el directorio privado contiene un ZIP con una sola base SQLite y su perfil. Las rutas que siguen son ficticias. En este ejemplo las carpetas `private` y `private/archivo` ya existen y los directorios individuales de trabajo son nuevos.

```sh
# Migración única desde la copia de confianza.
python3 ikanager/bin/session.py start Ikanager-Ejemplo private/alta --folder private/archivo --seed Ikanager-Ejemplo-inicial.zip
python3 ikanager/bin/session.py save private/alta --folder private/archivo

# Nuevo turno y registro opcional de un aviso de transporte sin detalles.
python3 ikanager/bin/session.py start Ikanager-Ejemplo private/turno --folder private/archivo
node ikanager/bin/manual.mjs private/turno aviso-1 2025-01-03T10:05:00Z
python3 ikanager/bin/session.py save private/turno --folder private/archivo
python3 ikanager/bin/session.py start Ikanager-Ejemplo private/siguiente --folder private/archivo
```

El receptor del subhito anterior admite `perfil.json` y `estado.sqlite` de una sesión ordinaria. En modo de respaldo o simulación, no invocar el receptor ni los módulos de escritura. El cierre de esas sesiones está deshabilitado. Cada nueva recuperación usa una ruta nueva.

### Reproducir la prueba sin una cuenta

```sh
node --test ikanager/tests/session.test.mjs
node --test ikanager/tests/*.test.mjs
```

Las [pruebas](../tests/session.test.mjs) crean su propio archivo inicial, restauran en procesos independientes, ensayan envíos, corrupción, caducidad, cambios de versión, escrituras simultáneas y lecturas tardías. Aplicar `--at` simula un instante posterior al último registro. Es una modalidad de consulta sin guardado.

**Alcance.** No hay un proceso residente que se active al abrir cualquier conversación. El turno debe invocar el controlador y disponer del código y del almacenamiento autorizado. En la nube se comprobó la primera publicación y el arranque con su copia real. La carrera de escritores se probó en el proveedor local y con el rechazo simulado de una versión en el adaptador. La política de retención de generaciones antiguas queda pendiente. El índice solo selecciona la activa y la anterior. El límite de esta versión es de 64 MiB por archivo de copia y 256 KiB para el perfil.
