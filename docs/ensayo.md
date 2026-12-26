# Guía para organizar el ensayo

Personas reales votan desde su celular con **identidades inventadas**. Nadie carga su DNI, foto ni email. Para qué sirve y cuándo se avanza está en el [plan del piloto](piloto.md).

## Qué necesitás

- Un servidor Linux con [Docker](https://docs.docker.com/engine/install/), al menos 2 GB de memoria y los puertos 80 y 443 abiertos.
- Un dominio o subdominio que apunte a ese servidor, por ejemplo `ensayo.tudominio.org`.
- Tres custodios, cada uno con su computadora. Mandales la [guía para custodios](guia-custodios.md).

Como no hay datos personales, el servidor puede estar en cualquier país. Para el piloto real eso cambia.

## Instalar

En el servidor, dentro de la carpeta del proyecto. Reemplazá el dominio por el tuyo:

```bash
cd despliegue
```

```bash
./preparar.sh ensayo.tudominio.org
```

```bash
docker compose up -d --build
```

El certificado HTTPS se pide solo. Los comandos que siguen también se ejecutan desde `despliegue`.

Creá tu cuenta de administrador con el enlace que muestra este comando:

```bash
docker compose exec app npm run -s ensayo -- admin
```

## Preparar la consulta

1. Creá la consulta desde el enlace anterior. Usá una pregunta simple y que no sea política.
2. Poné la fecha de cierre real: en el ensayo no hay un botón para cerrar antes.
3. Generá la herramienta de los custodios en tu computadora. El comando muestra dónde queda el archivo y su huella:

   ```bash
   npm run empaquetar-custodio
   ```

4. Mandale a cada custodio el archivo `custodio.mjs`, la huella y su enlace. **La huella mandala por otro medio**, por ejemplo por teléfono.
5. Hagan una llamada con los tres custodios para generar la clave. Tienen que comparar un código en voz alta.
6. Publicá la consulta.

## Invitar

Crea 150 invitaciones para llegar a unas 120 personas:

```bash
docker compose exec -T app npm run -s ensayo -- invitar 150 > invitaciones.csv
```

- Cada persona recibe **un enlace distinto**. Sirve para una sola identidad inventada.
- Repartilos al azar y no anotes a quién le tocó cada uno: así tampoco vos sabés quién participó.
- El enlace permite recuperar la cuenta, así que no hay que publicarlo.
- Borrá el archivo cuando termines de repartir.

Mensaje sugerido:

> Te invito a probar una aplicación para votar. Es un ensayo: vas a votar como una persona inventada, así que **no pongas tu DNI, tu email ni una contraseña que uses en otro lado**. Lleva unos minutos. Este enlace es solo para vos: [enlace]

## Primera ronda: 5 a 8 personas

Con cada una, sentate al lado y pedile tres cosas: que vote, que verifique su comprobante y que busque los resultados.

- **No ayudes ni expliques.** Si pregunta, respondé "¿qué harías si yo no estuviera?".
- No mires qué elige.
- Anotá dónde duda, qué lee en voz alta y qué toca por error.

| Persona | Edad aproximada y celular | ¿Votó sin ayuda? | ¿Dónde se trabó? | Frase textual |
|---|---|---|---|---|
| 1 | | | | |

Al final preguntá:

1. ¿Qué pasó con tu voto después de tocar "Votar"?
2. ¿Quién puede saber qué votaste?
3. ¿Para qué sirve el código que te dieron?
4. ¿Qué te hizo dudar?

Las preguntas 2 y 3 importan mucho: si no se entiende que el voto es secreto, hay que cambiar los textos.

Con menos de 50 votos no se publica ningún resultado. Está bien: en esta ronda se prueba el uso. Para la segunda, creá una consulta nueva y más invitaciones.

## Segunda ronda: unas 120 personas

Para ver cuántas llegaron a cada paso:

```bash
docker compose exec -T app npm run -s ensayo -- estado
```

- Si hay muchas más cuentas que votos, la boleta o la confirmación no se entienden.
- Si hay muchas más invitaciones abiertas que cuentas, el problema está en el alta.
- Los primeros resultados aparecen con 100 votos y dos custodios.

**Control independiente:** si hacen una parte en un lugar común, poné una urna de cartón y pedí que cada persona anote su elección en un papel sin nombre. Sirve solo si votan todos ahí: los totales de papel y de la aplicación tienen que ser iguales.

## Copias

Hacé una copia al terminar cada día. La carpeta no tiene que existir:

```bash
./copiar.sh ../../copia-dia-1
```

La copia incluye las claves del servidor. Guardala fuera de él.

Para probar que sirve, restaurala **en otro servidor**, con el mismo proyecto y sin datos:

```bash
./restaurar.sh ../../copia-dia-1
```

**No reemplaces un ensayo en marcha por una copia vieja.** Se pierden los votos posteriores. Además, los custodios se van a negar a abrir bloques distintos de los que ya abrieron.

## Terminar

1. Esperá el cierre y pediles a dos custodios que abran los bloques y las tablas que falten.
2. Completá el resultado:

| Criterio | Meta | Resultado |
|---|---|---|
| Votaron sin ayuda (primera ronda) | 9 de cada 10 | |
| Custodios completaron todo con la guía | Sí | |
| Totales iguales al control en papel | Sí | |
| Votos dobles | 0 | |
| Copia restaurada sin perder votos | Sí | |

3. Borrá el ensayo. **Elimina todos los datos y no se puede deshacer:**

```bash
docker compose down -v
```

## Límites del ensayo

- Identidad y votación usan bases separadas, pero comparten proceso y administrador. En el piloto tienen que estar en manos distintas.
- El email no se envía: el código aparece en pantalla.
- El archivo del custodio no tiene contraseña.
- No sirve para medir la validación con DNI y selfie, que es simulada.
