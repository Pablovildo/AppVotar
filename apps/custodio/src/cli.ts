import { createInterface } from 'node:readline/promises'
import { resolve } from 'node:path'
import { abrirHerramienta, porHttp } from './herramienta.ts'

const [archivo, servidor = 'http://localhost:8080'] = process.argv.slice(2)
if (!archivo) {
  console.error('Uso: npm run custodio -- <archivo de credencial> [servidor]')
  process.exit(2)
}
const teclado = createInterface({ input: process.stdin, output: process.stdout })
// Leer por líneas, y no con question(), conserva las respuestas que llegan antes de tiempo.
const respuestas = teclado[Symbol.asyncIterator]()
async function preguntar(texto: string): Promise<string> {
  process.stdout.write(texto)
  const { value, done } = await respuestas.next()
  return done ? '' : value.trim().toLowerCase()
}
try {
  // npm cambia de carpeta al ejecutar: INIT_CWD es donde estaba la persona.
  const h = await abrirHerramienta(resolve(process.env.INIT_CWD ?? '.', archivo), porHttp(servidor))
  try {
    console.log(`\nCustodio ${h.numero}: ${h.titulo}`)
    const pendientes = await h.pendientes()
    if (!pendientes.length) console.log('No hay bloques para abrir.')
    for (const b of pendientes) {
      const r = await preguntar(`¿Abrir el total del bloque ${b.numero}, de ${b.cantidad} votos? (s/n) `)
      if (r !== 's') continue
      console.log('Verificando los votos…')
      console.log((await h.abrir(b)) ? 'Listo. El total ya es público.' : 'Listo. Faltan otros custodios.')
    }
  } finally {
    h.cerrar()
  }
} catch (error) {
  console.error(`No se pudo continuar: ${error instanceof Error ? error.message : error}`)
  process.exitCode = 1
} finally {
  teclado.close()
}
