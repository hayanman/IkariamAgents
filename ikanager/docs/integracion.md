# H1.5.5.3 · Del navegador en la nube a SQLite

**Decisión.** Durante un turno con espacio compartido, el controlador del navegador deposita un archivo privado. Un proceso de Node valida la entrega y escribe en SQLite. El modelo recibe la confirmación y un resumen, con la opción de pedir después un dato concreto. Toda la navegación de este subhito es de lectura.

## Qué problema resuelve

Si el modelo lee las filas de cada ciudad para escribirlas en otra herramienta, el coste del intercambio crece con el imperio. En este diseño la cantidad de filas afecta al archivo y al trabajo del programa. El resumen de cobertura crece mucho menos. La ventaja desaparece si se imprime el archivo para inspeccionarlo en cada visita.

Hay tres costes independientes. El número de aperturas se reduce consultando primero lo guardado. La cantidad de texto para el modelo se reduce dejando las filas en el programa. La duración de cada visita depende también de la autenticación, la interfaz y la espera hasta que termina de actualizarse.

| Integración estudiada | Ventaja | Límite y decisión |
|---|---|---|
| Captura visual o texto de página | Permite diagnosticar una pantalla nueva | El detalle llega al modelo. Reservarlo para investigar fallos. |
| Pasar filas en JSON o en columnas compactas | Funciona cuando solo hay un canal de texto | Crece con filas y vistas. El [formato compacto](../src/material-batch.mjs) es una alternativa de emergencia. Hay que transportar también la evidencia de renovación y verificar la cuenta. |
| Ejecutar navegador, recolector y base en un único proceso | Evita la copia entre programas | Requiere que el controlador tenga acceso al código y a SQLite. La página y su controlador viven en contextos distintos. Evitar acoplar la base al navegador. |
| **Archivo de entrega y SQLite en el entorno de cálculo** | Admite reintentos, conserva las filas fuera del texto del modelo y funciona sin servicio propio | Se ha demostrado en una sesión con almacenamiento compartido. Hay que comprobar esa capacidad en cada entorno. |
| Extensión con IndexedDB o SQLite en el navegador | Permite conservar observaciones cerca de la interfaz | Depende de la instalación, el origen, el perfil y la continuidad del navegador. La base del proyecto seguiría necesitando una vía de importación. |
| Exportación oficial o WebMCP | Podría sustituir el lector de pantalla si el juego ofreciese las operaciones necesarias | En la pestaña ensayada no se encontró una herramienta para el inventario completo. Nunca dar por supuesto un contrato de servidor a partir de una pantalla. |
| Herramienta alojada con base persistente, por ejemplo en ChatGPT Sites | Útil si varios procesos necesitan coordinarse o consultar el mismo estado | Requiere una vía autorizada para recibir los datos, autenticación, revisión de cuotas y gestión de escrituras simultáneas. Alojar la base por sí solo no da acceso a la pestaña. |

