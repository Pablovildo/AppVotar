import { useEffect, useState } from 'react'
import { fecha, paraQuien, usoDeDatos } from '../textos.ts'
import { alEnviar, Boton, Campo, Error_, Pantalla, useAccion } from '../ui.tsx'
import { admin, type Detalle as Datos, type Invitacion } from './api.ts'
import { FASES } from './fases.ts'

export function Detalle({ id, volver, editar }: { id: string; volver: () => void; editar: (d: Datos) => void }) {
  const [d, setD] = useState<Datos>()
  const [invitaciones, setInvitaciones] = useState<Invitacion[]>()
  /** Acción que espera una segunda confirmación. */
  const [confirmar, setConfirmar] = useState<'claves' | 'publicar' | 'borrador' | 'borrar' | 'cancelar'>()
  const { ocupado, error, ejecutar } = useAccion()
  const cargar = async () => setD(await admin.consulta(id))
  useEffect(() => void ejecutar(cargar), [id])
  const hacer = (f: () => Promise<unknown>) => ejecutar(async () => {
    try {
      await f()
      setConfirmar(undefined)
    } finally {
      await cargar()
    }
  })
  if (!d) return <Pantalla titulo="Consulta" volver={volver}><Error_>{error}</Error_>{!error && <p>Cargando…</p>}</Pantalla>

  const c = d.config
  const pedir = (que: NonNullable<typeof confirmar>, texto: string) =>
    <button type="button" className="secundario" onClick={() => setConfirmar(que)}>{texto}</button>
  const pregunta = (texto: string, boton: string, f: () => Promise<unknown>, despues: () => unknown = () => {}) => (
    <div className="aviso" role="group" aria-label="Confirmación">
      <p>{texto}</p>
      <Boton ocupado={ocupado} onClick={() => hacer(f).then(despues)}>{boton}</Boton>
      <p><button type="button" className="enlace" onClick={() => setConfirmar(undefined)}>No, volver</button></p>
    </div>
  )
  const listos = d.custodios.length > 0 && d.custodios.every((x) => x.confirmo)

  return (
    <Pantalla titulo={c.titulo} volver={volver}>
      <p><span className={`etiqueta ${d.fase}`}>{FASES[d.fase]}</span></p>
      <Error_>{error}</Error_>

      {d.estado === 'borrador' && <section>
        {!confirmar && <>
          <p>Revisá todo. Al invitar a los custodios, la consulta queda fija.</p>
          <div className="botones">
            {pedir('claves', 'Invitar a los custodios')}
            <button type="button" className="secundario" onClick={() => editar(d)}>Editar</button>
            {pedir('borrar', 'Borrar')}
          </div>
        </>}
        {confirmar === 'claves' && pregunta('Vas a recibir un enlace para cada custodio. Se muestran una sola vez.', 'Crear los enlaces',
          async () => setInvitaciones(await admin.claves(id)))}
        {confirmar === 'borrar' && pregunta('El borrador se borra y no se puede recuperar.', 'Borrar el borrador', async () => {
          await admin.borrar(id)
          volver()
        })}
      </section>}

      {d.estado === 'claves' && <section>
        {invitaciones && <>
          <h2>Enlaces para los custodios</h2>
          <p className="aviso">Copialos ahora: no se vuelven a mostrar. Mandale a cada custodio solo el suyo, por un canal privado.</p>
          <ul className="enlaces">{invitaciones.map((i) => <li key={i.numero}><strong>{i.nombre}</strong><Enlace valor={i.enlace} de={i.nombre} /></li>)}</ul>
        </>}
        <h2>Claves de los custodios</h2>
        <ul className="custodios">
          {d.custodios.map((x) => <li key={x.numero}><span>{x.nombre}</span><span className="ayuda">{x.confirmo ? 'Listo' : x.comparo ? 'Comparó el código' : x.clave ? 'Generó su clave' : 'Falta empezar'}</span></li>)}
        </ul>
        {!confirmar && <div className="botones">
          {listos ? pedir('publicar', 'Publicar') : <button type="button" className="secundario" aria-disabled={ocupado} onClick={() => ejecutar(cargar)}>Actualizar</button>}
          {pedir('borrador', 'Volver a borrador')}
        </div>}
        {confirmar === 'publicar' && pregunta(`Después de publicar no se puede modificar nada, solo cancelar. Abre: ${fecha(c.abre)}. Cierra: ${fecha(c.cierra)}.`, 'Publicar la consulta', () => admin.publicar(id))}
        {confirmar === 'borrador' && pregunta('Se anulan los enlaces y las claves. Los custodios van a tener que empezar de nuevo.', 'Volver a borrador', async () => {
          await admin.borrador(id)
          setInvitaciones(undefined)
        })}
      </section>}

      {d.estado === 'publicada' && <section>
        {!confirmar && <><p>Ya es pública. Se abre y se cierra sola en las fechas indicadas.</p>{pedir('cancelar', 'Cancelar la consulta')}</>}
        {confirmar === 'cancelar' && <form className="aviso" onSubmit={alEnviar(({ motivo }) => void hacer(() => admin.cancelar(id, motivo!)))}>
          <p>No se aceptan más votos ni se abren más totales. No se puede deshacer.</p>
          <Campo nombre="motivo" etiqueta="Motivo (es público)" maxLength={500} />
          <Boton ocupado={ocupado}>Cancelar definitivamente</Boton>
          <p><button type="button" className="enlace" onClick={() => setConfirmar(undefined)}>No, volver</button></p>
        </form>}
      </section>}
      {d.motivo && <p>Motivo: {d.motivo}</p>}

      <h2>Datos</h2>
      <p>{c.descripcion}</p>
      <p>Organiza: {c.organizador}</p>
      <ol>{c.preguntas.map((p) => <li key={p.id}><strong>{p.texto}</strong><br />{p.opciones.join(' · ')}</li>)}</ol>
      <p>{c.ordenAleatorio ? 'Opciones en orden al azar.' : 'Opciones en orden fijo.'}</p>
      <p>Abre: {fecha(c.abre)}<br />Cierra: {fecha(c.cierra)}</p>
      <p>{paraQuien(c.requisitos)}</p>
      <p>Bloques de {c.tamanioBloque} votos. Custodios: {c.nombresCustodios.join(', ')}. Hacen falta {c.umbral} para abrir y {c.avales} firmas antes.</p>
      <p>{usoDeDatos(c.desagregacion) || 'Sin tablas por grupo.'}</p>
      {d.huella && <p className="ayuda cortar">Huella: {d.huella}</p>}
    </Pantalla>
  )
}

export function Enlace({ valor, de }: { valor: string; de: string }) {
  const [aviso, setAviso] = useState('')
  return (
    <div className="fila">
      <input readOnly value={valor} aria-label={`Enlace para ${de}`} onFocus={(e) => e.target.select()} />
      <button type="button" className="secundario chico" aria-label={`Copiar el enlace para ${de}`}
        onClick={() => navigator.clipboard.writeText(valor).then(() => setAviso('Copiado'), () => setAviso('Copialo a mano'))}>Copiar</button>
      <span role="status">{aviso}</span>
    </div>
  )
}
