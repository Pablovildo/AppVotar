// Registro encadenado: cada entrada incluye el hash de la anterior. Cambiar o borrar una
// rompe la cadena. Para detectar que se rehizo entera hay que guardar afuera la última huella.
import { huella } from '@appvotar/cripto'
import type { Bd } from '../bd.ts'

type Q = Pick<Bd, 'consultar'>
export type Entrada = { n: number; momento: string; quien: string; accion: string; detalle: string; huella: string }

export const ESQUEMA_AUDITORIA = `
CREATE TABLE IF NOT EXISTS auditoria (
  n int PRIMARY KEY,
  momento text NOT NULL,
  quien text NOT NULL,
  accion text NOT NULL,
  detalle text NOT NULL,
  huella text NOT NULL
);`

const calcular = (previa: string, e: Omit<Entrada, 'huella'>) =>
  huella({ previa, n: e.n, momento: e.momento, quien: e.quien, accion: e.accion, detalle: e.detalle })

/** Debe llamarse dentro de la misma transacción que la acción: o quedan las dos, o ninguna. */
export async function anotar(q: Q, quien: string, accion: string, detalle: string): Promise<void> {
  await q.consultar('LOCK TABLE auditoria IN EXCLUSIVE MODE')
  const [ultima] = await q.consultar('SELECT n, huella FROM auditoria ORDER BY n DESC LIMIT 1')
  const e = { n: (ultima?.n ?? 0) + 1, momento: new Date().toISOString(), quien, accion, detalle }
  await q.consultar('INSERT INTO auditoria (n, momento, quien, accion, detalle, huella) VALUES ($1, $2, $3, $4, $5, $6)',
    [e.n, e.momento, e.quien, e.accion, e.detalle, calcular(ultima?.huella ?? '', e)])
}

export async function leerAuditoria(q: Q): Promise<{ integra: boolean; entradas: Entrada[] }> {
  const entradas = await q.consultar<Entrada>('SELECT * FROM auditoria ORDER BY n')
  const integra = entradas.every((e, i) => e.n === i + 1 && e.huella === calcular(entradas[i - 1]?.huella ?? '', e))
  return { integra, entradas: entradas.reverse() }
}
