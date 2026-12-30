// Solo demo pública: guarda en la base los archivos de los custodios simulados, porque el disco se borra en cada reinicio.
// Por eso, quien opera la demo puede leer los votos. Con custodios reales, sus archivos nunca salen de su equipo.
import { mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname, join, relative } from 'node:path'
import type { Bd } from './bd.ts'

export async function archivosEnBase(bd: Bd, carpeta: string) {
  await bd.ejecutar('CREATE TABLE IF NOT EXISTS archivos_demo (ruta text PRIMARY KEY, contenido text NOT NULL)')
  for (const { ruta, contenido } of await bd.consultar('SELECT ruta, contenido FROM archivos_demo')) {
    const destino = join(carpeta, ruta)
    mkdirSync(dirname(destino), { recursive: true, mode: 0o700 })
    writeFileSync(destino, contenido, { mode: 0o600 })
  }
  return async function guardar(): Promise<void> {
    const archivos = readdirSync(carpeta, { recursive: true, withFileTypes: true })
      .filter((f) => f.isFile() && /\.(json|abiertos)$/.test(f.name))
      .map((f) => join(f.parentPath, f.name))
      .map((f) => ({ ruta: relative(carpeta, f), contenido: readFileSync(f, 'utf8') }))
    await bd.consultar(
      `INSERT INTO archivos_demo SELECT * FROM jsonb_to_recordset($1::jsonb) AS a(ruta text, contenido text)
       ON CONFLICT (ruta) DO UPDATE SET contenido = excluded.contenido`, [JSON.stringify(archivos)])
  }
}
