# H1.5.6 · Comparar estrategias después de un turno manual

La pregunta práctica es si merece la pena volver a abrir todos los informes para averiguar qué se está transportando y cuánto queda. Hay tres resultados distintos que evaluar. Son la detección de viajes, el error de los saldos y el coste de obtener esa información. Reconocer un viaje no demuestra quién lo inició ni qué cantidad se puede gastar.

## Una visita, tres políticas

Antes de abrir la flota se fija una copia del inventario y se guarda el protocolo de prueba. Un aviso genérico del jugador abre la revisión. El aviso carece de ruta, mercancía y cantidades. Ninguna estrategia puede deducirlos del texto.

| Política | Información disponible | Vistas del ensayo |
|---|---|---|
| A · Lectura completa | Flota y los cinco informes de materiales. Cada informe incluye todas las ciudades. | 6 |
| B · Simulación sin consulta | Saldos iniciales, tasas y tiempo transcurrido. El aviso sigue pendiente. | 0 |
| C · Híbrida | Flota, dos informes elegidos de antemano mediante una regla y proyección de los restantes. | 3 |

El lector guarda primero la flota y la selección. Ordena los recursos por el exceso positivo de la carga visible sobre el tránsito anterior. Desempata por carga bruta y después por un orden fijo. Se trata de una prioridad de lectura. Una misma cifra de tránsito en dos visitas puede corresponder a viajes distintos.

La política C se cierra tras esos dos informes. Los otros tres se recogen únicamente para la referencia de A y la evaluación. Al calcular B y C, el evaluador solo comunica la hora de cada filtro para comparar instantes iguales. Nunca incorpora a sus predicciones el saldo de un filtro omitido. Si hay observaciones nuevas, se conservan todas en el registro real una vez finalizada la prueba.

**Límite operativo.** Para medir el error se permite proyectar saldos bajo tasas constantes, sin movimientos desconocidos y sin un límite superior observado. Esos supuestos permiten comparar métodos. El control habitual de Ikanager mantiene la revisión de envíos y las comprobaciones necesarias para gastar. El saldo proyectado por B no debe introducirse como lectura.

## Cómo se reconoce un transporte

1. **Comprobar el ámbito.** Verificar servidor, jugador, nombres de ciudades sin ambigüedad, hora y fase visible. El lector de este ensayo se limita a transportes propios en marcha, con carga desglosada y filas visibles. Si faltan datos o hay misiones de otro tipo, detener esta vía de importación.
2. **Interpretar cada fila.** Un mismo importe puede aparecer repetido en muchos iconos. Contarlo una vez por material dentro de esa fila. Conservar dos viajes iguales si ocupan filas diferentes. Comprobar la capacidad ocupada y el reparto de los mercantes. Los barcos sin clasificar se informan aparte.
3. **Contrastar con el inventario.** Sumar las cargas por recurso y comparar con el tránsito del informe correspondiente. En el origen se contrasta el saldo proyectado menos el observado con la carga. Si se agrupan varios viajes, sumar sus líneas antes de comparar. Una diferencia de saldo por sí sola puede deberse a un gasto, un saqueo o un cambio de tasa.
4. **Esperar una prueba de recepción.** La cuenta atrás permite planear una comprobación. El aviso del Intendente aporta el origen, el destino, el contenido y el minuto de la llegada. Verificar la zona horaria del día del aviso. La ventana de la prueba permite dos minutos de diferencia respecto a la llegada prevista y conserva la resolución de un minuto del informe. Se exige un cruce único en ambos sentidos.
5. **Conciliar una sola vez.** La referencia de una fila de la flota se conserva en esta revisión. No hay garantía de que otros paneles usen la misma clave. El cruce previo vincula la recepción al viaje existente. La clave del efecto contiene mundo, cuenta, movimiento, fase y material. Un aviso repetido no genera otra entrega. Una lectura posterior a la recepción ya incluye el importe. El regreso de los barcos exige evidencia propia.

Si dos avisos encajan con un movimiento o dos movimientos encajan con un aviso, queda una revisión pendiente. Una salida visible no permite fechar el débito. Un informe con precisión de minutos se registra con una cota temporal de observación, sin inventar segundos. El revisor puede cerrar el aviso general tras comprobar las coincidencias, los saldos actualizados y las incidencias que queden. El código de comparación no lo cierra por sí solo.

## Medición reproducible

- **Error global ponderado (WAPE).** Suma de errores absolutos dividida entre suma de saldos observados. Si el denominador es cero, queda sin definir. El error medio absoluto (MAE) mantiene las unidades originales. Registrar también la mayor sobreestimación y la cobertura del margen diario proporcional al tiempo.
- **Error de las predicciones.** Publicar por separado los saldos que cada método estimó. El error de A frente a sus propias lecturas es cero por construcción. El control útil para el destino es una lectura nueva posterior a las entregas. Antes de recibirlas se fijan saldo inicial, hora, tasa neta y suma de entradas esperadas. Si hay posibles topes o agotamiento, usar el motor por tramos.
- **Viajes.** Comparar los candidatos con avisos independientes posteriores. Registrar aciertos, falsos positivos y omisiones dentro de la ventana visible. Si no hay candidatos, la precisión de detección queda indefinida. El control puede omitir viajes anteriores o avisos que ya no están en la pantalla.
- **Coste.** Separar sesiones, vistas lógicas, peticiones de red medidas y mensajes enviados al modelo. Una vista no equivale a una conexión de red. Contar con el mismo vocabulario los datos serializados por política y el recibo alternativo. Excluir del coste operativo los filtros adicionales de auditoría e indicar cuánto se añadió. Dividir las vistas por viajes corroborados solo si el denominador es positivo.

### Probar sin cuenta

Desde la raíz del repositorio con Node.js 24 se pueden ejecutar los siguientes casos con datos ficticios.

```sh
node --test ikanager/tests/evaluation.test.mjs
node --test ikanager/tests/*.test.mjs
```

El ejemplo de dos ciudades oculta tres materiales y modifica un control oculto. Las predicciones de C deben permanecer idénticas aunque su error cambie. Otro caso introduce dos viajes de igual carga. El conciliador se abstiene de asignarles un único aviso. Las pruebas de SQLite reimportan salidas y recepciones y comprueban que la última lectura cubra los efectos ya contabilizados.

[Adaptador de flota](../src/fleet.mjs) · [Evaluador](../src/evaluation.mjs) · [Pruebas](../tests/evaluation.test.mjs) · [Registro de envíos](envios.md) · [Persistencia](persistencia.md)
