# Guía para organizar el ensayo

Personas reales votan desde su celular con **identidades inventadas**. Nadie carga su DNI, foto ni email. Para qué sirve y cuándo se avanza está en el [plan del piloto](piloto.md).

## Los tres servidores

El ensayo se instala en **tres servidores, a cargo de tres personas distintas**:

| Servidor | Qué tiene | Qué no tiene |
|---|---|---|
| **Identidad** (`id.tudominio.org`) | Invitaciones, cuentas y la clave que habilita a votar | Votos |
| **Votación** (`votos.tudominio.org`) | Los votos cifrados y la administración | Cuentas, datos de personas, la clave que habilita y la página |
| **Página** (`votar.tudominio.org`) | Los archivos de la aplicación. Es la dirección que usa la gente | Votos, cuentas y claves |

Quien opera uno solo no puede inventar votos sin que se note. Quien publica la página no recibe votos ni datos, y si la cambia, cualquiera puede notarlo. Si una misma persona maneja varios servidores, sirve para probar la instalación, pero esa protección no existe. **No compartan contraseñas de los servidores ni copias.**

## Qué necesitás

- Tres servidores Linux con [Docker](https://docs.docker.com/engine/install/), cada uno con al menos 2 GB de memoria y los puertos 80 y 443 abiertos.
- Tres subdominios **del mismo dominio**, uno para cada servidor. Con dominios distintos no funciona el ingreso. Quien maneja el dominio puede desviar las tres direcciones, así que conviene que sea alguien de confianza para todos, y que no opere la votación.
- Tres personas, una por servidor. Si pueden, que contraten cada una el suyo.
- Cinco custodios, cada uno con su computadora: 3 para abrir y 4 firmas antes, que es lo que propone el formulario. Así puede faltar uno, y el secreto resiste a dos deshonestos aunque se alíen con quien maneja el servidor. Con 3 custodios también funciona, pero tienen que firmar los tres.
- Una computadora con [Node](https://nodejs.org) 22 o superior y el proyecto descargado, para generar la herramienta de los custodios. Mandales la [guía para custodios](guia-custodios.md).

Como no hay datos personales, los servidores pueden estar en cualquier país. Para el piloto real eso cambia.

## Instalar

Cada persona en su servidor, con la misma versión del proyecto. Los comandos se ejecutan desde la carpeta `despliegue`:

```bash
cd despliegue
```

En el servidor de **identidad**:

```bash
./preparar.sh identidad id.tudominio.org votos.tudominio.org votar.tudominio.org
```

En el servidor de **votación**. Los dominios van siempre en el mismo orden:

```bash
./preparar.sh votacion id.tudominio.org votos.tudominio.org votar.tudominio.org
```

En el servidor de la **página**:

```bash
./preparar.sh pagina id.tudominio.org votos.tudominio.org votar.tudominio.org
```

En los **tres**:

```bash
docker compose up -d --build
```

El certificado HTTPS se pide solo. No importa cuál se instale primero.

### Comparar los códigos

La primera vez que se conectan, identidad y votación guardan la clave del otro y ya no aceptan una distinta. Para confirmar que nadie se metió en el medio, cada una de esas dos personas ejecuta en su servidor:

```bash
docker compose exec -T app npm run -s ensayo -- estado
```

Aparecen dos códigos. **Compárenlos por teléfono:** los dos tienen que ser iguales en ambos servidores. Si alguno es distinto, no sigan.

### Comprobar la página

La página muestra al pie su **versión**, un código que sale de todos sus archivos. Alguien que **no** publique la página lo calcula en su computadora, con la misma versión del proyecto:

```bash
npm install
```

```bash
npm run version-pagina -- id.tudominio.org votos.tudominio.org
```

Ese es el código correcto. Que se lo pase por teléfono a los custodios, que van a [comprobar la página](guia-custodios.md#comprobar-la-página) con él. Si durante la votación hay que publicar una versión nueva, avisen antes y repitan este paso.

### Crear el administrador

En el servidor de **votación**. Muestra un enlace de un solo uso:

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

4. Mandale a cada custodio el archivo `custodio.mjs` y su enlace. **Por otro medio**, por ejemplo por teléfono, dales la huella del archivo. El **código del servicio de identidad** se lo da quien opera identidad, no quien opera la votación: es el que aparece con `estado`.
5. Hagan una llamada con todos los custodios para generar la clave. Tienen que comparar un código en voz alta.
6. Publicá la consulta.

## Invitar

En el servidor de **identidad**. Crea 150 invitaciones para llegar a unas 120 personas:

```bash
docker compose exec -T app npm run -s ensayo -- invitar 150 > invitaciones.csv
```

- Cada persona recibe **un enlace distinto**. Sirve para una sola identidad inventada.
- Repartilos al azar y no anotes a quién le tocó cada uno: así tampoco vos sabés quién participó.
- Anotá cuántas invitaciones creaste y decíselo a los custodios: al cierre lo van a comparar con el registro.
- Que las reparta quien opera identidad, o alguien que no maneje la votación. Quien tiene todos los enlaces puede votar con ellos, y con eso alterar el total o deducir votos ajenos.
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

Para ver cuántas llegaron a cada paso, en los dos servidores. Identidad muestra invitaciones, cuentas y personas habilitadas. Votación muestra votos:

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

Identidad y votación se copian al terminar el día. La página no guarda datos. **Primero votación y después identidad:** así no puede quedar un voto sin su cuenta. La carpeta no tiene que existir:

```bash
./copiar.sh ../../copia-dia-1
```

El servicio tiene que estar encendido: antes de copiar, mezcla los votos o las personas para que la copia no guarde el orden de llegada.

La copia incluye las claves del servidor. Guardala fuera de él y no se la des a quien opera el otro.

Para probar que sirve, restaurala **en otra computadora con Docker**, con el mismo proyecto y sin datos:

```bash
./restaurar.sh ../../copia-dia-1
```

Mirá los números **sin encender el servicio**:

```bash
docker compose run --rm --build app npm run -s ensayo -- estado
```

No uses `docker compose up` en esa computadora. Una copia de votación encendida le pediría los grupos a identidad con una lista vieja, e identidad responde una sola vez por consulta.

Los números tienen que ser iguales a los que mostraba el servidor real al hacer la copia. Después borrá esta instalación de prueba, **en esa computadora**: tiene las claves.

**No reemplaces un ensayo en marcha por una copia vieja.** Se pierden los votos posteriores. Además, los custodios se van a negar a firmar bloques distintos de los que ya firmaron.

## Terminar

1. Esperá el cierre y pediles a los custodios que firmen y abran los bloques y las tablas que falten, si es posible todos a la misma hora. Tienen 30 días: después las tablas se borran. **A los 30 días también se borran solos los votos cifrados y la lista de quiénes votaron,** salvo que falte abrir algún bloque. Lo confirma el comando `estado`. Ese día destruí las copias de seguridad y recordales a los custodios que borren sus claves.
2. **Controlá a identidad.** Unos minutos después del cierre, la página de resultados dice a cuántas personas habilitó, y la herramienta de los custodios muestra el mismo número. No puede superar las invitaciones repartidas. Si lo supera, identidad inventó votantes.
3. Completá el resultado:

| Criterio | Meta | Resultado |
|---|---|---|
| Votaron sin ayuda (primera ronda) | 9 de cada 10 | |
| Custodios completaron todo con la guía | Sí | |
| Totales iguales al control en papel | Sí | |
| Votos dobles | 0 | |
| Personas habilitadas, igual o menos que las invitadas | Sí | |
| Copia restaurada sin perder votos | Sí | |

4. Borrá el ensayo en los tres servidores. **Elimina todos los datos y no se puede deshacer:**

```bash
docker compose down -v
```

## Límites del ensayo

- El registro de identidad limita los votantes inventados, no los impide. Quien opera identidad puede usar las invitaciones que nadie abrió. Se detecta solo si alguien compara el número con las personas que de verdad participaron.
- Quien publica la página podría cambiarla para ver contraseñas o votos. Comprobar la versión detecta un cambio general. **No detecta una página distinta mostrada a una sola persona**, ni un cambio que dure poco y nadie mire. Por eso conviene que varias personas la comprueben, desde lugares y en momentos distintos.
- El email no se envía: el código aparece en pantalla.
- El archivo del custodio no tiene contraseña.
- No sirve para medir la validación con DNI y selfie, que es simulada.
