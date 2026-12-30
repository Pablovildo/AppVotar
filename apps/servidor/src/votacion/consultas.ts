// Ciclo de vida: borrador → claves → publicada → cerrada. Se puede cancelar antes de cerrar.
import {
  congelarConsulta, huella, validarConfig, verificarAporte,
  type AporteClave, type ConfigConsulta, type Consulta,
} from '@appvotar/cripto'
import { createHash, randomBytes } from 'node:crypto'
import type { Bd } from '../bd.ts'
import { Aviso } from '../http.ts'
import { ESQUEMA_TABLAS } from './tablas.ts'

type Q = Pick<Bd, 'consultar'>
export type Estado = 'borrador' | 'claves' | 'publicada' | 'cerrada' | 'cancelada'
/** Lo que ve el público: "publicada" se abre y se cierra sola según las fechas. */
export type Fase = 'programada' | 'abierta' | 'cerrando' | 'cerrada' | 'cancelada'

// Sin fechas de votos, IP ni datos personales. El orden interno de las filas se mezcla: ver mezclarEspera.
const ESQUEMA = `
CREATE TABLE IF NOT EXISTS consultas (
  id text PRIMARY KEY,
  numero bigint GENERATED ALWAYS AS IDENTITY,
  estado text NOT NULL DEFAULT 'borrador' CHECK (estado IN ('borrador', 'claves', 'publicada', 'cerrada', 'cancelada')),
  config jsonb NOT NULL,
  datos jsonb, -- La consulta congelada, con la clave de los custodios.
  abre timestamptz NOT NULL,
  cierra timestamptz NOT NULL,
  motivo text
);
CREATE TABLE IF NOT EXISTS custodios (
  consulta_id text NOT NULL REFERENCES consultas ON DELETE CASCADE,
  numero int NOT NULL,
  nombre text NOT NULL,
  invitacion_hash text NOT NULL UNIQUE,
  ficha_hash text UNIQUE,
  aporte jsonb,
  transporte text,
  sobres jsonb,
  confirmo boolean NOT NULL DEFAULT false,
  PRIMARY KEY (consulta_id, numero)
);
CREATE TABLE IF NOT EXISTS votos (
  consulta_id text NOT NULL REFERENCES consultas,
  seudonimo text NOT NULL,
  comprobante text NOT NULL,
  voto jsonb NOT NULL,
  bloque int, -- Se asigna una sola vez. Vacío: todavía espera su bloque.
  PRIMARY KEY (consulta_id, seudonimo)
);
ALTER TABLE votos DROP COLUMN IF EXISTS orden; -- De versiones anteriores.
ALTER TABLE votos ADD COLUMN IF NOT EXISTS credencial jsonb; -- La habilitación de identidad, para que la revisen los custodios.
ALTER TABLE consultas ADD COLUMN IF NOT EXISTS sin_rastros boolean NOT NULL DEFAULT false; -- Terminada, y ya se borró el orden interno.
-- A los 30 días del cierre se vacían los votos. Queda el comprobante, que es público.
ALTER TABLE votos ALTER COLUMN voto DROP NOT NULL;
-- PostgreSQL guarda aparte una muestra de cada columna. De estas no: sobreviviría al borrado.
ALTER TABLE votos ALTER COLUMN seudonimo SET STATISTICS 0, ALTER COLUMN voto SET STATISTICS 0, ALTER COLUMN credencial SET STATISTICS 0;
ALTER TABLE consultas ADD COLUMN IF NOT EXISTS votos_borrados boolean NOT NULL DEFAULT false;
CREATE INDEX IF NOT EXISTS votos_del_bloque ON votos (consulta_id, bloque);
CREATE TABLE IF NOT EXISTS bloques (
  consulta_id text NOT NULL REFERENCES consultas,
  numero int NOT NULL,
  cantidad int NOT NULL,
  resultado jsonb,
  PRIMARY KEY (consulta_id, numero)
);
CREATE TABLE IF NOT EXISTS partes (
  consulta_id text NOT NULL,
  bloque int NOT NULL,
  custodio int NOT NULL,
  parte jsonb NOT NULL,
  PRIMARY KEY (consulta_id, bloque, custodio),
  FOREIGN KEY (consulta_id, bloque) REFERENCES bloques
);
-- Qué custodio firmó cada conjunto. bloque 0: las tablas por grupo.
CREATE TABLE IF NOT EXISTS avales (
  consulta_id text NOT NULL REFERENCES consultas,
  bloque int NOT NULL,
  custodio int NOT NULL,
  aval jsonb NOT NULL,
  PRIMARY KEY (consulta_id, bloque, custodio)
);
-- "prueba": lo que se publica para que cualquiera compruebe el bloque.
-- "tanda": bloques que se publican juntos. Vacía: todavía no es público.
DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema = current_schema() AND table_name = 'bloques' AND column_name = 'tanda') THEN
    ALTER TABLE bloques ADD COLUMN prueba jsonb, ADD COLUMN tanda int;
    UPDATE bloques SET tanda = numero WHERE resultado IS NOT NULL;
  END IF;
END $$;`
export const prepararVotacion = (bd: Bd) => bd.ejecutar(ESQUEMA + ESQUEMA_TABLAS)

