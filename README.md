# AppVotar

Consultas ciudadanas con identidad validada y voto secreto. **Es una demo simulada: no usar con datos reales.**

- [Requisitos y plan de entregas](docs/requisitos.md)
- [Cómo se protege el voto](packages/cripto/README.md)

## Probar la demo

Hace falta Node 22 o superior. No hay que instalar una base de datos.

```bash
npm install
```

```bash
npm run demo
```

Abrí `http://localhost:8080`. Los emails se muestran en pantalla y las personas son inventadas. Para empezar de cero, detené la demo y borrá la carpeta `datos/`.

El **Panel de la demo**, en el aviso amarillo, te deja hacer el papel de los demás: agregar votos inventados, abrir bloques como custodio y cerrar la consulta. Para ver los primeros resultados hacen falta 100 votos y 2 custodios.

### Actuar como custodio desde la terminal

Es la herramienta que usaría un custodio real en su propio equipo. Con la demo andando:

```bash
npm run custodio -- datos/entrega-3/custodios/terreno-estacion/custodio-1.json
```

Al lado de la credencial se crea un archivo `.abiertos`. **No lo borres:** es la memoria que impide abrir dos veces el mismo voto. Para mudar la credencial de equipo hay que mover los dos archivos juntos.

### Desde el celular

El cifrado del navegador exige HTTPS, así que no alcanza con abrir la dirección IP de tu computadora. Podés usar GitHub Codespaces: en el repositorio, **Code > Codespaces**, ejecutá `npm run demo` y abrí la dirección del puerto 8080.

## Estructura

| Carpeta | Qué hace |
|---|---|
| `apps/web` | Aplicación para el votante. Cifra el voto en el dispositivo |
| `apps/servidor/src/identidad` | Validación, cuenta y permisos. Conoce a la persona, no recibe votos |
| `apps/servidor/src/votacion` | Votos cifrados y comprobantes. Conoce un seudónimo, no a la persona |
| `apps/custodio` | Herramienta del custodio. Verifica los votos por su cuenta antes de abrir un total |
| `packages/cripto` | Cifrado, custodios y apertura de totales |

Cada servicio tiene su propia base. Lo único que pasa de uno a otro es un permiso firmado, válido por 10 minutos, con un seudónimo distinto para cada consulta.

## Variables

| Variable | Uso |
|---|---|
| `PUERTO`, `HOST` | Dirección de la demo. Por defecto `8080` y `127.0.0.1` |
| `BD_IDENTIDAD`, `BD_VOTACION` | URL de PostgreSQL. Sin ellas se usa uno embebido |
| `DATOS` | Carpeta de bases embebidas y claves de la demo |
| `BD_PRUEBAS` | URL de PostgreSQL para correr las pruebas contra una base real |

## Pruebas

```bash
npm test
```

```bash
npm run tipos
```

## Pendiente antes de usar datos reales

Además de lo que indica el README de criptografía:

- Conectar un proveedor de identidad y el envío real de emails.
- Correr los dos servicios en procesos separados, con usuarios de base y claves propias. En la demo comparten proceso.
- Límite de intentos compartido entre servidores. Hoy vive en la memoria de cada proceso.
- Configurar proxies y monitoreo para que no guarden IP ni horario de los votos.
- Quitar el panel de la demo y hacer que cada custodio genere su clave en su propio equipo. Hoy el servidor crea las tres, así que podría abrir votos.
- Publicar la huella de cada consulta por un canal independiente, para que nadie pueda reemplazar la clave.
