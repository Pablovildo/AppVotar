import { PGlite } from '@electric-sql/pglite'
import pg from 'pg'

type Fila = Record<string, any>

export interface Bd {
  consultar<T extends Fila = Fila>(sql: string, parametros?: unknown[]): Promise<T[]>
  /** Varias sentencias sin parámetros, para crear el esquema. */
  ejecutar(sql: string): Promise<void>
  /** Todo o nada. */
  transaccion<R>(f: (bd: Pick<Bd, 'consultar'>) => Promise<R>): Promise<R>
  cerrar(): Promise<void>
}

/** PostgreSQL real si hay URL; si no, uno embebido en `carpeta` (o en memoria). `esquema`: para que dos servicios compartan una base sin mezclar tablas. */
export async function abrirBd(url?: string, carpeta?: string, esquema?: string): Promise<Bd> {
  if (url) {
    const pool = new pg.Pool({ connectionString: url, ...(esquema && { options: `-c search_path=${esquema}` }) })
    // Sin esto, un reinicio de la base termina también este proceso. El próximo pedido abre otra conexión.
    const cortada = (e: Error & { code?: string }) => console.error('Se cortó una conexión con la base', e.code ?? '')
    pool.on('error', cortada)
    if (esquema) await pool.query(`CREATE SCHEMA IF NOT EXISTS ${esquema}`)
    return {
      consultar: async (sql, p) => (await pool.query(sql, p)).rows,
      ejecutar: async (sql) => void (await pool.query(sql)),
      async transaccion(f) {
        const cliente = await pool.connect()
        cliente.on('error', cortada)
        let rota: Error | undefined
        try {
          await cliente.query('BEGIN')
          const r = await f({ consultar: async (sql, p) => (await cliente.query(sql, p)).rows as any })
          await cliente.query('COMMIT')
          return r
        } catch (error) {
          await cliente.query('ROLLBACK').catch((e) => { rota = e }) // Importa el error original, no este.
          throw error
        } finally {
          cliente.off('error', cortada)
          cliente.release(rota)
        }
      },
      cerrar: () => pool.end(),
    }
  }
  const bd = await PGlite.create(carpeta)
  return {
    consultar: async (sql, p) => (await bd.query(sql, p)).rows as any,
    ejecutar: async (sql) => void (await bd.exec(sql)),
    transaccion: (f) => bd.transaction((t) => f({ consultar: async (sql, p) => (await t.query(sql, p)).rows as any })),
    cerrar: () => bd.close(),
  }
}

/**
 * PostgreSQL conserva las versiones viejas de cada fila y un registro interno (WAL) con todo lo que se escribió, en orden.
 * Reconstruye la tabla en un archivo nuevo y descarta ese registro. Bloquea la tabla mientras dura.
 */
export async function borrarRastros(bd: Bd, tabla: 'votos' | 'habilitados'): Promise<void> {
  await bd.ejecutar(`VACUUM FULL ${tabla}`)
  try {
    await bd.consultar('SELECT pg_switch_wal()')
    await bd.ejecutar('CHECKPOINT')
  } catch (e: any) {
    // Los permisos los da despliegue/bases.sh. Sin ellos el registro interno se descarta más tarde.
    console.error('No se pudo descartar el registro interno de la base', e?.code ?? e?.name)
  }
}

/** Plazo de reclamos, desde el cierre. Después se borran los votos cifrados y todo lo que une a una persona con el suyo. */
export const DIAS_DE_RECLAMO = 30

export const esRepetido = (error: unknown): boolean => (error as { code?: string })?.code === '23505'