export const sha = (s: string) => createHash('sha256').update(s).digest('hex')

/** Usa el reloj de la base, uno solo para todos los servidores. */
export const FASE = `CASE WHEN estado <> 'publicada' THEN estado WHEN now() < abre THEN 'programada'
  WHEN now() >= cierra THEN 'cerrando' ELSE 'abierta' END`

const validar = (config: ConfigConsulta) => {
  try {
    validarConfig(config)
  } catch (error) {
    throw new Aviso(422, `${(error as Error).message}.`)
  }
}

export async function bloquear(q: Q, id: string, ...estados: Estado[]) {
  const [c] = await q.consultar('SELECT *, now() >= cierra AS vencida FROM consultas WHERE id = $1 FOR UPDATE', [id])
  if (!c) throw new Aviso(404, 'No encontramos esa consulta.')
  if (!estados.includes(c.estado)) throw new Aviso(409, 'La consulta cambió de estado. Actualizá la página.')
  return c as { id: string; estado: Estado; config: ConfigConsulta; datos: Consulta | null; vencida: boolean }
}

export const nuevoId = () => `c-${randomBytes(6).toString('hex')}`

export async function guardarBorrador(q: Q, config: ConfigConsulta): Promise<void> {
  validar(config)
  const [previa] = await q.consultar('SELECT 1 FROM consultas WHERE id = $1', [config.id])
  if (previa) await bloquear(q, config.id, 'borrador')
  await q.consultar(
    `INSERT INTO consultas (id, config, abre, cierra) VALUES ($1, $2, $3, $4)
     ON CONFLICT (id) DO UPDATE SET config = excluded.config, abre = excluded.abre, cierra = excluded.cierra`,
    [config.id, JSON.stringify(config), config.abre, config.cierra])
}

export async function borrarBorrador(q: Q, id: string): Promise<void> {
  await bloquear(q, id, 'borrador')
  await q.consultar('DELETE FROM consultas WHERE id = $1', [id])
}

export type Invitacion = { numero: number; nombre: string; invitacion: string }

/** Congela la configuración e invita a los custodios. Las invitaciones se ven una sola vez. */
export async function pedirClaves(q: Q, id: string): Promise<Invitacion[]> {
  const { config, vencida } = await bloquear(q, id, 'borrador')
  if (vencida) throw new Aviso(409, 'La fecha de cierre ya pasó. Corregila antes de seguir.')
  await q.consultar(`UPDATE consultas SET estado = 'claves' WHERE id = $1`, [id])
  const invitaciones = config.nombresCustodios.map((nombre, i) => ({
    numero: i + 1, nombre, invitacion: randomBytes(32).toString('base64url'),
  }))
  for (const c of invitaciones)
    await q.consultar('INSERT INTO custodios (consulta_id, numero, nombre, invitacion_hash) VALUES ($1, $2, $3, $4)',
      [id, c.numero, c.nombre, sha(c.invitacion)])
  return invitaciones
}

