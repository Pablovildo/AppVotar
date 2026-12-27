# Plan del piloto real

**Estado: en curso.** Es la entrega 6. El ensayo está listo para instalar: ver la [guía](ensayo.md). Fuentes consultadas el 26 de diciembre de 2026.

## Resumen

Conviene llegar al piloto en tres pasos, cada uno con más riesgo que el anterior:

1. **Ensayo:** personas reales con DNI inventados. No usa datos personales y no depende de RENAPER.
2. **Preparación:** identidad, revisión legal y auditoría, en paralelo.
3. **Piloto:** una consulta real, chica y sobre un tema no político.

**Hay una duda que puede cambiar el diseño.** Un convenio firmado por RENAPER dice que los datos consultados se destruyen después de validar y no se pueden guardar. AppVotar guarda sexo, fecha de nacimiento, ciudad y provincia para controlar requisitos y armar las tablas por grupo. Hay que resolverlo antes de programar la conexión.

## Lo que averiguamos

No pudimos abrir los sitios oficiales desde el entorno de trabajo. Leímos extractos a través de un buscador. **Un abogado tiene que confirmar todo contra los textos vigentes.**

| Tema | Qué encontramos | Qué implica |
|---|---|---|
| Acceso a RENAPER | Firman organismos públicos y entidades privadas que demuestren un interés legítimo. Se tramita por TAD ([servicios](https://www.argentina.gob.ar/sid/modalidades-y-productos), [modelo de 2018](https://www.argentina.gob.ar/sites/default/files/infoleg/314760/disp4133.pdf)) | Hace falta una organización responsable |
| Prueba de vida | La validación de rostro de RENAPER [no la incluye](https://www.argentina.gob.ar/sid/modalidades-y-productos) | Se necesita otro proveedor para esa parte |
| Guardar datos | [Un convenio firmado](https://www4.hcdn.gob.ar/modernizacion/p-remoto/20201%20CONVENIO%20UNICO%20DE%20CONFRONTE%20DE%20DATOS%20PERSONALES%20ENTRE%20EL%20RENAPER%20Y%20LA%20HCDN.PDF) lo prohíbe, y también enviarlos fuera del país | Puede cambiar el diseño y limitar el alojamiento |
| Precio de RENAPER | Según [la prensa](https://www.elheraldo.com.ar/noticias/interes-general/renaper-fijo-nuevos-aranceles-aumentan-el-pasaporte-y-el-dni), $60 por consulta de datos hasta 40.000 por mes, desde marzo de 2026. No encontramos el precio de la validación de rostro | Pedir el cuadro vigente |
| Precio de un proveedor | [Didit](https://didit.me/es/solutions/countries/argentina/) publica USD 0,33 por el paquete de documento y selfie, y USD 0,20 por la consulta a RENAPER | Unos USD 160 para 300 personas, sin contar reintentos. Pedir cotización a más de uno |
| Datos personales | La [Ley 25.326](https://www.argentina.gob.ar/normativa/nacional/norma-64790/actualizacion) sigue vigente. Las opiniones políticas son datos sensibles. Hay proyectos de reforma en el Congreso | Evitar temas políticos en el piloto |
| Encuestas electorales | Quien publica encuestas en campaña debe [inscribirse](https://www.electoral.gob.ar/nuevo/paginas/cne/empresas.php), y hay una veda previa a la elección | Es otro motivo para evitar temas políticos: 2027 es año electoral |
| Criptografía | [Un trabajo de 2024](https://eprint.iacr.org/2024/915) advierte que una referencia muy usada para repartir claves entre custodios es insegura | No sabemos si nos afecta. Es la primera pregunta para la auditoría |

## Antes: demo pública

Para buscar interesados y financiamiento alcanza con la [demo gratuita en un solo servidor](demo-publica.md). Las pruebas de uso con 5 a 8 personas también se pueden hacer ahí. El ensayo de 120 personas necesita los tres servidores.

## Paso 1: ensayo con personas

Sirve para encontrar problemas de uso antes de gastar en contratos.

- **Primero, 5 a 8 personas** de distintas edades votan desde su celular mientras alguien mira sin ayudar. Se corrige lo que falle.
- **Después, 120 personas** votan durante unos días, con 5 custodios reales en computadoras distintas.
- Cada persona recibe un DNI de prueba. No se pide DNI, foto ni email reales.
- Se instala con la [guía del ensayo](ensayo.md): acceso por invitación y sin el panel que simula custodios.

**Se avanza si:**

- Al menos 9 de cada 10 personas votan sin ayuda.
- Los custodios completan la clave, los bloques y el cierre con la guía escrita.
- Los totales coinciden con el control independiente y nadie vota dos veces.
- Se recupera el sistema desde una copia de seguridad sin perder votos.

## Paso 2: preparación

### Identidad

Recomendación: **un proveedor habilitado para el piloto**, en lugar de un convenio directo. Resuelve la prueba de vida y evita que manejemos las fotos. A cambio, un tercero procesa datos biométricos, así que el contrato importa.

Para resolver la duda sobre los datos, hay tres caminos:

| Opción | Cómo funciona | Costo |
|---|---|---|
| **A. Usar lo que dice el documento (recomendada)** | La persona presenta su DNI y consiente que se guarden esos datos. RENAPER solo responde si coinciden | El abogado y RENAPER tienen que aceptar la diferencia |
| **B. No guardar datos exactos** | Se guardan solo tramo de edad, sexo y provincia | Se pierden la tabla por ciudad y los requisitos por localidad o edad exacta |
| **C. No guardar nada** | Solo se registra que la persona existe y es única | Se pierden todas las tablas por grupo |

Si A no se acepta, el piloto sale con B.

**Preguntas para el proveedor o RENAPER**

1. ¿Podemos guardar sexo, nacimiento, ciudad y provincia tomados del documento, con consentimiento? ¿Por cuánto tiempo?
2. ¿Podemos usarlos para publicar estadísticas en grupos de 50 personas o más?
3. ¿Una consulta no vinculante cuenta como interés legítimo? ¿Hace falta un convenio propio además del contrato con el proveedor?
4. ¿La respuesta incluye el domicilio, o hay que leerlo del documento?
5. ¿Dónde se procesan las fotos, cuándo se borran y cómo se comprueba?
6. ¿Qué pasa con quien no puede completar la selfie?
7. ¿Hay un entorno de pruebas, y cuánto cuestan los intentos fallidos?

### Legal

**Preguntas para el abogado**

1. ¿Quién es responsable de los datos, y qué bases hay que inscribir?
2. ¿El voto cifrado, asociado a un seudónimo, es un dato sensible? ¿Aplica la excepción para encuestas del artículo 28, que exige que nadie sea identificable?
3. ¿Qué textos de consentimiento necesitan la identidad, la selfie y las tablas por grupo?
4. ¿Se pueden usar proveedores o servidores fuera del país?
5. ¿Desde qué edad se puede participar sin autorización?
6. ¿Cuánto tiempo se guarda cada dato, y cómo se responde un pedido de borrado si la persona ya votó?
7. ¿Cómo hay que presentar una consulta no vinculante para que no se confunda con una elección o una encuesta electoral?

### Auditoría

Hacen falta dos trabajos distintos: una revisión de la criptografía y una prueba de penetración. La auditoría tiene que hacerla alguien independiente del desarrollo.

### Lo que encontró la revisión independiente

Antes del ensayo, una revisión hecha desde cero encontró 21 puntos. Los que se podían resolver ya están corregidos. Quedaban tres puntos de diseño. El código de los tres está hecho, y **antes del piloto** hay que repartir los roles entre personas distintas:

1. **Custodios que se controlan entre sí (hecho).** Cada uno firma qué votos vio, y nadie entrega su parte sin las firmas de los demás sobre los mismos votos. Recomendamos **5 custodios, 3 para abrir y 4 firmas**.
2. **Votantes habilitados por un servicio independiente (hecho en el código).** Cada voto lleva una firma de identidad y otra del dispositivo de quien vota, y los custodios rechazan el que no las tenga. Identidad y votación se instalan en servidores distintos, con bases, claves y dominios propios. Al cierre, identidad publica un registro firmado de a cuántas personas habilitó. Los custodios controlan que cada voto esté ahí. **Falta** elegir quién opera cada servicio: si es la misma persona, la separación no protege.
3. **Página publicada por alguien distinto de quien opera la votación (hecho en el código).** Es un tercer servidor, solo con archivos. Muestra su versión al pie, y cualquiera puede recalcularla desde el código y comprobar la página publicada. **Falta** elegir quién la publica. No detecta una página distinta mostrada a una sola persona: eso lo resolvería una aplicación instalada.

**Preguntas para la auditoría criptográfica**

1. ¿La generación de claves entre custodios es segura, incluida la falla descrita en 2024?
2. ¿Conviene seguir con `threshold-elgamal`, que no está auditada, o reemplazarla?
3. ¿Hay fugas por tiempo de cómputo que se puedan aprovechar?
4. ¿La revisión de las tablas por grupo deja pasar combinaciones que aíslen a alguien?
5. ¿Quien controla el servidor puede agregar votos falsos sin que se note?
6. ¿El verificador rápido acepta exactamente lo mismo que el de referencia? ¿Es seguro el armado propio de las pruebas al cifrar?
7. ¿El control de firmas entre custodios se puede esquivar de alguna forma?
8. ¿Se puede publicar una página que espíe votos y pase la comprobación de versión?

Nuestra respuesta a la quinta: **quien opera solo la votación no puede.** Quien opera identidad puede inventar personas, pero el registro público muestra cuántas habilitó. Se nota si alguien independiente compara ese número con las validaciones que facturó el proveedor, así que **ese control tiene que estar en el plan de la consulta**. Si los dos operadores se ponen de acuerdo, además del total peligra el secreto: con 49 votos fabricados en un bloque se deduce el que falta.

### Operación

- Tres servidores separados (identidad, votación y página), con accesos en manos de personas distintas. Lo ideal es que sean de organizaciones distintas.
- El dominio, a nombre de la organización responsable y con doble factor: quien lo controla puede desviar las tres direcciones.
- Al menos dos personas ajenas a la publicación comprueban la página todos los días.
- Una persona ajena a los dos compara el registro de habilitados con las validaciones del proveedor.
- Alojamiento en Argentina, salvo que el abogado confirme que no hace falta.
- Copias de seguridad cifradas y una restauración probada.
- Una persona de guardia, un canal de ayuda y un criterio escrito para cancelar la consulta.

## Paso 3: piloto

| Tema | Recomendación |
|---|---|
| Pregunta | Una sola y no política, por ejemplo una mejora en un club, cooperativa o barrio |
| Personas | Unas 300. Con menos, casi todos los grupos quedan unidos |
| Tablas | Sexo y edad. Con 300 votos, provincia y ciudad agregan poco |
| Bloques y grupos | 50 personas como mínimo |
| Custodios | 5 personas de organizaciones distintas, ninguna administradora |
| Duración | Una semana |
| Aviso | "Consulta no vinculante. No es una elección", visible en todo el recorrido |

**No se abre si falta alguna de estas condiciones:**

- [ ] Contrato de identidad firmado y duda sobre los datos resuelta.
- [ ] Aprobación escrita del abogado.
- [ ] Auditorías hechas y problemas graves corregidos y verificados.
- [ ] Prueba de carga con diez veces la cantidad esperada.
- [ ] Copia de seguridad restaurada en una prueba.
- [ ] Custodios capacitados y claves respaldadas.
- [ ] Identidad, votación y página operadas por personas distintas, y alguien designado para controlar el registro.
- [ ] Forma alternativa de validar a quien no puede hacer la selfie.

**Sale bien si** nadie vota dos veces, no hay incidentes de datos, al menos 8 de cada 10 personas que empiezan logran votar y los custodios abren los resultados sin asistencia técnica.

## Qué puede avanzar ya en el código

No depende de contratos. En este orden:

1. **Publicar el ensayo (hecho):** contenedores, versión sin panel, acceso por invitación y registros sin IP ni horario de votos.
2. **Separar identidad, votación y página (hecho):** servidores, dominios, claves y bases propios, y pedidos firmados entre ellos.
3. **Custodios:** firmas cruzadas antes de abrir (hecho), archivo de clave protegido con frase, herramienta firmada y [guía paso a paso](guia-custodios.md) (la guía está hecha).
4. **Administración:** dos personas para publicar o cancelar, y baja de administradores.
5. **Registro público de personas habilitadas (hecho)** para detectar votantes agregados.
6. **Operación:** envío real de emails, límites de intentos compartidos, borrado de las cuentas por plazo y prueba de carga. Las copias y el borrado de los votos cifrados a los 30 días del cierre ya están hechos.
7. **Conector de identidad**, cuando se elija proveedor.

El ensayo necesita el punto 1 y la guía del punto 3. Los puntos 2 a 6 van antes de la auditoría, para no pagarla dos veces.

## Qué hace falta de quien organiza

| Decisión | Recomendación |
|---|---|
| Organización responsable | Una entidad con personería jurídica, no una persona |
| Comunidad para el piloto | Una a la que ya se tenga acceso y que confíe en quien organiza |
| Custodios | Conversar ya con 5 personas de organizaciones distintas |
| Presupuesto | Pedir cotización de abogado, dos auditorías, proveedor y alojamiento. No estimamos los totales porque no tenemos precios confiables |

## Riesgos principales

| Riesgo | Qué hacemos |
|---|---|
| No se permite guardar los datos | Opción B, sin ciudad |
| La auditoría pide cambiar la criptografía | Está aislada en `packages/cripto`, así que el resto cambia poco |
| Se pierden claves de custodios | Más custodios que los necesarios y copias de respaldo probadas. Sin suficientes claves no hay resultados |
| Se la confunde con una elección | Aviso permanente y tema no político |
| La selfie deja afuera a personas | Alternativa de validación y medición de abandonos |
