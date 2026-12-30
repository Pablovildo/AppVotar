# Demo pública gratuita, en un solo servidor

Sirve para mostrar AppVotar a posibles interesados y para que algunas personas la prueben desde su celular. Usa dos servicios con plan gratuito: **Render** para la aplicación y **Neon** para la base de datos.

**No sirve para una votación de verdad.** Ver [qué protección se pierde](#qué-protección-se-pierde).

## Instalar

No hace falta la terminal. Pueden cambiar los nombres de algunos botones.

### 1. Crear la base en Neon

1. Creá una cuenta en [neon.com](https://neon.com) y un proyecto nuevo. Elegí la región **AWS US East (N. Virginia)**, la misma del servidor: con otra, el panel puede tardar demasiado.
2. Tocá **Connect** y **desactivá "Connection pooling"**. La dirección no tiene que decir `-pooler`.
3. Copiá la dirección completa, que empieza con `postgresql://`. Incluye la contraseña: no la mandes por chat ni la pongas en el código.

### 2. Publicar en Render

1. Creá una cuenta en [render.com](https://render.com), entrando con GitHub.
2. Elegí **New > Blueprint** y conectá el repositorio de AppVotar.
3. En **Branch**, elegí la rama que tiene el archivo `render.yaml`.
4. Cuando pida **BD**, pegá la dirección de Neon. La otra clave se genera sola.
5. Confirmá que el plan diga **Free** y aplicá. La primera vez puede tardar varios minutos.

### 3. Crear tu acceso de administrador

1. En Render, abrí el servicio y entrá a **Logs**.
2. Buscá el enlace que termina en `#alta-admin=...` y abrilo en el dispositivo que vas a usar. Vence en 24 horas y sirve una sola vez. Si venció, reiniciá el servicio y aparece otro.
3. Creá la passkey con tu huella, rostro o PIN.

Hacelo apenas termine la instalación: quien abra ese enlace primero queda como administrador.

## Mostrarla

La dirección es la que muestra Render, terminada en `onrender.com`. **Abrila un minuto antes de la reunión:** después de 15 minutos sin visitas el servidor se duerme, y la primera visita tarda alrededor de un minuto.

1. Entrá desde **Administrar consultas**, al pie del inicio. La sesión dura una hora.
2. Volvé al inicio y abrí el **Panel de la demo**. Los demás visitantes no lo pueden usar.
3. Agregá 50 votos dos veces. En nuestra prueba, cada vez tardó unos 15 segundos.
4. Hacé que los tres custodios firmen y que dos abran: aparecen los primeros resultados.
5. Para las tablas por sexo, edad y lugar, sumá hasta unos 300 votos, cerrá la consulta y repetí la firma y la apertura.

Cualquiera con la dirección puede votar con una persona inventada. Pediles que **no pongan su email ni una contraseña que usen en otro lado**: el código aparece en pantalla y no se envía nada.

## Qué protección se pierde

| | Demo pública | Tres servidores |
|---|---|---|
| Quién maneja identidad, votos y página | La misma persona | Tres personas distintas |
| Claves de los custodios | En la base de la demo | En la computadora de cada custodio |
| ¿Quien opera puede leer los votos? | **Sí** | No, salvo que se junten suficientes custodios |
| Orden de llegada | Neon guarda el historial de la base unas horas | Se borra al cerrar |

El cifrado, el voto único y los bloques de 50 funcionan igual. Lo que cambia es en quién hay que confiar: acá, en quien opera la demo. Decilo si alguien pregunta por la seguridad, y mostrale [cómo se protege el secreto](anonimato.md).

## Límites del plan gratuito

Los consultamos en diciembre de 2026 y pueden cambiar.

- **Render** duerme el servidor sin visitas y tiene un máximo de horas por mes. No conserva archivos: por eso todo se guarda en Neon.
- **Neon** da 1 GB y 100 horas de cómputo por mes. No uses servicios que visiten la página para mantenerla despierta, porque gastan esas horas.

## Problemas comunes

| Qué pasa | Qué hacer |
|---|---|
| Los registros dicen `sin "-pooler"` | Copiá otra vez la dirección de Neon con "Connection pooling" desactivado |
| La passkey no funciona | La dirección tiene que ser la original de Render. Si usás otra, cargala completa en la variable `ORIGEN` |
| Perdiste la passkey | Borrá el proyecto de Neon, creá otro y cambiá `BD`. Se empieza de cero |
| Querés publicar una versión nueva | En Render, **Manual Deploy**. No se actualiza sola, para no interrumpir una prueba |

**No cambies `CLAVE_MAESTRA`:** las cuentas y las consultas existentes dejarían de funcionar.

## Pasar a tres servidores

Es una instalación nueva, con la [guía del ensayo](ensayo.md). No se trasladan los datos de la demo, porque son inventados y sus claves no estuvieron separadas. El código es el mismo.
