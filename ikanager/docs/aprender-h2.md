# Aula de H2 · ¿Puedo volver a enviar la carga?

**Objetivo.** Al terminar podrás leer el historial de un transporte, calcular qué sigue reservado y decidir el siguiente paso tras perder la conexión. Los datos son ficticios.

Una obra en B necesita 640 de madera. A tiene 1.000. El destino admite 1.500 y está vacío. Cuentas con dos mercantes de 540 unidades. Se preparan dos transportes de 320 en el mismo turno.

## H2.1 · Identificar lo que ocurrió

**Problema.** Aparece una recepción de 320. ¿Qué viaje llegó? Origen, destino, cantidad y turno coinciden. Usar esos cuatro datos como identificador puede cerrar ambos viajes con un solo recibo.

**Decisión.** Se divide la necesidad en tramos y se identifica cada operación. La primera cubre las unidades 1 a 320 y la segunda las 321 a 640. Se registra por separado el intento de cada una. Una prueba debe vincularse con su movimiento.

| Pregunta | Dato que la responde |
|---|---|
| ¿Para qué se pide madera? | Necesidad de la obra |
| ¿Qué parte del objetivo cubre el viaje? | Tramo de la necesidad |
| ¿Qué viaje estoy siguiendo? | Operación |
| ¿Cuándo se agrupó con otros trabajos? | Turno |
| ¿Se pudo emitir la orden? | Intento registrado |
| ¿Qué demostró el juego? | Evidencia vinculada a un movimiento |

**Coste.** Hay que conservar las claves al recalcular. Una segunda propuesta para las unidades 200 a 400 invade ambos tramos. Cambiarle el nombre a la propuesta no deja libres esas unidades.

## H2.2 · Proteger lo que ya se prometió

**Problema.** Otro proyecto ve las 1.000 unidades originales y pide 800. ¿Se las puedes ofrecer una vez reservado el primer viaje?

| Magnitud | Antes de reservar | Tras reservar el primer viaje |
|---|---:|---:|
| Madera observada en A | 1.000 | 1.000 |
| Madera disponible para otra decisión | 1.000 | 680 |
| Espacio comprometido en B | 0 | 320 |
| Mercantes utilizables | 2 | 1 |

**Decisión.** Se comprueban y reservan las tres magnitudes juntas. Las 800 ya no caben en la oferta de origen. El saldo observado sigue siendo 1.000 hasta la próxima lectura. Esto permite cancelar la reserva sin inventar una entrada de mercancías.

**Coste.** La versión global avanza al reservar. Si dos propuestas se calcularon sobre la misma versión, se vuelve a revisar la que pierde la prioridad. La disponibilidad de mercantes y la carga por barco pueden cambiar antes del intento.

## H2.3 · Elegir qué hacer tras un corte

**Problema.** Se pierde la conexión justo cuando se intenta enviar el primer transporte. Si la orden se guarda después de llamar al simulador, el proceso puede morir entre la llamada y la escritura. Al reiniciar parecerá que nadie lo intentó.

**Decisión.** Guardar primero el intento en el diario. Confirmada la escritura, solo quien la acaba de realizar pasa al simulador. **Idempotencia** significa aquí que repetir la misma petición recupera su decisión sin volver a iniciar el envío.

```mermaid
flowchart TD
    A["Abrir el diario vigente"] --> B{"¿Hay un intento?"}
    B -->|No| C{"¿Sigue válida la reserva?"}
    C -->|Sí| D["Guardar el primer intento"]
    C -->|No| E["Actualizar lecturas o replantear"]
    D --> F{"¿Escritura confirmada ahora?"}
    F -->|Sí| G["Llamar una vez al simulador"]
    F -->|Duda| A
    B -->|Sí| H{"¿Qué está acreditado?"}
    H -->|Nada concluyente| I["Investigar sin repetir"]
    H -->|Salida| J["Comprobar llegada"]
    H -->|Recepción| K["Cerrar solo este viaje"]
```

**Coste.** El sistema puede dejar pendiente una carga que nunca salió si el proceso se interrumpió justo después de guardar. Ese intervalo explica por qué un intento y una entrega son hechos distintos. La contrapartida es que perder la respuesta de una orden que sí salió tampoco provocará una segunda llamada.

## Autoevaluación

Antes de abrir cada respuesta, decide qué dato te falta y cuál sería la acción segura.

<details>
<summary>1. Ya han pasado dos horas y el mercante vuelve a figurar libre. ¿Cierro la obra?</summary>

Una prueba que identifica al mercante puede resolver su ocupación. La obra sigue pendiente de una recepción vinculada y del resto de sus materiales. Un contador general por sí solo ni siquiera identifica cuál de los dos viajes terminó.

</details>

<details>
<summary>2. Se reinicia el proceso y aparece una reserva vigente sin intento en el diario actual. ¿Puedo iniciar?</summary>

