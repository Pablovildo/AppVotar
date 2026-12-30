# Cómo protege AppVotar el secreto del voto

Este documento explica por qué nadie debería poder saber qué votaste, en qué casos eso podría fallar y cómo comprobarlo.

- [Parte 1: cómo funciona](#parte-1-cómo-funciona). No hace falta saber de tecnología.
- [Parte 2: cómo auditarlo](#parte-2-cómo-auditarlo). Para quien quiera verificarlo en el código.

> **Estado:** AppVotar es una demo con personas inventadas. Todavía no tuvo una auditoría externa, así que no hay que usarla con datos reales.
>
> El documento describe el sistema instalado en tres servidores, como en [el ensayo](ensayo.md). En la demo todo corre junto en una computadora.

---

# Parte 1: cómo funciona

## En pocas palabras

Una votación tiene que cumplir dos cosas que parecen opuestas: comprobar quién sos, para que nadie vote dos veces, y no saber qué votaste.

AppVotar lo resuelve **repartiendo la información**. El servicio que sabe quién sos no recibe tu voto. El que recibe tu voto no sabe quién sos ni puede leerlo. Para leer los resultados hace falta una clave repartida entre varias personas, que se usa solo sobre totales.

## Qué pasa cuando votás

1. **Validás tu identidad.** El servicio de identidad comprueba quién sos y si podés participar. Te da un permiso para votar con un código en lugar de tu nombre.
2. **Elegís y confirmás.** Tu voto se cifra en tu propio dispositivo antes de salir. Cifrar es convertirlo en datos que no se pueden leer sin la clave.
3. **Se guarda el voto cifrado.** Lo recibe otro servicio, el de votación, junto con el código. No recibe tu nombre, tu DNI ni tu email.
4. **Se suman los votos sin abrirlos.** El cifrado permite sumar votos cerrados y obtener un total también cerrado. Se hace en grupos de 50 votos o más.
5. **Se abre solo el total.** La clave está repartida entre varios custodios, que son personas independientes entre sí. Con la configuración recomendada son cinco, y hacen falta al menos tres para abrir un total. Los votos individuales no se abren.

## Quién sabe qué

| | ¿Sabe quién sos? | ¿Tiene tu voto cifrado? | ¿Puede leerlo por su cuenta? |
|---|---|---|---|
| Servicio de identidad | Sí | No | No |
| Servicio de votación | No | Sí | No |
| Cada custodio | No | Sí | No |
| Público | No | No | No |

El servicio de identidad también sabe que pediste votar, pero no qué elegiste.

## Preguntas frecuentes

**¿Se puede deducir mi voto por la hora en que voté?**
La aplicación no guarda la hora de los votos, y mezcla el orden en que quedan guardados. Además, los resultados parciales se publican en grupos de 50 o más, elegidos al azar entre los votos que esperan. Así no se puede relacionar que alguien votó con un cambio en los números.

**¿Cómo sé que mi voto se contó?**
Al votar recibís un código de comprobante. Con él podés buscar tu voto en la lista pública de votos contados. El código no muestra qué elegiste.

**¿El administrador de la consulta puede ver los votos?**
No. Puede crear la consulta y ver cuántas personas participaron, pero no tiene la clave.

**¿Cuánto tiempo se guarda mi voto?**
El voto cifrado se borra 30 días después del cierre, junto con el registro de que participaste. Si a los custodios les falta abrir algún resultado, el voto se borra después. Los totales y los comprobantes siguen publicados.

**¿Y si un custodio actúa de mala fe?**
Uno solo no puede leer ningún voto. Antes de abrir un total, los custodios firman qué votos recibieron y comprueban que los demás hayan firmado los mismos. Si algo no coincide, no se abre.

**¿Qué pasa si roban una base de datos?**
La de identidad tiene datos personales, pero no votos. La de votación tiene votos cifrados, pero no datos personales.

## En qué casos podría fallar

Ningún sistema de votación por internet es infalible. El secreto se puede romper si:

- **Varios responsables se ponen de acuerdo.** Si se juntan tres custodios, pueden leer votos cifrados. Si además participa quien opera identidad, pueden saber de quién son. Por eso tienen que ser personas independientes.
- **Se inventan votantes.** Si casi todos los votos de un grupo son falsos y los conoce quien los creó, puede deducir los que faltan. Por eso se publica cuántas personas se habilitaron, y alguien independiente tiene que controlar ese número.
- **Tu dispositivo está comprometido,** o alguien mira tu pantalla mientras votás.
- **La página fue modificada.** Cualquiera puede comprobar que la página publicada es la correcta, pero eso no detecta una versión distinta enviada a una sola persona.
- **Todos votan lo mismo.** Si el resultado es unánime, se sabe qué votó cada uno.

La lista completa, con lo que falta resolver, está en [límites conocidos](#límites-conocidos).

---

# Parte 2: cómo auditarlo

## Dónde está cada cosa

| Qué | Código |
|---|---|
| Servicio de identidad | `apps/servidor/src/identidad` |
| Código que reemplaza al nombre (seudónimo), distinto en cada consulta | `seudonimoDe` en `identidad/servicio.ts` |
| Permiso y habilitación firmados | `apps/servidor/src/permisos.ts` |
| Cifrado del voto (ElGamal exponencial sobre ristretto255) | `packages/cripto/src/voto.ts` |
| Servicio de votación | `apps/servidor/src/votacion` |
| Clave repartida entre custodios | `packages/cripto/src/claves.ts` |
| Suma cifrada de un bloque, que es un grupo de 50 votos o más | `sumarVotos` en `apertura.ts` |
| Firmas cruzadas de los custodios | `Custodio.avalar` y `Custodio.abrir` en `apertura.ts` |
| Comprobante: huella del voto cifrado | `comprobante` en `voto.ts` |

## El recorrido de un voto

```mermaid
sequenceDiagram
    participant P as Celular
    participant I as Identidad
    participant V as Votación
    participant C as Custodios
    P->>I: Sesión y clave pública de un solo uso
    I->>P: Seudónimo, permiso y habilitación firmados
    Note over P: Cifra el voto y lo firma
    P->>V: Voto cifrado, seudónimo y firmas
    V->>P: Código de comprobante
    Note over V: Junta un bloque de 50 o más, al azar
    V->>C: Votos cifrados del bloque
    C->>V: Cada uno verifica y firma el conjunto
    C->>V: Parte para abrir solo la suma
    Note over V: Publica el total y su prueba
```

Identidad y votación nunca se mandan datos de una persona durante la votación. El celular habla con cada uno por separado. Después del cierre, votación pide dos cosas a identidad: el registro de habilitados y, si la consulta lo anunció, los grupos para las tablas.

## Qué se afirma

> **Con los roles en manos de personas independientes, nadie puede saber qué votó una persona si no se juntan al mismo tiempo: los votos cifrados, tantos custodios como pide el umbral, y quien opera identidad para ponerle nombre al seudónimo.**

Vale mientras se cumpla todo esto. Si algo no se cumple, la afirmación no vale:

1. Identidad, votación, página y custodios son personas independientes.
2. El celular y el navegador no están comprometidos.
3. La página que recibe la persona es la publicada.
4. Las 50 personas o más de cada bloque son reales. Ver [L4](#límites-conocidos).
5. No todos votaron igual en el bloque o grupo.
6. La criptografía usada es correcta. **Es lo que falta que confirme un especialista externo.**

## Comprobarlo en 5 minutos

Hace falta Node 22 o superior y el código de este repositorio:

```bash
npm install
```

```bash
npm run auditar-anonimato
```

Hace votar a 60 personas inventadas por el recorrido real, copia **enteras** las dos bases y busca en ellas cualquier dato que una a alguien con su voto. También prueba qué puede hacer un custodio tramposo.

| Prueba | Qué afirma |
|---|---|
| **S1** | La base de votación no tiene DNI, email ni datos de personas |
| **S2** | La base de identidad no tiene votos, comprobantes ni las claves con que se firmaron |
| **S3** | El DNI no se puede leer ni en la base de identidad |
| **S4** | Ninguna columna dice cuándo votó alguien. En las tablas de votos, bloques, cuentas y habilitados, agregar una columna hace fallar la prueba. El orden interno de la base lo cubren O1 a O4, con el resto que explica [L7](#límites-conocidos) |
| **V1** | El pedido de voto no lleva la opción, el DNI, el email ni la sesión |
| **V2** | El seudónimo no se calcula sin la clave de identidad, y cambia en cada consulta |
| **P1** | Nada de lo público muestra seudónimos ni votos cifrados. El registro de habilitados y la lista de votos no se pueden emparejar |
| **P2** | Después de contar, lo único abierto en la base son sumas de 50 o más |
| **O1** | **La fuga que se corrigió:** sin mezclar, PostgreSQL dice en qué orden votó cada uno |
| **O2** | Cada bloque nuevo borra el orden de todos los votos que esperaban, sin perder ninguno. Lo mismo con las personas habilitadas |
| **O3** | Una copia de seguridad no guarda el orden de llegada |
| **O4** | Al cerrar o cancelar se borra lo que falte |
| **B1** | A los 30 días se borran los votos cifrados y su unión con cada persona, y los totales se pueden seguir comprobando |
| **C1** | Dos votos iguales se cifran distinto: comparar no sirve |
| **C2** | La forma y el tamaño del voto no delatan la opción |
| **C3** | Un custodio solo no lee un voto, ni usando su clave por fuera de la herramienta |
| **C4** | La herramienta de un custodio honesto se niega a abrir un voto suelto |
| **C5** | Lo que se entrega para abrir el total no sirve para abrir un voto |
| **L1** | **El límite:** con tantos custodios tramposos como el umbral y los votos cifrados, **sí se leen** |

Las pruebas están en [`apps/servidor/test/anonimato.test.ts`](../apps/servidor/test/anonimato.test.ts) y [`packages/cripto/test/anonimato.test.ts`](../packages/cripto/test/anonimato.test.ts).

**¿Y si las pruebas no detectan nada?** Para comprobarlo metimos seis fugas a propósito, de a una. Cada una hizo fallar la prueba que correspondía:

| Fuga agregada | La detectó |
|---|---|
| Guardar la hora de cada voto | S4 |
| Guardar el DNI sin proteger | S3 |
| Que identidad guarde la clave del votante | S2 |
| Calcular el seudónimo sin clave secreta | V2 |
| Publicar los seudónimos de quienes votaron | P1 |
| Cifrar sin azar | C1 |

Recomendamos que el auditor invente las suyas. **Las pruebas no demuestran que no exista otra fuga:** muestran que estas no están.

**El orden de llegada también se buscó en el disco.** Con PostgreSQL 17, la configuración del ensayo y 330 votos, se leyeron los archivos de la base byte por byte:

| Momento | En la tabla | En el registro interno |
|---|---|---|
| Votando, antes de descartar el registro | Mezclado, salvo los últimos 30 | Los 330 votos, con parte del orden |
| Después del cierre | Mezclado | Ningún voto |

Con el mismo método se comprobó el borrado, con 230 votos: a los 30 días no queda en los archivos ningún voto cifrado ni seudónimo, solo los comprobantes.

### Otras pruebas relacionadas

| Qué | Dónde |
|---|---|
| No se puede restar: un custodio rechaza el mismo bloque con un voto más, aun con pedidos simultáneos o tras reiniciar | `packages/cripto/test/custodio.test.ts` |
| Nadie entrega su parte sin las firmas de los demás sobre los mismos votos | `packages/cripto/test/apertura.test.ts` |
| Con 99 votos no se muestra nada; con 100 se arma un bloque de 50 | `apps/servidor/test/escrutinio.test.ts` |
| Un bloque unánime no se publica solo mientras la consulta está abierta | `apps/servidor/test/escrutinio.test.ts` |
| El servidor nunca recibe una parte de la clave sin cifrar | `apps/servidor/test/ceremonia.test.ts` |
| Las tablas por grupo no permiten aislar a nadie en los casos probados | `packages/cripto/test/plan.test.ts`, `apps/servidor/test/tablas.test.ts` |
| Identidad no recibe votos, y votación no tiene cuentas | `apps/servidor/test/separados.test.ts` |
| Una página publicada con un archivo cambiado se detecta | `apps/servidor/test/pagina.test.ts` |

Para correr todas:

```bash
npm test
```

## Qué guarda cada uno

### Identidad

| Tabla | Qué tiene | Cuánto dura |
|---|---|---|
| `cuentas` | DNI protegido con una clave que está fuera de la base (HMAC). Quien tenga las dos cosas puede probar todos los números. Además, email, contraseña con Argon2id, sexo, nacimiento, ciudad, provincia | Sin borrado automático |
| `habilitados` | Consulta y seudónimo de quien pidió votar, y si la fila ya se mezcló. Sin hora | 30 días desde el cierre |
| `sesiones` | Sesión y vencimiento, redondeado a la hora | Hasta 2 horas |
| `tramites` | Alta o ingreso a medio hacer | Hasta 20 minutos |
| `tablas_entregadas` | Huella de la única lista de votantes por la que respondió | Sin borrado automático |
| `invitaciones` | Solo en el ensayo: DNI inventado y si se abrió el enlace | Sin borrado automático |
| `consultas_vistas` | Copia de los datos públicos de cada consulta: preguntas, fechas y clave de los custodios | Sin borrado automático |

Los vencidos se limpian cada 10 minutos.

### Votación

| Tabla | Qué tiene |
|---|---|
| `votos` | Consulta, seudónimo, comprobante, voto cifrado, credencial y bloque. A los 30 días del cierre se borran el voto y la credencial, y el seudónimo se cambia por un número al azar. Sin columnas de hora ni orden, pero ver [L7](#límites-conocidos) |
| `bloques`, `partes`, `avales` | Totales, y las partes y firmas de los custodios |
| `custodios` | Nombre y datos públicos de cada uno. Las partes de clave que se mandan entre ellos, cifradas |
| `planes` | Entre el cierre y la publicación, qué voto va en cada grupo. Después se borra. Si no se abre en 30 días, también |
| `partes_plan` | Las partes de los custodios para abrir las tablas por grupo. Se borran al publicarlas |
| `registros` | El registro público que firmó identidad |
| `consultas` | Preguntas, fechas, estado, y si ya se borraron el orden interno y los votos cifrados |
| `administradores`, `altas_admin`, `desafios`, `sesiones_admin` | Nombre y llave de acceso de cada administrador, invitaciones y sesiones |
| `auditoria` | Las acciones de los administradores, con fecha |

La administración usa la misma base que votación. La auditoría no registra votos.

### Lo que no se guarda

- **IP y pedidos.** Fastify tiene el registro apagado (`logger: false` en `http.ts`) y Caddy no guarda accesos ni errores con IP. El límite de intentos usa la IP en memoria durante un minuto. En el ensayo con tres instalaciones y 105 votos, los registros no tenían ninguna dirección.
- **Qué opción se eligió.** Votación rechaza cualquier dato de más en el pedido.
- **La clave privada completa.** No existe en ningún momento.

## Ataques, uno por uno

| Quién ataca | Qué consigue | Qué lo frena |
|---|---|---|
| Público | Totales de 50 o más, comprobantes y cuántas personas se habilitaron | Bloques mínimos, elegidos al azar |
| Alguien que vio votar a una persona | Que participó. No en qué bloque quedó mientras hay otros esperando | Selección al azar en `armarBloques` |
| Quien roba la base de votación | Votos cifrados y seudónimos | Cifrado; no hay datos de personas |
| Quien roba la base de identidad | Datos personales y email. No qué votó cada uno | No hay votos |
| Quien opera identidad | Quién pidió votar en cada consulta | No recibe votos ni tiene claves de custodios |
| Quien opera votación | Seudónimos, votos cifrados, y puede observar IP y hora mientras llegan | No puede descifrar. Sin identidad no tiene nombres |
| Identidad y votación juntas | De quién es cada voto cifrado, **pero no qué dice**. Ver [L4](#límites-conocidos): pueden fabricar votantes | Custodios |
| Un custodio solo | Nada de un voto individual | Umbral y pruebas C3 a C5 |
| Votación con custodios tramposos | Nada, hasta 2 tramposos en la configuración de 5 custodios, 3 para abrir y 4 firmas | Firmas cruzadas y memoria de cada custodio |
| Tantos custodios como el umbral, con los votos cifrados | **Leen votos de seudónimos.** Con identidad, saben de quién son | Solo la independencia de las personas |
| Quien publica la página | **Podría espiar votos** cambiando el código | Comprobación de versión, con límites |
| Quien quiere comprar votos | El comprobante no muestra la opción | No impide que alguien mire la pantalla |

## Límites conocidos

- **L1. Custodios que se ponen de acuerdo.** Si se juntan tantos como el umbral y tienen los votos cifrados, los leen. No se elimina: se elige bien a los custodios.
- **L2. Identidad sabe quién es cada seudónimo.** Es necesario para que nadie vote dos veces. También sabe quién participó.
- **L3. Página distinta para una sola persona.** La comprobación de versión detecta un cambio general, no uno dirigido a alguien.
- **L4. Votantes inventados.** Si 49 votos de un bloque de 50 son de quien ataca, por resta conoce el que falta. Votación sola no puede: hace falta la firma de identidad. Identidad sí puede inventar personas. El registro público muestra cuántas habilitó, y **alguien independiente tiene que compararlo con las validaciones reales**.
- **L5. Unanimidad.** Si al cierre todos votaron igual, el total lo dice.
- **L6. Observación en vivo.** El programa no guarda IP ni hora, pero quien opera un servidor puede modificarlo para verlas. Si los dos operadores comparan horarios, saben qué voto cifrado es de quién. Ya lo sabrían por el seudónimo.
- **L7. Orden de llegada mientras la votación está abierta. Corregido, con un resto.** PostgreSQL numera internamente cada escritura, y con eso se podía reconstruir en qué orden votaron todos. Ahora los votos se reescriben juntos y al azar cada vez que se arma un bloque, y las personas habilitadas, en tandas de 50 o más. Al terminar se reconstruyen las tablas y se descarta el registro interno de la base (WAL). **Lo que queda:**
  - Hasta la próxima mezcla, se conserva el orden de los últimos en llegar: con bloques de 50, menos de 50 votos, o menos de 100 antes del primer bloque. También el de las personas habilitadas desde la última tanda.
  - El registro interno guarda lo escrito en los últimos minutos, a veces más si hay poca actividad.
  - Lo borrado puede recuperarse del disco con herramientas forenses. Por eso conviene un disco cifrado, y destruir la clave al terminar.
  - Quien opera un servidor puede mirar en vivo. Ver L6.
- **L8. Los votos cifrados existen hasta 30 días después del cierre.** Si alguien los copió antes y en el futuro se rompe esta criptografía, por ejemplo con una computadora cuántica, los podría leer. A los 30 días se borran solos. Tres cosas quedan en manos de personas:
  - **Las copias de seguridad.** El programa no las alcanza: hay que destruir las que se hicieron antes del borrado.
  - **Las claves de los custodios.** Tienen que borrarlas también. Sin suficientes claves, una copia olvidada no se puede abrir con la criptografía actual.
  - **Los bloques sin abrir.** Si falta abrir alguno, los votos no se borran, porque ese resultado se perdería. El comando `estado` lo avisa.
- **L9. Tablas por grupo.** La revisión de a dos tablas es exacta. La de todas juntas es una búsqueda: puede encontrar un problema, no demostrar que no exista. Ver [el diseño](desagregacion.md#límites).
- **L10. El panel de la demo** tiene las claves de los custodios que simula y puede abrir votos. No se incluye en el ensayo.

## Qué falta que revise alguien de afuera

Las pruebas las escribió el mismo equipo que hizo el sistema, y la revisión anterior fue un agente automático. **Nada de eso reemplaza a un auditor independiente.** Le pedimos que mire, en este orden:

1. **`packages/cripto/src/probar.ts`.** Código propio que cifra y arma las pruebas. Maneja el azar del voto: un error ahí rompe el secreto.
2. **`packages/cripto/src/claves.ts`.** Generación de la clave entre custodios, a la luz de [este trabajo de 2024](https://eprint.iacr.org/2024/915).
3. **`threshold-elgamal`.** La biblioteca de base no está auditada.
4. **`packages/cripto/src/apertura.ts`.** ¿Se pueden esquivar las firmas o la memoria del custodio para que se abran dos conjuntos que se superpongan?
5. **`packages/cripto/src/plan.ts`.** ¿Alguna combinación de tablas aísla a una persona?
6. **Tiempo de cómputo.** Los números grandes de JavaScript no operan en tiempo constante.
7. **`packages/cripto/nativo`.** El verificador rápido. No maneja claves, pero decide qué votos valen.
8. **La instalación real:** quién tiene cada acceso, qué registran el proveedor y la red, y quién maneja el dominio.

La lista completa de preguntas está en [el plan del piloto](piloto.md#auditoría).

## Controles durante una consulta real

- [ ] Identidad, votación, página y cada custodio son personas distintas, y sus nombres son públicos.
- [ ] Los custodios compararon por teléfono el código de la clave.
- [ ] La huella de la consulta se publicó por un canal ajeno a la aplicación.
- [ ] Dos personas o más [comprobaron la página](guia-custodios.md#comprobar-la-página) desde lugares distintos, sin avisar cuándo.
- [ ] Alguien independiente comparó el registro de habilitados con las validaciones del proveedor.
- [ ] Los servidores ejecutan esta versión del código, sin cambios. **Hoy no hay una forma automática de comprobarlo a distancia:** el auditor necesita acceso.
- [ ] Los registros del servidor y del proveedor no tienen IP ni horarios de votos.
- [ ] Los discos de los servidores están cifrados, y está escrito quién destruye la clave al terminar.
- [ ] A los 30 días del cierre, el comando `estado` dice que los votos cifrados se borraron.
- [ ] Ese mismo día se destruyeron las copias de seguridad y los custodios borraron sus claves.

## Cómo se construyó

| Etapa | Qué aportó al anonimato |
|---|---|
| Prueba técnica | Voto cifrado, clave repartida y suma sin abrir |
| Recorrido del votante | Seudónimo por consulta. Base sin hora ni IP |
| Bloques y custodios | Mínimo de 50, selección al azar y custodios con memoria |
| Administración | Clave creada por los custodios, que comparan un código |
| Resultados por grupo | Un único plan revisado por cada custodio |
| Refuerzo de custodios | Firmas cruzadas y votos habilitados por identidad |
| Separación de identidad | Servidores, bases y claves distintos. Registro público |
| Separación de la página | Tercer servidor y versión que cualquiera comprueba |
| Orden de llegada | Mezcla de lo que guarda la base, durante la votación y al cierre |
| Borrado | Votos cifrados y lista de quiénes votaron, a los 30 días del cierre |

El detalle está en el historial del repositorio (`git log`), en los [requisitos](requisitos.md) y en el [documento de criptografía](../packages/cripto/README.md).
