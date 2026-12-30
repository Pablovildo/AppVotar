# Resultados por sexo, edad, ciudad y provincia

**Estado: aprobado y programado** en la entrega 5. La revisión está en `packages/cripto/src/plan.ts`.

## El problema

Una tabla con grupos grandes puede ser segura sola y peligrosa junto a otra. Ejemplo: el bloque 1 tiene 50 votos y Salta tiene esos mismos 50 más uno. Las dos sumas cumplen el mínimo, pero al restarlas aparece el voto de una persona.

## Qué se va a ver

Después del cierre, y solo si la consulta lo habilitó antes de publicarse, hay una tabla por dimensión. Nunca hay cruces, como "mujeres de Salta".

| Dimensión | Grupos | Si un grupo no llega al mínimo |
|---|---|---|
| Sexo | F, M, X | Se une al más chico de los otros |
| Edad | 16-29, 30-44, 45-59, 60 o más | Se une al tramo vecino |
| Provincia | Las 24 | Pasa a "Otras provincias" |
| Ciudad | Las de cada provincia | Pasa a "Resto de" esa provincia |

- Si "Otras" o "Resto" tampoco llega, se le suma el siguiente grupo más chico.
- Si queda un solo grupo, la tabla no se publica y se explica por qué.
- El mínimo es configurable, desde 50.

**Sexo X.** Va a quedar casi siempre por debajo del mínimo. No alcanza con esconderlo: se deduce restando F y M del total. Las únicas salidas son unirlo a otro grupo o no publicar la tabla. Se une y se dice en el nombre, por ejemplo "M y X".

## Cómo funciona

1. **Antes de votar,** la persona ve qué datos se van a usar para las tablas.
2. **Al cerrar,** el servicio de votación le pide los grupos al de identidad. Identidad agrupa los chicos y entrega solo el grupo final. Quien vive en un pueblo figura como "Resto de Salta", no con su ciudad.
3. **Se arma un único plan** con todas las tablas juntas.
4. **Cada custodio revisa el plan en su equipo** antes de firmarlo:
   - cada voto está una vez en cada tabla, y son los mismos votos de los bloques;
   - ningún grupo está por debajo del mínimo;
   - ninguna combinación de dos tablas, incluidos los bloques ya publicados, aísla a menos personas que el mínimo;
   - una búsqueda sobre todas las tablas juntas tampoco encuentra una combinación así.
5. **Cada custodio acepta un solo plan por consulta,** y lo anota en disco. Rechaza cualquier otro, aunque sea seguro por separado.
6. Cuando suficientes custodios firmaron el mismo plan, abren las sumas y se publican todas las tablas juntas. En ese momento el servicio de votación borra qué voto estaba en cada grupo.

Identidad responde por una sola lista de votantes en cada consulta, para que nadie averigüe datos de personas preguntando de a poco.

Cuando una combinación incluye bloques, el mínimo que se exige es el menor entre el de los grupos y el tamaño del bloque: los bloques ya son públicos.

Si el plan no pasa la revisión, se quita una tabla y se arma de nuevo, antes de mostrarlo a los custodios. El orden para quitar es ciudad, provincia, edad y sexo.

**Grupos unánimes.** Si en un grupo todos eligieron lo mismo, se sabe el voto de cada integrante. Esconder solo ese grupo no sirve, porque se deduce del total. Para esa pregunta se oculta la tabla completa.

## Qué se probó

Se simularon 16 votaciones de 120, 300, 1.000 y 3.000 personas, con mínimo de 50 y bloques de 50. En todas, la combinación más débil encontrada junta a 50 personas o más. También se armaron dos casos peligrosos a propósito, y los dos se detectaron. En uno, tres tablas eran seguras de a pares pero juntas aislaban a una persona: por eso hace falta la segunda revisión.

| Votos | Grupos de edad | Provincias | Ciudades |
|---|---|---|---|
| 120 | 1 o 2 | Sin tabla | Sin tabla |
| 300 | 4 | 2 | 2 |
| 1.000 | 4 | 5 o 6 | 7 a 9 |
| 3.000 | 4 | 16 o 17 | 27 o 28 |

La versión programada se midió aparte con 14 casos de 300 a 20.000 votos: todos pasaron la revisión, en menos de 6 segundos. Además hay que verificar cada voto que el custodio no haya firmado antes, a cerca de 1 milésimo de segundo por voto en un equipo de 4 núcleos.

La distribución de personas es inventada: sirve para probar la regla, no para predecir una consulta real.

## Límites

- **La revisión de a dos tablas es exacta. La de todas juntas es una búsqueda:** puede encontrar un problema, no demostrar que no exista. Debe revisarla la auditoría externa.
- **Baja un poco la separación actual.** Desde el cierre hasta que se publican las tablas, el servicio de votación ve el grupo final de cada voto cifrado. También lo ven los custodios al revisarlas. No ven nombre, DNI ni qué votó.
- **Identidad se entera de quiénes votaron.** Ya sabe quiénes pidieron permiso para votar, que es casi lo mismo.
- **Las tablas dependen de los datos de identidad.** Los custodios pueden comprobar que un plan es seguro, no que las personas estén en el grupo correcto.
- **Hasta 800 bloques y grupos en total.** Con más, no se publican tablas. Una consulta grande necesita bloques más grandes: con bloques de 1.000 alcanza para cientos de miles de votos.
- **Un grupo casi unánime sigue diciendo mucho** sobre sus integrantes. Con temas sensibles conviene subir el mínimo.
- **El servidor suma las partes de los custodios,** así que quien lo opera puede ver una tabla oculta por unánime.

## Cambios a los requisitos

- **RF-19** pasa de ocultar el grupo unánime a ocultar toda la tabla de esa pregunta.
- La regla "un custodio no abre dos conjuntos que se superpongan" tiene una sola excepción: el plan único revisado.
- Se quita la idea de publicar un compromiso con los grupos al votar. No mejora el secreto, y obligaría a mostrar la ciudad exacta para comprobarlo.
