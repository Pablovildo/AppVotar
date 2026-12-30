# Guía para custodios

Los votos se guardan cifrados. Vos tenés **una parte de la clave**: sola no sirve, y con las de otros custodios abre únicamente totales de 50 votos o más. Nadie puede ver un voto suelto.

Necesitás una computadora con Windows, Mac o Linux. No hace falta saber programar.

## Antes de empezar

1. Instalá [Node](https://nodejs.org), versión 22 o superior.
2. Creá una carpeta y guardá ahí el archivo `custodio.mjs` que te mandaron.
3. Abrí una terminal en esa carpeta. En Windows: clic derecho dentro de la carpeta y **Abrir en Terminal**. En Mac: clic derecho sobre la carpeta y **Nuevo terminal en la carpeta**.
4. Comprobá que el archivo sea el correcto. La huella tiene que ser igual a la que te dieron por teléfono, sin importar las mayúsculas.

   En Windows:

   ```powershell
   Get-FileHash custodio.mjs
   ```

   En Mac o Linux:

   ```bash
   shasum -a 256 custodio.mjs
   ```

## Día 1: generar la clave

Háganlo todos los custodios en la misma llamada.

1. Ejecutá esto con el enlace que recibiste, entre comillas:

   ```bash
   node custodio.mjs "ENLACE" mi-clave.json
   ```

2. Leé los datos de la consulta: preguntas, fechas, quién participa, tamaño de los bloques y tablas. Compará también el **código del servicio de identidad** con el que te dio por teléfono **quien opera identidad**. Si todo coincide, escribí `s` y Enter.
3. Cuando todos hayan hecho el paso anterior, ejecutá:

   ```bash
   node custodio.mjs mi-clave.json
   ```

4. Aparece un código. **Léanlo en voz alta y compárenlo completo.** Si es igual para todos, escribí `s`. Si es distinto, escribí `n`, no sigan y avisen: alguien pudo haber cambiado una clave.
5. Repetí el comando del paso 3 hasta que diga **Clave lista**.

A la última persona que se suma el código le aparece antes. Que espere a los demás para responder.

## Cuidar la clave

- Se crean dos archivos: `mi-clave.json` y, después de firmar el primer bloque, `mi-clave.json.abiertos`. **Van siempre juntos.** El segundo recuerda qué firmaste e impide que te engañen para aislar un voto.
- No se los mandes a nadie, tampoco a quien organiza.
- Hacé una copia de los dos en un pendrive **después de cada uso** y guardalo en un lugar seguro.
- Nunca uses una copia vieja si ya firmaste más bloques.
- Si perdés los archivos, avisá enseguida. Si se pierden demasiadas claves, los resultados no se pueden recuperar.

## Durante la votación y al cierre

Cuando te avisen, ejecutá:

```bash
node custodio.mjs mi-clave.json
```

Cada bloque se abre en dos pasos, para que ustedes se controlen entre sí:

1. **Firmar.** La herramienta revisa los votos y te pregunta si querés firmar. Escribí `s`. Tu firma dice "vi exactamente estos votos".
2. **Abrir.** Cuando firman suficientes custodios, la herramienta comprueba que todos hayan visto lo mismo y entrega tu parte. No tenés que responder nada.

Si todavía faltan firmas, te dice de quiénes. **Podés dejar la ventana abierta:** cuando firmen, tu parte se entrega sola. Si la cerrás, ejecutá el mismo comando más tarde. Lo más rápido es que todos la abran a la misma hora.

Después del cierre pasa lo mismo con las tablas por grupo. Mirá que ningún grupo tenga menos personas que el mínimo anunciado. Vas a poder firmar un solo conjunto de tablas.

### Comprobar la página

Quien publica la página podría cambiarla para espiar votos. Comprobala antes de que abra la votación y **varias veces mientras está abierta**, sin avisar cuándo. Usá la dirección donde vota la gente y la versión que te dieron por teléfono:

```bash
node custodio.mjs pagina https://votar.tudominio.org ABCD-1234-ABCD-1234-ABCD-1234
```

Tiene que decir **Es la versión esperada**. Si dice "Atención", avisá enseguida a los demás custodios y a quien organiza: nadie tendría que votar hasta saber qué pasó. No hace falta tu clave, así que podés pedirle a otras personas que también la comprueben.

### Controlar a identidad

Unos minutos después del cierre, la herramienta muestra a cuántas personas habilitó el servicio de identidad y comprueba que los votos que firmaste sean de ellas. **Ese número lo tenés que controlar vos:** comparalo con las personas invitadas o validadas. Puede ser mayor que la cantidad de votos, porque hay quien empieza y no termina. Si supera a las personas invitadas, avisá a los demás custodios antes de dar por buenos los resultados.

### Borrar tu clave

**30 días después del cierre**, si ya se publicaron todos los resultados, borrá `mi-clave.json`, `mi-clave.json.abiertos` y todas sus copias, y vaciá la papelera. Ese día el sistema borra los votos cifrados. Si alguien guardó una copia vieja, sin las claves de los custodios no puede abrirla.

No la borres antes: sin ella puede quedar un resultado sin abrir.

## Si algo falla

| Mensaje | Qué hacer |
|---|---|
| Los códigos no coinciden | No sigan. Avisen a todos los custodios |
| El servidor muestra una clave que no es la tuya | No sigas. Avisá a todos los custodios |
| Esta invitación ya se usó | Si no fuiste vos, avisá: alguien ocupó tu lugar |
| Falta el archivo .abiertos o no es el último | No sigas. Buscá la copia más reciente de los dos archivos |
| Algún voto ya se contó en otra apertura | No insistas. Avisá a los demás custodios |
| Faltan firmas de otros custodios | Si la herramienta decía que ya estaban todas, no sigas y avisá: alguien pudo haber visto otros votos |
| Hay un voto sin una habilitación válida | No sigas. Avisá a los demás custodios: hay un voto que el servicio de identidad no autorizó |
| Hay un voto de alguien que no figura en el registro | No sigas. Avisá a los demás custodios: identidad no declaró a alguien que votó |
| El registro de personas habilitadas no es válido | No sigas. Avisá: alguien cambió el registro o no lo firmó identidad |
| Falta el registro de identidad | Es normal unos minutos después del cierre. Si al día siguiente sigue igual, avisá |
| Alguien los cambió, o Esperabas la versión… | La página no es la correcta. Avisá enseguida: nadie tendría que votar hasta saber por qué |
| Esta credencial ya se está usando en otra ventana | Cerrá la otra terminal |
| No se pudo conectar | Revisá tu conexión y repetí el comando. No se pierde nada |
