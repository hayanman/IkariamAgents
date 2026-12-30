# H4.1 · Recuperar una operación sin repetir el envío

**¿Qué sigue comprometido en V-001?** A las 09:01:30 de Madrid se mantienen protegidos 240 de vino, espacio para 240 en B y un mercante. Hay un intento registrado y cero entregas acreditadas. Falta identificar el movimiento. Repetir el envío podría duplicarlo.

## Reproducir el caso

Desde la raíz del repositorio con Node 24, sin dependencias externas.

```sh
node ikanager/examples/operation-query.mjs
node ikanager/examples/operation-query.mjs --json
node --test ikanager/tests/operation-query.test.mjs
```

El [ejemplo](../examples/operation-query.mjs) prepara dos diarios en una carpeta temporal, cierra las sesiones y abre el primero por su referencia en otro proceso. El directorio se retira al terminar. Cada ejecución independiente genera referencias nuevas. Para conservarlas entre procesos, utiliza una carpeta que aún no exista.

```sh
node ikanager/examples/operation-query.mjs --prepare ensayo-h41
node ikanager/examples/operation-query.mjs --read ensayo-h41 V-001
node ikanager/examples/operation-query.mjs --read ensayo-h41 V-001 viaje
node ikanager/examples/operation-query.mjs --read ensayo-h41 V-001 alternativa
```

El primer comando imprime dos referencias. Se puede sustituir `V-001 viaje` por la referencia que empieza por `op_` para ir directamente a la ficha. La consulta por alias a secas devuelve las opciones autorizadas. La preparación llama una vez al simulador de ensayo. Las lecturas posteriores se limitan a consultar. El directorio contiene archivos privados, ligados a esta máquina. Conviene mantenerlo fuera del repositorio.

## Qué prueba el reloj

El 1 de marzo de 2026 a las 09:00 de Madrid, A tiene 1.000 de vino y debe conservar 600. B tiene 240 y capacidad para 640. Hay un mercante de 500. Un pedido de 240 cabe en el barco y deja 160 asignables en origen y 160 huecos en destino. La propuesta se registra al segundo 1 y la reserva al segundo 2. Son cálculos sobre una lectura de ensayo y una decisión interna.

| Rama | Instante de Madrid | Secuencia y versión | Vino protegido | Barcos retenidos | Interpretación |
|---|---|---|---:|---:|---|
| Sin intento | 09:00:59 | 3 y 2 | 240 | 1 | La reserva sigue activa. |
| Sin intento | 09:01:00 | 3 y 2 | 0 | 0 | Vence el plan. |
| Intento a las 09:00:03 | 09:01:30 | 4 y 3 | 240 | 1 | Falta identificar el movimiento. |
| Mismo intento | 09:30:00 | 4 y 3 | 240 | 1 | Caducan los datos. Persiste la incertidumbre. |

El paso del tiempo basta para cambiar una respuesta. Por eso el identificador de corte depende de la operación, el tipo de consulta, el contenido verificado y el instante. Si se aporta el corte de una respuesta anterior y hay diferencias, `summary.cut.changed` vale `true`. Se devuelve la ficha entera reevaluada con su hora. El mismo indicador puede deberse solo al reloj. En el ensayo del alias, la propuesta del escenario alternativo vence a los diez minutos para poder verla aún vigente a las 09:01:30.

## Contrato de lectura

El [adaptador](../src/operation-reader.mjs) separa las tareas del anfitrión y las del cliente.

1. El anfitrión inicializa un directorio SQLite privado con `createDirectory`. Registra una operación existente con `setReaders(file, ref, alias, subjects)`. La pareja diario y operación tiene una referencia pública estable. Una nueva lista de sujetos reemplaza los permisos. Una lista vacía revoca el acceso.
2. El anfitrión construye `operationReader({directory, authenticate, clock, archive, onError})`. Solo distribuye la función de consulta resultante. En cada solicitud, `authenticate()` aporta el sujeto, mundo, cuenta y, si procede, el cursor de la sesión. La hora se evalúa en el servicio, en UTC con precisión de un segundo. El ejemplo utiliza identidades ficticias y un reloj fijo.
3. El cliente entrega `{reference}` o `{alias, scenario?}` y opcionalmente `cut`. Los campos extra se rechazan. El servicio resuelve los permisos antes de enumerar coincidencias o abrir el diario. Ante dos coincidencias presenta solo las opciones autorizadas. Una identidad ajena y una referencia inexistente reciben la misma respuesta. Los errores internos quedan en el anfitrión.
4. El lector abre las bases en modo de lectura, coteja el diario con su control independiente y reconstruye las proyecciones en memoria. Evalúa una vez `review(state, at)` para la [ficha y el detalle](../src/operation-card.mjs). El resumen indica estado, carga, compromisos, vigencia de cada campo y comprobación pendiente. El detalle conserva la procedencia de las lecturas, horas de observación y registro, vigencias y hechos de la operación. Las unidades observadas se distinguen de los compromisos y de los ajustes contables posteriores.
5. Cada respuesta incluye `canWrite: false`. Si hay un cursor antiguo, el servicio exige sincronización y omite las cifras. La lectura no avanza el cursor. Una sesión de escritura H3.5 también rechaza una reserva desde ese punto antiguo.

| Respuesta | Uso |
|---|---|
| `current` | Ficha del diario contrastado al instante indicado. Puede contener lecturas caducadas. |
| `ambiguous` | Elegir un escenario o una referencia autorizada. |
| `unavailable` | No hay un resultado autorizado y comprobable. |
| `stale` | Recuperar primero el estado vigente por la vía de sincronización del anfitrión. |
| `historical` | Copia sin control externo. Antecedentes limitados, sin ruta ni disponibilidad. |
| `verified_archive` | Histórico cotejado. Conserva la hora del corte y remite al diario vigente antes de decidir. |

Para consultar un histórico, el anfitrión proporciona `archive` con `at` y una única fuente, `copy` (JSON exportado) o `file` (base ya restaurada). El control opcional `anchor` procede del punto confirmado por separado. La autorización se comprueba en el directorio incluso para un archivo histórico. El cliente no elige archivos, controles, permisos ni fechas. El anfitrión debe conservar también el instante original de evaluación, que no forma parte del control de secuencia de H3.5.

## Pruebas y límites

Las [pruebas locales](../tests/operation-query.test.mjs) reproducen P01 a P04. Comparan los archivos byte por byte y la exportación antes y después. Cubren dos reinicios, la revocación de permisos, datos parciales, copias alteradas o de otro diario y una evidencia nueva con el reloj inmóvil. Un vínculo único permite preguntar por la salida. Una salida acreditada exige comprobar la recepción. La liberación aislada del mercante deja la carga protegida.

El directorio, el reloj y la identidad son responsabilidades del anfitrión local de confianza. La identidad de la línea de comandos es ficticia. El ensayo no autentica usuarios de un servicio remoto. El acceso entre chats y la interfaz privada de móvil quedan para H4.3. H4.2 deberá validar el almacenamiento gestionado con sus propias pruebas de concurrencia, interrupción y restauración. El motor económico de H3.5 se mantiene intacto.
