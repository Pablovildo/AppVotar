# Resultados por sexo, edad, ciudad y provincia

**Estado: propuesta, sin programar.** Diseño de la entrega 5.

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

**Sexo X.** Va a quedar casi siempre por debajo del mínimo. No alcanza con esconderlo: se deduce restando F y M del total. Las únicas salidas son unirlo a otro grupo o no publicar la tabla. Se propone unirlo y decirlo en el nombre, por ejemplo "M y X".

## Cómo funciona

1. **Antes de votar,** la persona ve qué datos se van a usar para las tablas.
2. **Al cerrar,** el servicio de votación le pide los grupos al de identidad. Identidad agrupa los chicos y entrega solo el grupo final. Quien vive en un pueblo figura como "Resto de Salta", no con su ciudad.
3. **Se arma un único plan** con todas las tablas juntas.
4. **Cada custodio revisa el plan en su equipo** antes de abrir la primera suma:
   - cada voto está una vez en cada tabla, y son los mismos votos de los bloques;
   - ningún grupo está por debajo del mínimo;
   - ninguna combinación de dos tablas, incluidos los bloques ya publicados, aísla a menos personas que el mínimo;
   - una búsqueda sobre todas las tablas juntas tampoco encuentra una combinación así.
5. **Cada custodio acepta un solo plan por consulta,** y lo anota en disco. Rechaza cualquier otro, aunque sea seguro por separado.
6. Los custodios abren las sumas y se publican todas las tablas juntas.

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

La distribución de personas es inventada: sirve para probar la regla, no para predecir una consulta real.

## Límites

- **La revisión de a dos tablas es exacta. La de todas juntas es una búsqueda:** puede encontrar un problema, no demostrar que no exista. Debe revisarla la auditoría externa.
- **Baja un poco la separación actual.** Después del cierre, el servicio de votación y los custodios ven el grupo final de cada voto cifrado. No ven nombre, DNI ni qué votó. Hoy no ven nada de eso.
- **Identidad se entera de quiénes votaron.** Ya sabe quiénes pidieron permiso para votar, que es casi lo mismo.
- **Las tablas dependen de los datos de identidad.** Los custodios pueden comprobar que un plan es seguro, no que las personas estén en el grupo correcto.
- **Un grupo casi unánime sigue diciendo mucho** sobre sus integrantes. Con temas sensibles conviene subir el mínimo.
- **El servidor suma las partes de los custodios,** así que quien lo opera puede ver una tabla oculta por unánime.

## Cambios a los requisitos si se aprueba

- **RF-19** pasa de ocultar el grupo unánime a ocultar toda la tabla de esa pregunta.
- La regla "un custodio no abre dos conjuntos que se superpongan" tendrá una sola excepción: el plan único revisado.
- Se quita la idea de publicar un compromiso con los grupos al votar. No mejora el secreto, y obligaría a mostrar la ciudad exacta para comprobarlo.
