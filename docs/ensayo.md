# Guía para organizar el ensayo

Personas reales votan desde su celular con **identidades inventadas**. Nadie carga su DNI, foto ni email. Para qué sirve y cuándo se avanza está en el [plan del piloto](piloto.md).

## Qué necesitás

- Un servidor Linux con [Docker](https://docs.docker.com/engine/install/), al menos 2 GB de memoria y los puertos 80 y 443 abiertos.
- Un dominio o subdominio que apunte a ese servidor, por ejemplo `ensayo.tudominio.org`.
- Cinco custodios, cada uno con su computadora: 3 para abrir y 4 firmas antes, que es lo que propone el formulario. Así puede faltar uno, y el secreto resiste a dos deshonestos aunque se alíen con quien maneja el servidor. Con 3 custodios también funciona, pero tienen que firmar los tres.
- Una computadora con [Node](https://nodejs.org) 22 o superior y el proyecto descargado, para generar la herramienta de los custodios. Mandales la [guía para custodios](guia-custodios.md).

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
3. Generá la herramienta de los custodios en tu computadora, en la carpeta del proyecto. El segundo comando muestra dónde queda el archivo y su huella:

   ```bash
   npm install
   ```

   ```bash
   npm run empaquetar-custodio
   ```

4. Mandale a cada custodio el archivo `custodio.mjs` y su enlace. **Por otro medio**, por ejemplo por teléfono, dales la huella del archivo y el código del servicio de identidad, que aparece al final de este comando:

   ```bash
   docker compose exec -T app npm run -s ensayo -- estado
   ```
5. Hagan una llamada con todos los custodios para generar la clave. Tienen que comparar un código en voz alta.
6. Publicá la consulta.

## Invitar

Crea 150 invitaciones para llegar a unas 120 personas:

```bash
docker compose exec -T app npm run -s ensayo -- invitar 150 > invitaciones.csv
```

- Cada persona recibe **un enlace distinto**. Sirve para una sola identidad inventada.
- Repartilos al azar y no anotes a quién le tocó cada uno: así tampoco vos sabés quién participó.
- Si podés, que los reparta alguien que no maneje el servidor. Quien tiene todos los enlaces puede votar con ellos, y con eso alterar el total o deducir votos ajenos.
- Si dos personas comparten el celular, que cada una abra su propio enlace: la sesión anterior se cierra sola.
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

Con menos de 50 votos no se publica ningún resultado, y al verificar el comprobante la aplicación dice **Todavía no figura**. Está bien: en esta ronda se prueba el uso. Avisales que es lo esperado y fijate si el mensaje se entiende. Después del cierre va a decir que el voto está registrado. Para la segunda, creá una consulta nueva y más invitaciones.

## Segunda ronda: unas 120 personas

Para ver cuántas llegaron a cada paso:

```bash
docker compose exec -T app npm run -s ensayo -- estado
```

- Si hay muchas más cuentas que votos, la boleta o la confirmación no se entienden.
- Si hay muchas más invitaciones abiertas que cuentas, el problema está en el alta.
- La tabla por sexo necesita gente suficiente para no aislar a nadie. En nuestras simulaciones se pudo publicar casi siempre con 160 votos, 19 de cada 20 veces con 120 y la mitad de las veces con 105. Si es importante para el ensayo, invitá a unas 200 personas.
- Los primeros resultados aparecen con 100 votos, cuando los abren suficientes custodios.
- Si en un bloque todos votaron igual, no se publica hasta juntarlo con el siguiente. Elegí una pregunta con respuestas repartidas.

**Control independiente:** si hacen una parte en un lugar común, poné una urna de cartón y pedí que cada persona anote su elección en un papel sin nombre. Sirve solo si votan todos ahí: los totales de papel y de la aplicación tienen que ser iguales.

## Copias

Hacé una copia al terminar cada día. La carpeta no tiene que existir:

```bash
./copiar.sh ../../copia-dia-1
```

La copia incluye las claves del servidor. Guardala fuera de él.

Para probar que sirve, restaurala **en otra computadora con Docker**, con el mismo proyecto y sin datos:

```bash
./restaurar.sh ../../copia-dia-1
```

Iniciá solo la aplicación, sin la parte pública. Así no interfiere con el servidor real:

```bash
docker compose up -d --build app
```

```bash
docker compose exec -T app npm run -s ensayo -- estado
```

Los números tienen que ser iguales a los que mostraba el servidor real al hacer la copia. Después borrá esta instalación de prueba, **en esa computadora**: tiene las claves.

**No reemplaces un ensayo en marcha por una copia vieja.** Se pierden los votos posteriores. Además, los custodios se van a negar a firmar bloques distintos de los que ya firmaron.

## Terminar

1. Esperá el cierre y pediles a los custodios que firmen y abran los bloques y las tablas que falten, si es posible todos a la misma hora. Tienen 30 días: después las tablas se borran.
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

- Identidad y votación usan bases y claves separadas, pero comparten proceso y administrador. En el piloto tienen que estar en manos distintas: mientras sea la misma persona, todavía puede inventar votantes.
- El email no se envía: el código aparece en pantalla.
- El archivo del custodio no tiene contraseña.
- No sirve para medir la validación con DNI y selfie, que es simulada.
