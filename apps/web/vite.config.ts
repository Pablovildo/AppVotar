import { readdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join, relative, resolve } from 'node:path'
import { brotliCompressSync, constants, gzipSync } from 'node:zlib'
import react from '@vitejs/plugin-react'
import { defineConfig, type Plugin } from 'vite'
import { ponerCodigo, versionDe } from '../custodio/src/version.ts'

/** Una dirección de otro servidor. Vacía: el mismo de la página. */
const origen = (nombre: string) => {
  const o = process.env[nombre] ?? ''
  if (o && new URL(o).origin !== o) throw new Error(`${nombre} tiene que ser una dirección sin barra final, como https://id.ejemplo.org`)
  return o
}

/** Los servicios pueden estar en otras direcciones. Va todo escrito en la página, para que su código de versión lo incluya. */
const pagina = (): Plugin => {
  const identidad = origen('VITE_IDENTIDAD'), votacion = origen('VITE_VOTACION')
  const politica = [
    "default-src 'self'", "base-uri 'none'", "form-action 'none'", "object-src 'none'", "img-src 'self' data:",
    ["connect-src 'self'", identidad, votacion].filter(Boolean).join(' '),
  ].join('; ')
  return {
    name: 'pagina',
    apply: 'build',
    // Los pedidos adelantados tienen que ir al mismo lugar que los de verdad.
    transformIndexHtml: (html) => html
      .replace('<meta charset="utf-8" />', `$&\n    <meta http-equiv="content-security-policy" content="${politica}" />\n    <meta name="version" content="" />`)
      .replace('href="/api/votacion/', `href="${votacion}/api/votacion/`)
      .replace('href="/api/identidad/sesion" crossorigin', identidad ? `href="${identidad}/api/identidad/sesion" crossorigin="use-credentials"` : '$&'),
  }
}

/** Al final: escribe el código de versión y comprime una sola vez, al máximo. El servidor entrega el archivo ya comprimido. */
const terminar = (): Plugin => {
  let carpeta = ''
  return {
    name: 'terminar',
    apply: 'build',
    configResolved: (c) => void (carpeta = resolve(c.root, c.build.outDir)),
    closeBundle() {
      const rutas = readdirSync(carpeta, { recursive: true, withFileTypes: true }).filter((f) => f.isFile())
        .map((f) => relative(carpeta, join(f.parentPath, f.name)).replaceAll('\\', '/')).sort()
      const archivos = new Map(rutas.map((f) => [f, readFileSync(join(carpeta, f))]))
      const version = versionDe(archivos)
      writeFileSync(join(carpeta, 'index.html'), ponerCodigo(archivos.get('index.html')!.toString(), version))
      writeFileSync(join(carpeta, 'version.json'), JSON.stringify(rutas))
      for (const f of rutas) {
        if (!/\.(js|css|html|svg|webmanifest)$/.test(f)) continue
        const datos = readFileSync(join(carpeta, f))
        writeFileSync(join(carpeta, `${f}.br`), brotliCompressSync(datos, { params: { [constants.BROTLI_PARAM_SIZE_HINT]: datos.length } }))
        writeFileSync(join(carpeta, `${f}.gz`), gzipSync(datos, { level: 9 }))
      }
      console.log(`Versión de la página: ${version}`)
    },
  }
}

export default defineConfig({
  plugins: [react(), pagina(), terminar()],
  build: { assetsInlineLimit: 0, modulePreload: { polyfill: false } }, // La política de seguridad no permite código embebido.
  server: { proxy: { '/api': 'http://127.0.0.1:8080' } },
})