Sí, una vez revalidados el manifiesto, la versión, las reglas, las lecturas, la flota y el espacio. Si solo tienes una copia antigua, primero hay que aclarar cuál era la última versión.

</details>

<details>
<summary>3. Hay un intento y falta la respuesta. ¿Serviría cambiar el turno o asignar otro intento?</summary>

La operación ya conserva su intento. El cambio de turno deja intacto el historial. Con otra clave de intento se bloquea la solicitud y con la original se recupera el justificante. En ambos casos corresponde buscar pruebas.

</details>

<details>
<summary>4. Una salida está acreditada. El saldo de A ya figura en 680 tras el débito. ¿Cuánto queda disponible si solo se reservó el primer viaje?</summary>

Quedan 680 suponiendo que la lectura ya incorpora el débito y que no hay otros mínimos ni compromisos. Restar 320 otra vez daría 360 y contabilizaría dos veces la misma salida.

</details>

**Práctica.** Ejecuta `node ikanager/examples/attempts.mjs` y observa cuándo cambian los contadores de intentos, llamadas y entregas. Continúa con [identidad](operaciones.md), [reservas](reservas.md) y [el diario de intentos](intentos.md).

## H2.4 · Interpretar una búsqueda vacía

En el primer viaje, una búsqueda sin resultados deja la duda abierta. La reserva de 320 en origen, el espacio de 320 en destino y el mercante siguen protegidos. Una prueba de liberación de ese barco permite reutilizarlo, aunque siga faltando la confirmación de llegada de la madera. Un rechazo explícito sin efectos, vinculado a la orden exacta, permite estudiar una nueva operación tras actualizar los datos.

**Práctica.** En `node ikanager/examples/evidence.mjs`, compara el resultado de la búsqueda, el del rechazo ficticio y el de una salida que contradice ese rechazo. Consulta [qué demuestra cada prueba](evidencia.md).

## H2.5 · La reserva que reaparece al cambiar de sesión

Abres una copia de ayer. Conserva una reserva de 320 y cero intentos. El diario compartido registra dos novedades posteriores, el intento y la búsqueda sin coincidencias. La reserva aún estaría dentro de plazo.

<details>
<summary>¿Puedes iniciar el transporte desde la copia de ayer?</summary>

La copia se ha quedado atrás. La sesión bloquea el intento y pide sincronizar. Al actualizar, reaparece el justificante. La misma solicitud lo devuelve sin iniciar otro transporte. Hay que identificar el movimiento.

</details>

<details>
<summary>Dos copias contienen dos entradas cada una. ¿Sirve la de fecha más reciente?</summary>

Comprueba que pertenecen a la misma cuenta y al mismo diario. Compara el contenido con la referencia confirmada. Si los historiales difieren en un punto común, conserva ambas versiones para revisarlas. La fecha de descarga puede cambiar al copiar el archivo.

</details>

<details>
<summary>Solo queda una copia en otra conversación. ¿Qué puedes comunicar?</summary>

Puedes describir lo conocido al guardar, los compromisos de ese instante y qué evidencia faltaba. Para identificar el último corte publicado hace falta la confirmación independiente del anfitrión. La consulta de la copia es de solo lectura.

</details>

**Práctica.** Ejecuta `node ikanager/examples/recovery.mjs`. Busca las dos entradas pendientes, el bloqueo inicial y el único paso por el simulador. La [guía de recuperación](recuperacion.md) explica por qué sincronizar tampoco renueva los saldos.

## H2.6 · Dos sesiones, un solo transporte

Esta vez la obra pide 1.080 de madera. Hay dos mercantes comprados y otro temporal. Cada uno admite 540. La primera reserva cubre 900 y la segunda las 180 unidades restantes. Dos sesiones recuperan la primera reserva y se ponen al día antes de competir por iniciarla.

<details>
<summary>¿Qué sucede si ambas lo intentan un segundo antes de que caduque el bonus?</summary>

Una sesión confirma el intento. La otra detecta el avance del diario. Tras sincronizarse, puede recuperar el mismo justificante. Vencer el bonus después de iniciar el viaje deja un barco de déficit mientras sigan los dos compromisos.

</details>

<details>
<summary>¿Y si las dos esperan al segundo exacto de vencimiento?</summary>

Quedan dos barcos para tres compromisos. Ambas sesiones se detienen. Hay que revisar el reparto de la flota antes de intentar el primer viaje.

</details>

<details>
<summary>Llega tarde la confirmación de las 900 unidades y aparece dos veces. ¿Qué queda pendiente?</summary>

El mismo movimiento acredita una entrega. Tras renovar los saldos, las 180 unidades restantes siguen reservadas con un barco. Queda libre el otro mercante comprado. Volver a importar el total de ayer no recupera el bonus.

</details>

**Práctica.** Ejecuta `node ikanager/examples/limits.mjs` para trabajar con dos procesos. Con `--stress` participan ocho. Compara los [resultados y los dos errores encontrados](limites.md).
