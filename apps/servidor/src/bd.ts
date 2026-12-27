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

/** PostgreSQL real si hay URL; si no, uno embebido en `carpeta` (o en memoria). */
export async function abrirBd(url?: string, carpeta?: string): Promise<Bd> {
  if (url) {
    const pool = new pg.Pool({ connectionString: url })
    // Sin esto, un reinicio de la base termina también este proceso. El próximo pedido abre otra conexión.
    const cortada = (e: Error & { code?: string }) => console.error('Se cortó una conexión con la base', e.code ?? '')
    pool.on('error', cortada)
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

export const esRepetido = (error: unknown): boolean => (error as { code?: string })?.code === '23505'