La prueba sustenta la cuarta opción. El [navegador en la nube](https://help.openai.com/en/articles/20001280-using-cloud-browser-in-chatgpt) se ejecuta en otro equipo. La disponibilidad de `/workspace/shared` se comprobó en la sesión concreta mediante la capacidad de archivos compartidos y una entrega real. Una ruta igual en dos equipos, por sí sola, no demuestra que apunten al mismo almacenamiento.

## Qué hace cada parte

1. **Consultar primero.** El [recolector](../src/collector.mjs) puede calcular `brief` con el perfil y el plazo de vigencia. Si la información basta para la decisión, no hace falta visitar el juego. Una lectura oportunista solo renueva los campos acreditados. El plazo económico de 24 horas es configurable y una decisión delicada puede exigir uno menor.
2. **Comprobar el origen.** El perfil privado se prepara con información previa de confianza. El [controlador](../src/producer.mjs) verifica el mundo y el jugador antes y después de leer. El receptor contrasta la identidad y el conjunto exacto de ciudades. Si se funda otra ciudad hay que verificarla antes de cambiar el perfil.
3. **Extraer lo imprescindible.** El [lector](../src/visible-material.mjs) proyecta la tabla visible en español. Conserva identificadores, cantidades, tasas, controles, recurso y reloj. Para un total abreviado comprueba la ayuda emergente y que las filas sigan iguales. No necesita capturas de pantalla, cookies, HTML ni respuestas de red.
4. **Distinguir una apertura de una vista retenida.** La navegación aporta `opened` tras una apertura confirmada, `filter` tras cambiar material o `retained` cuando la tabla ya estaba ahí. El reloj avanza incluso con una tabla antigua. Una vista retenida solo sirve de referencia. El cambio de filtro exige material y filas compatibles y al menos un saldo distinto. Si dos recursos tuvieran saldos idénticos se requiere una reapertura comprobable. Ante una transición, volver a leer primero la misma vista.
5. **Entregar una vez.** El [intercambio](../src/exchange.mjs) escribe `data.json` en una carpeta nueva. Al acabar crea un archivo vacío `ready`. El receptor espera esa señal durante un máximo configurado de dos minutos por defecto. Comprueba la carpeta local, sin contactar con el juego. Con el modo de archivo directo, el productor comunica la ruta una vez terminada la escritura.
6. **Validar antes de guardar.** Se verifica el formato, la identidad, el orden de los tiempos y la suma exacta de depósitos más tránsito. Los límites son 256 KiB por archivo y 64 lecturas por secuencia. Se rechazan archivos truncados, enlaces simbólicos al archivo y campos imprevistos. La marca acredita el fin de escritura en un entorno de confianza. No autentica a un tercero.
7. **Guardar todas las observaciones válidas en una transacción.** La revisión incluye vista e instante de observación al segundo, dentro de la cuenta y el mundo. Si se repite, se comprueban los campos y los totales. Una colisión revierte todas las observaciones del lote. La primera recepción se conserva. El perfil inicial de ciudades se prepara por separado. La hora observada procede de la vista confirmada, sin garantía del instante exacto en que el servidor calculó los saldos.
8. **Devolver un recibo y salir.** El [receptor](../bin/receive.mjs) informa de vigencia, registros nuevos, repetidos y vistas retenidas. Si falta algo, el plan puede proponer la siguiente fuente. La cuenta de campos describe el objetivo económico configurado. No autoriza gastos ni atribuye un transporte a una ciudad. Un error de recepción exige comprobar el registro o repetir el mismo lote.
9. **Conservar una copia privada.** Cerrar la base, comprobar integridad y claves externas, guardar una copia consistente y ensayar la restauración. Si varias sesiones comparten una copia, antes de sustituirla debe comprobarse su versión. La ruta de intercambio es temporal.

## Prueba reproducible con dos ciudades ficticias

Desde la raíz del repositorio con Node.js 24 en Linux se pueden ejecutar el [ejemplo](../examples/exchange.mjs) y las [pruebas](../tests/exchange.test.mjs).

```sh
node ikanager/examples/exchange.mjs
node --test ikanager/tests/exchange.test.mjs
node --test ikanager/tests/*.test.mjs
```

El vino total del ejemplo sigue en 2.090 unidades. Una tabla retenida muestra 2.000 y 90 en las ciudades. La apertura comprobada muestra 1.600 y 90, con 400 en tránsito. La suma coincide en ambas pantallas. Solo la segunda actualiza los saldos. Se guardan cinco observaciones, dos saldos, dos consumos y una producción. Al repetir la entrega se insertan cero. El abridor de vistas sigue siendo responsable de acreditar que ha abierto o actualizado el informe.

## Integración durante una visita

Ejemplo de `perfil.json` ficticio, que en uso real se conserva fuera del repositorio. `ageLimitSeconds` define la antigüedad admitida. `premium` permite al planificador considerar informes que requieren esa modalidad. Una producción desconocida y una tasa cero tienen significados distintos.

```json
{
  "binding": {"host": "mundo.example", "player": "Ejemplo"},
  "account": {"worldId": "mundo", "accountId": "cuenta"},
  "cityIds": ["13", "47"],
  "productionByCity": {"13": ["wood", "wine"], "47": ["wood", "marble"]},
  "ageLimitSeconds": 86400,
  "premium": true
}
```

En el entorno de cálculo, reservar una ruta de entrega nueva bajo la raíz compartida comprobada. La carpeta final la crea el receptor. La base se conserva fuera de esa carpeta. Ejemplo de dos modos alternativos.

```sh
# Esperar a que el productor cierre la entrega y después terminar.
node ikanager/bin/receive.mjs perfil.json datos.sqlite --once /workspace/shared/ejemplo-nuevo

# Importar una entrega cuya escritura ya ha concluido o reintentarla.
node ikanager/bin/receive.mjs perfil.json datos.sqlite /workspace/shared/ejemplo-nuevo/data.json
```

En el controlador, cuando el entorno permite cargar el adaptador y ofrece los métodos de pestaña correspondientes, la secuencia es la siguiente. La navegación se realiza con los controles de la interfaz. El prefijo `tab` representa la pestaña ya seleccionada.

```js
import {materialSession} from './ikanager/src/producer.mjs';
const lectura = materialSession(perfil);
// Tras abrir el informe de vino y comprobar la actualización:
await lectura.observe(tab, 'wine', 'opened');
// Si el plan pide madera, después de cambiar el filtro en pantalla:
await lectura.observe(tab, 'wood', 'filter');
// Cuando el receptor ha creado la carpeta y el lote está completo:
await lectura.deliver('/workspace/shared/ejemplo-nuevo');
```

Cuando el controlador y el código del repositorio están separados se puede implementar el mismo contrato con las operaciones admitidas por el controlador. Se ensayó la lectura y escritura directa desde el navegador real y se probó el adaptador empaquetado con una pestaña simulada. La recepción automática se verificó reutilizando en memoria los informes del ensayo. La prueba no instala código en el juego ni mantiene un servicio activo entre turnos.

## Medición y límites

- Medir por separado la representación de las filas, los mensajes operativos y el coste total del turno. Para comparar texto, fijar un vocabulario y la serialización exacta. La confirmación del controlador y el recibo responden a la pregunta de cobertura. Quien necesite todos los valores puede usar el archivo local.
- El resultado de una herramienta puede ser visible para el modelo aunque sea JSON. Una interfaz de plugin puede reservar metadatos para su componente. Eso requiere una integración explícita con el origen.
- Diferenciar vistas, aperturas lógicas y peticiones HTTP. Cambiar cinco filtros no demuestra cuántas solicitudes ha atendido el servidor. El almacenamiento temporal tampoco garantiza persistencia entre sesiones.
- Los datos de la prueba real, sus fechas y la copia de SQLite permanecen en el archivo privado del proyecto. La siguiente evaluación deberá comparar decisiones correctas, errores y consumo completo en las mismas condiciones.

## Referencias

- [Playwright · Contextos de ejecución](https://playwright.dev/docs/evaluating) y [Chrome · WebMCP](https://developer.chrome.com/docs/modern-web-guidance/guides/webmcp/webmcp).
- [MDN · IndexedDB](https://developer.mozilla.org/en-US/docs/Web/API/IndexedDB_API) y [SQLite · Persistencia web](https://sqlite.org/wasm/doc/trunk/persistence.md).
- [SQLite · Confirmación atómica](https://www.sqlite.org/atomiccommit.html).
- [OpenAI · Alojamiento de plugins](https://help.openai.com/en/articles/20001547-hosting-a-plugin-with-chatgpt-sites), [recursos de Sites](https://help.openai.com/en/articles/20001339-creating-and-using-chatgpt-sites) y [salidas de las herramientas](https://developers.openai.com/plugins/reference).
- [OpenAI · Recuento de tokens](https://developers.openai.com/cookbook/examples/how_to_count_tokens_with_tiktoken/).
