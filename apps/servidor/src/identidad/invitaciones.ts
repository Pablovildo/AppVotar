// Ensayo con personas reales: cada invitación trae una persona inventada. Nadie carga datos propios.
import { createHash, randomBytes, randomInt } from 'node:crypto'
import type { Bd } from '../bd.ts'
import { Aviso } from '../http.ts'

export const ESQUEMA_INVITACIONES = `
CREATE TABLE IF NOT EXISTS invitaciones (
  ficha_hash text PRIMARY KEY,
  dni text NOT NULL UNIQUE, -- De prueba: siempre empieza con 99.
  abierta boolean NOT NULL DEFAULT false
);`
const sha = (s: string) => createHash('sha256').update(s).digest('hex')
export const emailDe = (dni: string) => `${dni}@ensayo.test`

/** Alterna F y M para que la tabla por sexo tenga dos grupos parejos. Evita los DNI que simulan un rechazo. */
const dniDeEnsayo = (i: number): string => {
  for (;;) {
    const n = 99_000_000 + randomInt(1_000_000)
    if (n % 100 > 2 && n % 3 === i % 2) return String(n)
  }
}

export async function crearInvitaciones(bd: Bd, cantidad: number): Promise<string[]> {
  if (!Number.isSafeInteger(cantidad) || cantidad < 1 || cantidad > 5000) throw new Error('La cantidad va de 1 a 5000')
  await bd.ejecutar(ESQUEMA_INVITACIONES)
  return bd.transaccion(async (q) => {
    const fichas: string[] = []
    while (fichas.length < cantidad) {
      const ficha = randomBytes(18).toString('base64url')
      const nueva = await q.consultar(
        'INSERT INTO invitaciones (ficha_hash, dni) VALUES ($1, $2) ON CONFLICT DO NOTHING RETURNING 1', [sha(ficha), dniDeEnsayo(fichas.length)])
      if (nueva.length) fichas.push(ficha)
    }
    return fichas
  })
}

/** Devuelve siempre la misma persona: el enlace también sirve para recuperar la cuenta. */
export async function abrirInvitacion(bd: Bd, ficha: string): Promise<{ dni: string; email: string }> {
  const [i] = await bd.consultar('UPDATE invitaciones SET abierta = true WHERE ficha_hash = $1 RETURNING dni', [sha(ficha)])
  if (!i) throw new Aviso(404, 'Esta invitación no existe. Abrí de nuevo el enlace que te enviaron.')
  return { dni: i.dni, email: emailDe(i.dni) }
}
