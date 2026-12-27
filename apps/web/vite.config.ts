import { readdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { brotliCompressSync, constants, gzipSync } from 'node:zlib'
import react from '@vitejs/plugin-react'
import { defineConfig, type Plugin } from 'vite'

/** Comprime una sola vez, al máximo. El servidor entrega el archivo ya comprimido. */
const comprimir = (): Plugin => {
  let carpeta = ''
  return {
    name: 'comprimir',
    apply: 'build',
    configResolved: (c) => void (carpeta = join(c.root, c.build.outDir)),
    closeBundle() {
      for (const f of readdirSync(carpeta, { recursive: true }) as string[]) {
        if (!/\.(js|css|html|svg|webmanifest)$/.test(f)) continue
        const datos = readFileSync(join(carpeta, f))
        writeFileSync(join(carpeta, `${f}.br`), brotliCompressSync(datos, { params: { [constants.BROTLI_PARAM_SIZE_HINT]: datos.length } }))
        writeFileSync(join(carpeta, `${f}.gz`), gzipSync(datos, { level: 9 }))
      }
    },
  }
}

export default defineConfig({
  plugins: [react(), comprimir()],
  build: { assetsInlineLimit: 0, modulePreload: { polyfill: false } }, // La política de seguridad no permite código embebido.
  server: { proxy: { '/api': 'http://127.0.0.1:8080' } },
})
