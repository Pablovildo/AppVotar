# AppVotar

Consultas ciudadanas con identidad validada y voto secreto. **Es una demo simulada: no usar con datos reales.**

- [Requisitos y plan de entregas](docs/requisitos.md)
- **[Cómo se protege el secreto del voto](docs/anonimato.md)**: cómo funciona y cómo auditarlo
- [Detalle de la criptografía](packages/cripto/README.md)
- [Cómo se protegen los resultados por sexo, edad y lugar](docs/desagregacion.md)
- **[Publicar la demo gratis, en un solo servidor](docs/demo-publica.md)**
- [Plan del piloto real](docs/piloto.md)
- [Guía para organizar el ensayo](docs/ensayo.md) y [guía para custodios](docs/guia-custodios.md)

## Probar la demo

Hace falta Node 22 o superior. No hay que instalar una base de datos.

```bash
npm install
```

```bash
npm run demo
```

Abrí `http://localhost:8080`. Los emails se muestran en pantalla y las personas son inventadas. Para empezar de cero, detené la demo y borrá la carpeta `datos/`.

El **Panel de la demo**, en el aviso amarillo, te deja hacer el papel de los demás: agregar votos inventados, firmar y abrir bloques como custodio, y cerrar la consulta. Para ver los primeros resultados hacen falta 100 votos, la firma de los 3 custodios y que 2 abran.

Los resultados por sexo, edad, provincia y ciudad aparecen después del cierre, cuando los 3 custodios firman las tablas y 2 las abren. Conviene agregar unos 300 votos: con pocos, casi todos los grupos quedan unidos.

### Administrar

La primera vez, la demo muestra en la terminal un enlace para crear el primer administrador. Pide una passkey: huella, rostro o PIN del dispositivo. Después se entra desde **Administrar consultas**, al pie del inicio.

1. Creá la consulta y revisá el borrador.
2. Invitá a los custodios. Cada uno recibe un enlace propio.
3. Los custodios generan su clave. En la demo podés hacerlo por ellos desde el panel.
4. Publicá. Desde ese momento no se puede modificar, solo cancelar.

### Actuar como custodio desde la terminal

Es la herramienta que usaría un custodio real en su propio equipo. Con la demo andando y el enlace de invitación:

```bash
npm run custodio -- "http://localhost:8080/#custodio=..." mi-clave.json
```

Para seguir, tanto con la clave como con la apertura de bloques, se usa solo el archivo:

```bash
npm run custodio -- mi-clave.json
```

**Guardá bien ese archivo y el `.abiertos` que aparece al lado.** El primero es tu parte de la clave. El segundo es la memoria que impide contar dos veces el mismo voto. Para cambiar de equipo hay que mover los dos juntos.

### Desde el celular

El cifrado del navegador exige HTTPS, así que no alcanza con abrir la dirección IP de tu computadora. Podés [publicar la demo gratis](docs/demo-publica.md) o usar GitHub Codespaces: en el repositorio, **Code > Codespaces**, ejecutá `npm run demo` y abrí la dirección del puerto 8080.

## Estructura

| Carpeta | Qué hace |
|---|---|
| `apps/web` | Aplicación para el votante. Cifra el voto en el dispositivo |
| `apps/servidor/src/identidad` | Validación, cuenta y permisos. Conoce a la persona, no recibe votos |
| `apps/servidor/src/votacion` | Votos cifrados y comprobantes. Conoce un seudónimo, no a la persona |
| `apps/servidor/src/admin` | Administradores, alta de consultas y registro de acciones |
| `apps/custodio` | Herramienta del custodio. Genera su clave, verifica y firma los votos por su cuenta, y controla las firmas de los demás antes de abrir un total |
| `despliegue` | Instalación del ensayo con contenedores, copias y restauración |
| `packages/cripto` | Cifrado, custodios y apertura de totales |

En la demo los dos servicios corren juntos. En el [ensayo](docs/ensayo.md) van en servidores distintos (`apps/servidor/src/entre-servicios.ts`), y la página en un tercero (`despliegue/pagina.yaml`). Cada uno tiene su propia base y sus claves. De identidad a votación pasan un permiso firmado, válido por 10 minutos, con un seudónimo distinto para cada consulta, y la habilitación firmada que acompaña a cada voto. Los custodios comprueban esa habilitación. Al cierre, identidad publica un registro firmado de a cuántas personas habilitó.

## Variables

| Variable | Uso |
|---|---|
| `PUERTO`, `HOST` | Dirección de la demo. Por defecto `8080` y `127.0.0.1` |
| `BD_IDENTIDAD`, `BD_VOTACION` | Demo: URL de PostgreSQL. Sin ellas se usa uno embebido |
| `ORIGEN` | Demo: dirección pública exacta. Las passkeys solo funcionan ahí |
| `ROL` | Ensayo: `identidad` o `votacion` |
| `ORIGEN_IDENTIDAD`, `ORIGEN_VOTACION`, `ORIGEN_PAGINA` | Ensayo: direcciones públicas de los servicios y de la página |
| `BD` | Ensayo: URL de PostgreSQL de ese servicio. Demo pública: la única base |
| `CLAVE_MAESTRA` | Demo pública: de ella salen todas las claves del servidor |
| `VITE_IDENTIDAD`, `VITE_VOTACION` | Al compilar la página: direcciones de los servicios, si son otras |
| `DATOS` | Carpeta de claves y, en la demo, de bases embebidas |
| `PROXIES` | Ensayo y demo pública: cuántos proxies hay delante. Sin este dato, todas las personas comparten el límite de intentos |
| `BD_PRUEBAS` | URL de PostgreSQL para correr las pruebas contra una base real |
| `VERIFICADOR` | Con `referencia`, verifica con el programa más lento. Ver [los dos verificadores](packages/cripto/README.md#dos-verificadores) |

## Pruebas

```bash
npm test
```

```bash
npm run tipos
```

Solo las del anonimato, explicadas en [cómo se protege el secreto del voto](docs/anonimato.md):

```bash
npm run auditar-anonimato
```

## Pendiente antes de usar datos reales

Además de lo que indica el README de criptografía:

- Conectar un proveedor de identidad y el envío real de emails.
- Poner identidad, votación y página a cargo de personas distintas, y designar a alguien que compare el registro de habilitados con las validaciones del proveedor.
- Que la auditoría externa revise la búsqueda de personas aisladas al combinar tablas.
- Límite de intentos compartido entre servidores. Hoy vive en la memoria de cada proceso.
- Configurar proxies y monitoreo para que no guarden IP ni horario de los votos.
- Publicar la página con alguien que no opere la votación, y designar a quienes la comprueben. Ver la [revisión independiente](docs/piloto.md#lo-que-encontró-la-revisión-independiente).
- Definir cuándo se borran las cuentas, y usar discos cifrados. Ver los [límites conocidos](docs/anonimato.md#límites-conocidos), L7 y L8.
- Quitar el panel de la demo: tiene en el servidor las claves de los custodios que simula, así que podría abrir votos.
- Distribuir la herramienta del custodio firmada y por un canal independiente, y proteger el archivo de clave con una frase.
- Exigir dos administradores para publicar o cancelar, y poder dar de baja a uno. Hoy alcanza con uno.
- Guardar fuera del sistema la última huella del registro de acciones.
- Publicar la huella de cada consulta por un canal independiente, para que nadie pueda reemplazar la clave.
