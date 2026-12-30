# AppVotar: requisitos

Versión 0.2, aprobada. Los puntos marcados **[Supuesto]** fueron propuestos por el equipo técnico y aprobados junto con el resto.

## 1. Qué es

Plataforma web para consultas abiertas y no vinculantes. Una persona valida su identidad con el DNI, vota una sola vez por consulta y su elección queda cifrada: el administrador de consultas no puede leerla. Qué hace falta para romper ese secreto está en la [sección 6](#límites-que-hay-que-comunicar).

No es un sistema de voto electoral oficial. Su seguridad no debe presentarse como equivalente a la de una elección.

## 2. Decisiones tomadas

| Tema | Decisión |
|---|---|
| Uso | Consulta abierta, no vinculante |
| Identidad | DNI más selfie con prueba de vida, contra RENAPER. Simulado al principio |
| Ingreso posterior | Contraseña y código por email |
| Habilitados | Configurable por consulta: edad mínima, provincia, localidad |
| Consultas | Varias, creadas por administradores |
| Boleta | Una o varias preguntas; cada una con lista de opciones y voto en blanco |
| Secreto | También frente al administrador |
| Resultados parciales | Solo totales, por bloques de tamaño configurable, nunca menor a 50 |
| Bloque final incompleto | Se suma al bloque anterior |
| Desagregación | Pública, solo al cierre: por sexo, edad, ciudad o provincia, una dimensión por vez |
| Mínimo por grupo | Configurable, nunca menor a 50 |
| Custodios | Configurable por consulta: mínimo 2 de 3 y siempre más de la mitad. Antes de abrir, firman qué votos vieron |
| Comprobante | Código que prueba que el voto está incluido, sin mostrar la opción |
| Fotos | Se borran apenas termina la validación |
| Plataforma | Web pensada para celular |
| Escala | Desde grupos chicos hasta el padrón nacional |

## 3. Roles

- **Votante:** valida su identidad, vota y verifica su comprobante.
- **Administrador:** crea y configura consultas. No puede descifrar votos.
- **Custodio:** tiene una parte de la clave. Varios juntos abren solamente totales.
- **Público:** ve resultados y la lista de comprobantes, sin iniciar sesión.

Un administrador no puede ser custodio de su propia consulta. **[Supuesto]**

## 4. Recorrido del votante

1. Abre el link y ve de qué trata la consulta y quién la organiza.
2. La primera vez, escanea el DNI, se saca la selfie y crea su cuenta. Después entra con contraseña y código por email.
3. Elige una respuesta o "voto en blanco" en cada pregunta.
4. Revisa y confirma. Se le avisa que el voto es definitivo.
5. Recibe su código de comprobante.

Antes de votar ve en lenguaje simple qué datos se usan y si los resultados se van a desagregar.

## 5. Requisitos funcionales

### Identidad y cuenta

- **RF-01** Validar DNI y selfie con prueba de vida mediante un módulo reemplazable: simulador, proveedor o RENAPER.
- **RF-02** Permitir una sola cuenta por DNI.
- **RF-03** Guardar solo lo necesario: resultado de la validación, email, sexo, fecha de nacimiento, ciudad y provincia.
- **RF-04** Borrar las fotos al terminar la validación, salga bien o mal. No deben quedar en registros ni en copias de seguridad.
- **RF-05** Repetir la selfie para recuperar la cuenta o cambiar el email. Tener acceso al correo no debe alcanzar para tomar la cuenta. **[Supuesto]**

### Consultas

- **RF-06** Crear consultas con título, descripción, apertura, cierre, preguntas, opciones y requisitos de participación.
- **RF-07** Agregar siempre "voto en blanco" a cada pregunta.
- **RF-08** Configurar tamaño de bloque, mínimo por grupo, dimensiones a desagregar y custodios.
- **RF-09** Congelar toda la configuración al abrir la consulta. Solo se puede cancelar, y la cancelación es pública.

### Voto

- **RF-10** Aceptar un solo voto por persona y por consulta, también ante doble clic, reintentos o pedidos simultáneos.
- **RF-11** Cifrar el voto en el dispositivo. El servidor nunca recibe la opción elegida.
- **RF-12** Rechazar votos mal formados mediante una prueba criptográfica que no revela el contenido, y votos sin la habilitación firmada por identidad.
- **RF-13** Entregar un código de comprobante y publicar la lista por bloques, sin hora ni orden de llegada. De cada bloque se publican las pruebas de los custodios, para que el dispositivo compruebe que el voto se contó y recalcule los totales.

### Resultados

- **RF-14** Publicar un bloque recién cuando se completa el siguiente. Así, al cierre siempre queda un bloque completo para sumarle el resto.
- **RF-15** Si al cierre no se llega al tamaño de un bloque, no publicar resultados y explicar el motivo. **[Supuesto]**
- **RF-16** Mostrar cantidad y porcentaje por opción, votos en blanco y participación total.
- **RF-17** Habilitar la desagregación solo después del cierre, en tablas separadas y sin cruces. La edad va en rangos.
- **RF-18** Agrupar en "Otros" los grupos por debajo del mínimo. Si "Otros" no llega al mínimo, sumar o esconder otro grupo para que no se deduzca por resta, incluso entre ciudad y provincia.
- **RF-19** Si en un grupo todos votaron igual, ocultar la tabla completa de esa pregunta: revelaría el voto de cada integrante, y esconder solo ese grupo se deduce del total.
- **RF-20** En consultas con varias preguntas, contar cada una por separado. Nunca mostrar combinaciones de respuestas.
- **RF-21** Aplicar las mismas reglas a lo que ve el administrador y a lo que ve el público. **[Supuesto]**
- **RF-22** Si en un bloque todos votaron igual, no publicarlo solo: esperar al siguiente y publicarlos juntos, sin la prueba de cada uno. Al cierre se publica todo, porque ya no hay con qué unirlo.

## 6. Cómo se protege el secreto

**Los votos se suman sin descifrarlos (cifrado homomórfico), en lugar de mezclarlos y abrirlos uno por uno.** Para desagregar después de mezclar, cada voto tendría que viajar con sexo, edad y ciudad; al abrirlo, esos datos podrían identificar a la persona.

Funciona así:

1. El celular cifra el voto con la clave pública de la consulta.
2. El servidor suma los votos cifrados de un bloque o de un grupo, sin poder leerlos.
3. Los custodios descifran solamente esa suma. Ningún voto individual se abre.
4. La herramienta del custodio verifica por su cuenta que la suma tenga la cantidad mínima de votos. Si no, un administrador podría pedir "la suma" de un solo voto.
5. Antes de entregar su parte, cada custodio firma qué votos vio y comprueba que los demás hayan firmado lo mismo.

| Quién | Qué puede saber |
|---|---|
| Público | Totales y lista de comprobantes |
| Administrador de consultas | Cuántas personas participaron, no qué votaron |
| Quien maneja el servidor | Quién participó. Para saber qué votó alguien tiene que hacer trampa: ver los límites |
| Un custodio solo | Nada adicional |
| Un custodio aliado con quien maneja el servidor | Nada adicional, con las firmas recomendadas |
| Quien robe la base | Datos personales y participación, no el voto |
| Suficientes custodios coludidos, con acceso a la base | Podrían descifrar votos |

El último caso no se puede eliminar por completo. Por eso importan la independencia y la cantidad de custodios.

### Reglas que surgieron de la prueba técnica

- **El umbral debe ser más de la mitad de los custodios.** Con 2 de 5, dos custodios podrían abrir un bloque y otros dos el mismo bloque más un voto. La resta revelaría ese voto. Con mayoría, siempre hay alguien en común que se niega, **si es honesto**.
- **Los custodios se controlan con firmas.** Con la mayoría sola, un custodio deshonesto aliado con el servidor puede colaborar con dos grupos de custodios honestos, a los que se les mostraron votos distintos. Por eso nadie entrega su parte hasta ver que suficientes custodios firmaron exactamente los mismos votos. El secreto resiste a la menor de estas dos cantidades de deshonestos: `umbral − 1` y `2 × firmas − custodios − 1`.

  | Custodios | Para abrir | Firmas | Resiste deshonestos | Pueden faltar |
  |---|---|---|---|---|
  | 3 | 2 | 3 | 1 | 0 |
  | 4 | 3 | 3 | 1 | 1 |
  | **5 (recomendado)** | **3** | **4** | **2** | **1** |
  | 7 | 4 | 6 | 3 | 1 |

  Pedir más firmas protege más, pero pueden faltar menos custodios.
- **Cada voto lleva la firma de identidad.** El dispositivo crea una clave de un solo uso, identidad la habilita y con ella se firma el voto. Los custodios rechazan lo que no esté habilitado. Quien recibe los votos no puede fabricar uno, ni votar por quien se ausentó.
- **Identidad rinde cuentas al cierre.** Publica una lista firmada con un código por cada persona que habilitó, que no dice quién es. Cada custodio comprueba que todos los votos que firmó estén en ella. Antes del cierre no se publica ni la cantidad, porque diría cuánta gente está votando. Para hacerla, identidad guarda **quién** pidió votar, sin la hora. No sabe qué votó.
- **Un custodio no abre dos conjuntos que se superpongan.** Por la misma razón, debe recordar para siempre qué votos ya firmó.
- **Los votos de un bloque se eligen al azar entre los que esperan.** Quien vio votar a alguien no sabe en qué bloque está.
- **La composición de un bloque se fija una sola vez.** Si se recalculara, un voto demorado podría entrar en un bloque ya abierto y la diferencia lo revelaría.
- **Los custodios comparan un código antes de intercambiar partes de clave.** El servidor hace de cartero y podría cambiar las claves en el camino. Si lo hace, los códigos no coinciden. Tienen que compararlo por teléfono o en persona.
- **El sistema no puede saber si los custodios son independientes.** Un administrador podría usar él mismo todas las invitaciones. Por eso los nombres son públicos, y cada custodio debe confirmar en público la huella de la consulta.
- **Las tablas por grupo son la única excepción a la regla de no superponer.** Se superponen con los bloques, así que cada custodio revisa el conjunto completo y acepta uno solo. Ver [el diseño](desagregacion.md).

### Límites que hay que comunicar

- **Presión o compra de votos:** al votar desde casa, alguien puede mirar la pantalla. El comprobante sin opción lo dificulta, no lo impide.
- **Celular infectado:** un programa malicioso puede ver o cambiar el voto antes del cifrado.
- **Página alterada:** el código que cifra el voto llega con la página. Quien la publica podría modificarla para espiar votos o contraseñas. Por eso está en otro servidor, a cargo de alguien que no recibe votos ni datos. Además muestra una versión que sale de todos sus archivos: cualquiera puede calcularla desde el código y comprobar la página publicada. **Queda un límite:** no se detecta una página distinta mostrada a una sola persona. Pasa en toda votación por web.
- **Votantes falsos:** un operador deshonesto podría inventar identidades. No solo cambia el total: **también debilita el secreto**. Si 49 votos de un bloque de 50 son suyos, por resta conoce el que falta. El mínimo de 50 protege frente al público, no frente a quien puede fabricar votantes. Quien opera solo la votación no puede: los custodios exigen la firma de identidad en cada voto. **Quien controla identidad, sí**, pero al cierre tiene que publicar a cuántas personas habilitó, y ese número se puede comparar con las validaciones reales. El registro permite detectarlo, no lo impide: alguien independiente tiene que hacer la comparación. Si identidad y votación están en las mismas manos, la protección desaparece.
- **Resultado unánime:** si al cierre todos votaron igual, el total lo dice. No hay cifrado que lo evite.
- **Tablas sin abrir:** si los custodios no abren las tablas en 30 días, se borran, para no conservar a qué grupo pertenece cada voto.
- **Votos cifrados:** se borran 30 días después del cierre, junto con la lista de quiénes votaron. Si falta abrir un bloque, los votos esperan, porque ese resultado se perdería. Las copias de seguridad y las claves de los custodios se borran a mano.
- **Grupos chicos:** con pocos votos, un resultado casi unánime dice mucho sobre cada persona, por más cifrado que haya.

## 7. Seguridad

- **RS-01** Usar bibliotecas criptográficas revisadas. No inventar algoritmos ni protocolos.
- **RS-02** Separar identidad y votación en servidores, bases, claves y dominios distintos, a cargo de personas distintas. Los datos de la persona van del navegador a identidad, sin pasar por votación. Los pedidos entre servicios van firmados, y cada uno guarda la clave del otro la primera vez.
- **RS-03** Guardar el DNI protegido con una clave externa a la base. Un hash simple se revierte probando todos los números de DNI.
- **RS-04** No registrar IP, hora exacta ni identificadores junto al voto, tampoco en balanceadores, monitoreo o servicios externos.
- **RS-05** Guardar contraseñas con Argon2id. Los códigos por email vencen rápido, sirven una vez y tienen intentos limitados.
- **RS-06** Exigir passkey o llave física a administradores y custodios. **[Supuesto]** Los administradores ya la usan. Los custodios entran con la credencial de su archivo de clave: falta protegerlo con una frase o una llave física.
- **RS-07** Limitar intentos y automatización por cuenta, dispositivo y red.
- **RS-08** No usar analítica ni código de terceros en las pantallas de identidad y voto.
- **RS-09** Registrar las acciones administrativas de forma que no puedan alterarse sin que se note.
- **RS-10** Incluir en cada cambio análisis de código, dependencias y secretos. Usar OWASP ASVS como lista de control.
- **RS-11** Contratar una auditoría criptográfica y una prueba de penetración externas antes de usar datos reales.

**Mejora sugerida:** ofrecer passkeys también a los votantes. La contraseña con código por email es vulnerable a páginas falsas que piden ambos datos.

## 8. Experiencia y calidad

- Una decisión por pantalla, texto simple y botones grandes.
- Accesibilidad WCAG 2.2 nivel AA, con alternativa para quien no puede completar la selfie.
- Orden de opciones aleatorio configurable, para no favorecer a la primera. **[Supuesto]**
- Un corte de conexión no debe duplicar ni perder el voto: siempre se puede consultar si quedó registrado.
- La arquitectura debe crecer sin rediseño, pero la escala nacional solo se afirma después de pruebas de carga.

## 9. Tecnología propuesta

- **Aplicación:** TypeScript, React como web instalable y API en Node.js.
- **Datos:** PostgreSQL, con bases separadas para identidad y votación.
- **Despliegue:** contenedores, para poder elegir nube o centro de datos local.
- **Criptografía:** `threshold-elgamal` sobre `@noble/curves` para la demo, encapsulada en `packages/cripto`, con un verificador rápido en Rust sobre `curve25519-dalek`. No está auditada. No encontramos en npm un ElectionGuard vigente ni un Belenios utilizable. Antes del piloto hay que auditar esta solución o reemplazarla por una de esas dos.

## 10. Legal, antes de usar datos reales

A revisar con un abogado:

- Ley 25.326 de datos personales: consentimiento, biometría, registro de bases y transferencia al exterior.
- Condiciones de RENAPER o del proveedor de identidad.
- Normas sobre encuestas y su difusión en período electoral, si la consulta es política.
- Plazo de conservación y borrado de las cuentas. Los votos cifrados y el vínculo con cada persona ya se borran 30 días después del cierre.

## 11. Entregas

1. **Prueba técnica (hecha, ver `packages/cripto`):** cifrar, sumar y abrir un bloque con 2 de 3 custodios.
2. **Votar (hecha, ver `apps/`):** identidad simulada, cuenta, una pregunta, voto único y comprobante.
3. **Resultados (hecha, ver `apps/custodio`):** bloques, cierre y bloque final.
4. **Administración (hecha, ver `apps/servidor/src/admin`):** alta de consultas, varias preguntas, requisitos, custodios que generan su propia clave y registro de acciones.
5. **Desagregación (hecha, ver [el diseño](desagregacion.md)):** tablas por dimensión con protección de grupos chicos.
6. **Piloto real ([plan](piloto.md), ensayo listo, custodios reforzados):** proveedor de identidad, revisión legal, auditoría externa y pruebas de carga.

Las entregas 1 a 5 forman la demo. Usa solo datos ficticios y muestra un aviso permanente de que es una simulación.

### La demo está lista cuando

- Una persona nueva completa el recorrido desde un celular sin ayuda.
- Dos votos simultáneos de la misma persona producen uno solo.
- Con bloques de 50: 99 votos no muestran nada, 100 muestran los primeros 50, y un cierre con 107 muestra los 107.
- Ningún pedido, registro o tabla del servidor contiene la opción elegida sin cifrar.
- La herramienta del custodio se niega a abrir una suma con menos votos que el mínimo.
- Un grupo de 49 votos no aparece ni puede calcularse por diferencia.

## 12. Decisiones confirmadas

1. Suma cifrada en lugar de mezcla.
2. Bloque mínimo de 50 votos. Una consulta con menos no publica resultados.
3. Resultados desagregados públicos.
4. Supuestos marcados en este documento.