/** Descarta las claves generadas para poder corregir o empezar de nuevo. */
export async function volverABorrador(q: Q, id: string): Promise<void> {
  await bloquear(q, id, 'claves')
  await q.consultar('DELETE FROM custodios WHERE consulta_id = $1', [id])
  await q.consultar(`UPDATE consultas SET estado = 'borrador' WHERE id = $1`, [id])
}

export async function publicar(q: Q, id: string): Promise<Consulta> {
  const { config, vencida } = await bloquear(q, id, 'claves')
  if (vencida) throw new Aviso(409, 'La fecha de cierre ya pasó. Volvé a borrador para corregirla.')
  const custodios = await q.consultar('SELECT aporte, confirmo FROM custodios WHERE consulta_id = $1 ORDER BY numero', [id])
  if (!custodios.every((c) => c.confirmo)) throw new Aviso(409, 'Todavía faltan custodios por terminar.')
  const consulta = await congelarConsulta(config, custodios.map((c) => c.aporte))
  await q.consultar(`UPDATE consultas SET estado = 'publicada', datos = $2 WHERE id = $1`, [id, JSON.stringify(consulta)])
  return consulta
}

export async function cancelar(q: Q, id: string, motivo: string): Promise<void> {
  await bloquear(q, id, 'publicada')
  await q.consultar(`UPDATE consultas SET estado = 'cancelada', motivo = $2 WHERE id = $1`, [id, motivo])
}

/** Una consulta publicada no cambia nunca más: alcanza con leerla una vez. El estado se lee siempre. */
const publicadas = new WeakMap<Q, Map<string, Consulta>>()

export async function buscarConsulta(bd: Q, id: string): Promise<{ consulta: Consulta; fase: Fase; motivo: string | null }> {
  let conocidas = publicadas.get(bd)
  if (!conocidas) publicadas.set(bd, (conocidas = new Map()))
  const conocida = conocidas.get(id)
  const [c] = await bd.consultar(
    `SELECT ${conocida ? '' : 'datos, '}motivo, ${FASE} AS fase FROM consultas WHERE id = $1 AND datos IS NOT NULL`, [id])
  if (!c) throw new Aviso(404, 'No encontramos esa consulta.')
  const consulta: Consulta = conocida ?? congelar(c.datos)
  if (!conocida) {
    if (conocidas.size >= 200) conocidas.clear()
    conocidas.set(id, consulta)
  }
  return { consulta, fase: c.fase, motivo: c.motivo }
}

/** La comparten todos los pedidos: que nadie pueda modificarla. */
const congelar = <T>(v: T): T => {
  if (v && typeof v === 'object') Object.values(v).forEach(congelar)
  return Object.freeze(v)
}

// --- Ceremonia de claves, desde el lado del servidor.

export async function leerInvitacion(bd: Q, invitacion: string): Promise<{ numero: number; config: ConfigConsulta }> {
  const [c] = await bd.consultar(
    `SELECT k.numero, k.ficha_hash, c.config FROM custodios k JOIN consultas c ON c.id = k.consulta_id
     WHERE k.invitacion_hash = $1 AND c.estado = 'claves'`, [sha(invitacion)])
  if (!c) throw new Aviso(404, 'La invitación no existe o fue anulada.')
  // Si alguien la usó antes que el custodio, este mensaje lo pone sobre aviso.
  if (c.ficha_hash) throw new Aviso(409, 'Esta invitación ya se usó. Si no fuiste vos, avisá a los demás custodios.')
  return { numero: c.numero, config: c.config }
}

