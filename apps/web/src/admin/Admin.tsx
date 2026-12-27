import { Marca } from '../Icono.tsx'
import { useEffect, useState } from 'react'
import { ErrorApi } from '../api.ts'
import { fecha } from '../textos.ts'
import { alEnviar, Boton, Campo, Error_, Pantalla, Simulacion, useAccion } from '../ui.tsx'
import { admin, type Detalle as Datos, type Entrada, type Fase } from './api.ts'
import { Detalle, Enlace } from './Detalle.tsx'
import { FASES } from './fases.ts'
import { Formulario } from './Formulario.tsx'

type Vista = { t: 'lista' } | { t: 'nueva' } | { t: 'editar'; d: Datos } | { t: 'detalle'; id: string } | { t: 'auditoria' }

export default function Admin(p: { alta?: string | undefined }) {
  const [usada, setUsada] = useState<string>()
  const alta = p.alta === usada ? undefined : p.alta
  const [nombre, setNombre] = useState<string | null>()
  const [vista, setVista] = useState<Vista>({ t: 'lista' })
  const { ocupado, error, ejecutar } = useAccion()
  useEffect(() => void ejecutar(async () => setNombre(p.alta ? null : (await admin.sesion()).nombre)), [p.alta])
  const lista = () => setVista({ t: 'lista' })
  const salir = () => ejecutar(async () => {
    await admin.salir()
    setNombre(null)
    lista()
  })

  const contenido = () => {
    if (nombre === undefined) return <Pantalla titulo="Administración"><Error_>{error}</Error_>{!error && <p>Cargando…</p>}</Pantalla>
    if (nombre === null) return (
      <Pantalla titulo={alta ? 'Creá tu acceso de administrador' : 'Administración'}>
        {alta
          ? <form onSubmit={alEnviar(({ nombre }) => void ejecutar(async () => {
              setNombre((await admin.alta(alta, nombre!)).nombre)
              setUsada(alta)
            }))}>
              <p>Tu dispositivo va a crear una passkey: entrás con tu huella, rostro o PIN, sin contraseña. No funciona en páginas falsas.</p>
              <Campo nombre="nombre" etiqueta="Tu nombre" ayuda="Aparece en el registro de acciones." maxLength={80} autoComplete="name" />
              <Error_>{error}</Error_>
              <Boton ocupado={ocupado}>Crear passkey</Boton>
            </form>
          : <>
              <p>Entrá con la passkey de este dispositivo.</p>
              <Error_>{error}</Error_>
              <Boton ocupado={ocupado} onClick={() => ejecutar(async () => setNombre((await admin.ingreso()).nombre))}>Ingresar con passkey</Boton>
              <p className="ayuda">¿Primera vez? Necesitás un enlace de alta.</p>
            </>}
        <p><a className="enlace" href="#">Ir a las consultas</a></p>
      </Pantalla>
    )
    switch (vista.t) {
      case 'lista': return <Lista ir={setVista} sinSesion={() => setNombre(null)} />
      case 'nueva': return <Formulario volver={lista} listo={(id) => setVista({ t: 'detalle', id })} />
      case 'editar': return <Formulario detalle={vista.d} volver={() => setVista({ t: 'detalle', id: vista.d.id })} listo={(id) => setVista({ t: 'detalle', id })} />
      case 'detalle': return <Detalle id={vista.id} volver={lista} editar={(d) => setVista({ t: 'editar', d })} />
      case 'auditoria': return <Auditoria volver={lista} />
    }
  }
  return (
    <>
      <Simulacion />
      <header>
        <Marca>Administración</Marca>
        {nombre && <button type="button" onClick={salir}>Salir</button>}
      </header>
      {contenido()}
    </>
  )
}

function Lista({ ir, sinSesion }: { ir: (v: Vista) => void; sinSesion: () => void }) {
  const [consultas, setConsultas] = useState<{ id: string; titulo: string; fase: Fase }[]>()
  const [enlace, setEnlace] = useState('')
  const { ocupado, error, ejecutar } = useAccion()
  const conSesion = (f: () => Promise<void>) => ejecutar(() => f().catch((e) => {
    if (e instanceof ErrorApi && e.codigo === 'sin-sesion') return sinSesion()
    throw e
  }))
  useEffect(() => void conSesion(async () => setConsultas(await admin.consultas())), [])
  return (
    <Pantalla titulo="Consultas">
      <Error_>{error}</Error_>
      <Boton onClick={() => ir({ t: 'nueva' })}>Nueva consulta</Boton>
      {!consultas && !error && <p>Cargando…</p>}
      <ul className="custodios">
        {consultas?.map((c) => (
          <li key={c.id}>
            <button type="button" className="enlace" onClick={() => ir({ t: 'detalle', id: c.id })}>{c.titulo}</button>
            <span className={`etiqueta ${c.fase}`}>{FASES[c.fase]}</span>
          </li>
        ))}
      </ul>
      <h2>Equipo</h2>
      {enlace
        ? <><p className="aviso">Sirve una sola vez y vence en 24 horas. Quien lo abra va a ser administrador.</p><Enlace valor={enlace} de="el nuevo administrador" /></>
        : <button type="button" className="secundario" aria-disabled={ocupado} onClick={() => conSesion(async () => setEnlace((await admin.invitar()).enlace))}>Invitar a otro administrador</button>}
      <p><button type="button" className="enlace" onClick={() => ir({ t: 'auditoria' })}>Ver el registro de acciones</button></p>
      <p><a className="enlace" href="#">Ir a la página pública</a></p>
    </Pantalla>
  )
}

function Auditoria({ volver }: { volver: () => void }) {
  const [r, setR] = useState<{ integra: boolean; entradas: Entrada[] }>()
  const { error, ejecutar } = useAccion()
  useEffect(() => void ejecutar(async () => setR(await admin.auditoria())), [])
  return (
    <Pantalla titulo="Registro de acciones" volver={volver}>
      <Error_>{error}</Error_>
      {r && <>
        {r.integra
          ? <p className="bien">El registro es coherente: no hay acciones cambiadas ni faltantes en el medio.</p>
          : <p className="error">El registro fue alterado. No confíes en las consultas hasta investigar.</p>}
        {r.entradas[0] && <p className="ayuda cortar">Guardá esta huella fuera del sistema. Sin ella no se puede saber si borraron las últimas acciones o rehicieron todo: {r.entradas[0].huella}</p>}
        <ol className="registro" reversed>
          {r.entradas.map((e) => <li key={e.n} value={e.n}><strong>{e.accion}</strong><br />{e.quien}, {fecha(e.momento)}{e.detalle && <span className="ayuda cortar">{e.detalle}</span>}</li>)}
        </ol>
      </>}
    </Pantalla>
  )
}
