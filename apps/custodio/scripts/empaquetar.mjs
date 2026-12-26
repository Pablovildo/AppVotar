// Junta la herramienta del custodio en un solo archivo, que solo necesita Node.
import { build } from 'esbuild'
import { createHash } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'

const ruta = (r) => fileURLToPath(new URL(r, import.meta.url))
const salida = ruta('../dist/custodio.mjs')
await build({ entryPoints: [ruta('../src/cli.ts')], bundle: true, platform: 'node', format: 'esm', target: 'node22', outfile: salida })
console.log(`${salida}\nHuella SHA-256: ${createHash('sha256').update(readFileSync(salida)).digest('hex')}`)
