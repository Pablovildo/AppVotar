import { createServer, type Socket } from 'node:net'
import { expect, it, vi } from 'vitest'
import { abrirBd } from '../src/bd.ts'

it('un corte de la base no termina el proceso', async () => {
  const errores = vi.spyOn(console, 'error').mockImplementation(() => {})
  const mensaje = (tipo: string, cuerpo: Buffer) => {
    const largo = Buffer.alloc(4)
    largo.writeInt32BE(cuerpo.length + 4)
    return Buffer.concat([Buffer.from(tipo), largo, cuerpo])
  }
  const listo = mensaje('Z', Buffer.from('I'))
  let conexion: Socket | undefined
  // Lo mínimo del protocolo de PostgreSQL para aceptar la conexión y una consulta vacía.
  const falso = createServer((s) => {
    conexion = s
    let entro = false
    s.on('data', () => {
      s.write(entro ? Buffer.concat([mensaje('C', Buffer.from('SELECT 0\0')), listo]) : Buffer.concat([mensaje('R', Buffer.alloc(4)), listo]))
      entro = true
    })
    s.on('error', () => {})
  })
  await new Promise<void>((r) => falso.listen(0, '127.0.0.1', r))
  const bd = await abrirBd(`postgres://x:x@127.0.0.1:${(falso.address() as { port: number }).port}/x`)
  await bd.ejecutar('SELECT')
  conexion!.destroy()
  await vi.waitFor(() => expect(errores).toHaveBeenCalledWith('Se cortó una conexión con la base', expect.anything()))
  await bd.cerrar()
  falso.close()
  errores.mockRestore()
})