export async function inscribirCustodio(
  bd: Bd, d: { invitacion: string; ficha: string; aporte: AporteClave; transporte: string },
): Promise<void> {
  await bd.transaccion(async (q) => {
    const [c] = await q.consultar(
      `SELECT k.*, c.config FROM custodios k JOIN consultas c ON c.id = k.consulta_id
       WHERE k.invitacion_hash = $1 AND c.estado = 'claves' FOR UPDATE`, [sha(d.invitacion)])
    if (!c) throw new Aviso(404, 'La invitación no existe o fue anulada.')
    if (c.ficha_hash) {
      // Repetir la misma inscripción es un reintento.
      if (c.ficha_hash === sha(d.ficha) && huella(c.aporte) === huella(d.aporte) && c.transporte === d.transporte) return
      throw new Aviso(409, 'Esta invitación ya se usó. Si no fuiste vos, avisá a los demás custodios.')
    }
    if (d.aporte.custodio !== c.numero || !(await verificarAporte(c.consulta_id, c.config.umbral, d.aporte)))
      throw new Aviso(422, 'La clave generada no es válida.')
    await q.consultar('UPDATE custodios SET ficha_hash = $3, aporte = $4, transporte = $5 WHERE consulta_id = $1 AND numero = $2',
      [c.consulta_id, c.numero, sha(d.ficha), JSON.stringify(d.aporte), d.transporte])
  })
}

export async function custodioPorFicha(bd: Q, ficha: string): Promise<{ numero: number; consultaId: string }> {
  const [c] = await bd.consultar('SELECT consulta_id, numero FROM custodios WHERE ficha_hash = $1', [sha(ficha)])
  if (!c) throw new Aviso(401, 'Credencial de custodio inválida, o la consulta volvió a borrador.')
  return { numero: c.numero, consultaId: c.consulta_id }
}

export async function leerCeremonia(bd: Q, consultaId: string, numero: number) {
  const filas = await bd.consultar(
    'SELECT numero, nombre, aporte, transporte, sobres, confirmo FROM custodios WHERE consulta_id = $1 ORDER BY numero', [consultaId])
  return {
    participantes: filas.map((f) => ({
      numero: f.numero, nombre: f.nombre, aporte: f.aporte, transporte: f.transporte, envio: f.sobres !== null, confirmo: f.confirmo,
    })),
    sobres: filas.filter((f) => f.sobres && f.numero !== numero)
      .map((f) => ({ de: f.numero, sobre: f.sobres.find((s: { para: number }) => s.para === numero)?.sobre })),
  }
}

export async function recibirSobres(bd: Bd, consultaId: string, numero: number, sobres: { para: number }[]): Promise<void> {
  await bd.transaccion(async (q) => {
    const { config } = await bloquear(q, consultaId, 'claves')
    const esperados = Array.from({ length: config.custodios }, (_, i) => i + 1).filter((n) => n !== numero)
    if (sobres.map((s) => s.para).sort((a, b) => a - b).join() !== esperados.join()) throw new Aviso(422, 'Faltan partes para algún custodio.')
    await q.consultar('UPDATE custodios SET sobres = $3 WHERE consulta_id = $1 AND numero = $2 AND sobres IS NULL',
      [consultaId, numero, JSON.stringify(sobres)])
  })
}

export async function confirmarClave(bd: Bd, consultaId: string, numero: number, h: string): Promise<void> {
  await bd.transaccion(async (q) => {
    const { config } = await bloquear(q, consultaId, 'claves')
    const aportes = (await q.consultar('SELECT aporte FROM custodios WHERE consulta_id = $1 ORDER BY numero', [consultaId])).map((f) => f.aporte)
    if (aportes.some((a) => !a) || (await congelarConsulta(config, aportes)).huella !== h)
      throw new Aviso(422, 'La consulta que confirmás no coincide con la del servidor.')
    await q.consultar('UPDATE custodios SET confirmo = true WHERE consulta_id = $1 AND numero = $2 AND sobres IS NOT NULL', [consultaId, numero])
  })
}
