// Compila la página del ensayo desde este código y muestra su versión, para compararla con la publicada.
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { build } from 'vite'

const [identidad, votacion] = process.argv.slice(2)
if (!identidad || !votacion) {
  console.error('Uso: npm run version-pagina -- <dominio de identidad> <dominio de votación>')
  process.exit(2)
}
process.env.VITE_IDENTIDAD = `https://${identidad}`
process.env.VITE_VOTACION = `https://${votacion}`
const outDir = mkdtempSync(join(tmpdir(), 'appvotar-pagina-'))
try {
  await build({ root: fileURLToPath(new URL('..', import.meta.url)), mode: 'ensayo', logLevel: 'warn', build: { outDir, emptyOutDir: true } })
} finally {
  rmSync(outDir, { recursive: true, force: true })
}
