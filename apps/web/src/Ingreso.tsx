import { useEffect, useState } from 'react'
import { api, ENSAYO, ErrorApi, invitacion, type EmailSimulado } from './api.ts'
import { alEnviar, Boton, Campo, Error_, Pantalla, useAccion } from './ui.tsx'

type Etapa =
  | { t: 'elegir' }
  | { t: 'entrar' }
  | { t: 'aviso' }
  | { t: 'dni' }
  | { t: 'selfie'; dni: string }
  | { t: 'cuenta'; ficha: string; nombre: string; yaTeniaCuenta: boolean }
  | { t: 'codigo'; ficha: string; email: string; simulado?: EmailSimulado | undefined; paso?: string; antes: Etapa }

const CASOS = [
  { nombre: 'Todo sale bien', fin: null },
  { nombre: 'La selfie no coincide', fin: '00' },
  { nombre: 'Documento no vigente', fin: '01' },
  { nombre: 'Persona de 15 años', fin: '02' },
] as const
const dniDePrueba = (fin: string | null) => {
  const n = crypto.getRandomValues(new Uint32Array(1))[0]!
  return `99${String(n % 10_000).padStart(4, '0')}${fin ?? String(3 + (n % 97)).padStart(2, '0')}`
}
const conPuntos = (dni: string) => dni.replace(/\B(?=(\d{3})+$)/g, '.')

/** Ingreso, validación de identidad y alta. Avisa con `listo` cuando hay sesión. */
export function Ingreso({ listo, salir }: { listo: () => Promise<void>; salir: () => void }) {
  const [e, ir] = useState<Etapa>({ t: 'elegir' })
  const [dni, setDni] = useState(() => dniDePrueba(null))
  const [caso, setCaso] = useState(0)
  const [prueba, setPrueba] = useState<{ dni: string; email: string }>()
  const { ocupado, error, ejecutar } = useAccion()
  // En el ensayo el email es inventado: hay que mostrarlo también a quien vuelve.
  useEffect(() => {
    const ficha = ENSAYO && invitacion.leer()
    if (ficha) void ejecutar(async () => setPrueba(await api.invitacion(ficha)))
  }, [])
  // Un trámite vencido no se puede seguir: se vuelve al comienzo y queda el mensaje.
  const reiniciarSiVencio = (alComienzo: Etapa) => (err: unknown): never => {
    if (err instanceof ErrorApi && err.codigo === 'tramite-vencido') ir(alComienzo)
    throw err
  }

  switch (e.t) {
    case 'elegir':
      return (
        <Pantalla titulo="¿Ya tenés cuenta?" volver={salir}>
          <Error_>{error}</Error_>
          <button type="button" className="opcion-grande" onClick={() => ejecutar(async () => {
            const ficha = invitacion.leer()
            if (ENSAYO && !ficha) throw new Error('Para participar del ensayo, abrí el enlace que te enviaron.')
            if (ficha && !prueba) setPrueba(await api.invitacion(ficha))
            ir({ t: 'aviso' })
          })}>
            <strong>Es mi primera vez</strong>
            <span>Validás tu identidad con el DNI y una selfie.</span>
          </button>
          <button type="button" className="opcion-grande" onClick={() => ir({ t: 'entrar' })}>
            <strong>Ya tengo cuenta</strong>
            <span>Entrás con tu email y contraseña.</span>
          </button>
        </Pantalla>
      )

    case 'entrar':
      return (
        <Pantalla titulo="Entrá a tu cuenta" volver={() => ir({ t: 'elegir' })}>
          <form onSubmit={alEnviar(({ email, clave }) => ejecutar(async () => {
            const r = await api.ingreso({ email: email!, clave: clave! })
            ir({ t: 'codigo', ficha: r.ficha, email: email!, simulado: r.emailSimulado, antes: { t: 'entrar' } })
          }))}>
            <Campo nombre="email" etiqueta="Email" type="email" autoComplete="username" key={prueba?.email} defaultValue={prueba?.email} />
            <Campo nombre="clave" etiqueta="Contraseña" type="password" autoComplete="current-password" />
            <Error_>{error}</Error_>
            <Boton ocupado={ocupado}>Continuar</Boton>
          </form>
          <p><button type="button" className="enlace" onClick={() => ir({ t: 'elegir' })}>
            Olvidé mi contraseña o ya no uso ese email
          </button></p>
        </Pantalla>
      )

    case 'aviso':
      return (
        <Pantalla titulo="Vamos a comprobar que sos vos" volver={() => ir({ t: 'elegir' })}>
          {ENSAYO && <p className="aviso"><strong>En este ensayo no uses tu DNI.</strong> Te damos una persona inventada. El texto que sigue es el que se vería en una consulta real.</p>}
          {!ENSAYO && <p className="aviso"><strong>Esto es una simulación: no uses tu DNI ni tu email.</strong> Los custodios también son simulados, así que quien opera la demo podría leer los votos. El texto que sigue es el que se vería en una consulta real.</p>}
          <p>Necesitás tu DNI y la cámara del celular. Así nos aseguramos de que cada persona vote una sola vez.</p>
          <h2>Qué hacemos con tus datos</h2>
          <ul>
            <li><strong>Las fotos se borran</strong> apenas termina la validación.</li>
            <li>Guardamos tu email, sexo, fecha de nacimiento, ciudad y provincia.</li>
            <li>Tu número de DNI queda protegido y no se puede leer en la base.</li>
            <li><strong>Tu voto se guarda cifrado.</strong> Quien administra las consultas no puede leerlo. Varios custodios independientes abren juntos solo los totales.</li>
            <li>Sí queda registrado que participaste. <strong>A los 30 días del cierre borramos ese registro y tu voto cifrado.</strong> Si falta abrir algún resultado, el voto se borra después.</li>
          </ul>
          <Boton onClick={() => ir({ t: 'dni' })}>Aceptar y continuar</Boton>
        </Pantalla>
      )

    case 'dni':
      return (
        <Pantalla titulo="Escaneá tu DNI" paso="Paso 1 de 4" volver={() => ir({ t: 'aviso' })}>
          <p>{ENSAYO ? 'En el ensayo no se usa la cámara. Este es el DNI de la persona inventada que te tocó.' : 'En esta simulación no se usa la cámara. Te damos el DNI de una persona inventada.'}</p>
          <div className="dni">
            <span className="dni-titulo">Documento de prueba, sin validez</span>
            <span className="dni-foto" aria-hidden="true" />
            <span className="dni-numero">{conPuntos(prueba?.dni ?? dni)}</span>
          </div>
          {!ENSAYO && <div className="campo">
            <label htmlFor="caso">Qué querés probar</label>
            <select id="caso" value={caso} onChange={(ev) => {
              const i = Number(ev.target.value)
              setCaso(i)
              setDni(dniDePrueba(CASOS[i]!.fin))
            }}>
              {CASOS.map((c, i) => <option key={c.nombre} value={i}>{c.nombre}</option>)}
            </select>
          </div>}
          <Boton onClick={() => ir({ t: 'selfie', dni })}>Usar este DNI</Boton>
          {!ENSAYO && <p><button type="button" className="enlace" onClick={() => setDni(dniDePrueba(CASOS[caso]!.fin))}>Darme otra persona</button></p>}
        </Pantalla>
      )

    case 'selfie':
      return (
        <Pantalla titulo="Ahora, una selfie" paso="Paso 2 de 4" volver={() => ir({ t: 'dni' })}>
          <p>Mirá de frente y con buena luz. La comparamos con la foto de tu documento.</p>
          <div className={ocupado ? 'ovalo activo' : 'ovalo'} aria-hidden="true" />
          <Error_>{error}</Error_>
          <Boton ocupado={ocupado} espera="Comparando…" onClick={() => ejecutar(async () => {
            const r = await api.verificar(ENSAYO ? { invitacion: invitacion.leer() ?? '' } : { dni: e.dni })
            ir({ t: 'cuenta', ...r })
          })}>Simular selfie</Boton>
        </Pantalla>
      )

    case 'cuenta':
      return (
        <Pantalla titulo={ENSAYO ? `Listo. En el ensayo sos ${e.nombre.split(' ')[0]}` : `Listo, ${e.nombre.split(' ')[0]}. Sos vos`} paso="Paso 3 de 4">
          <p>{e.yaTeniaCuenta
            ? 'Ya tenías una cuenta. Elegí con qué email y contraseña querés entrar desde ahora.'
            : ENSAYO ? 'Elegí una contraseña para volver a entrar. No uses una que tengas en otro lado.' : 'Elegí un email y una contraseña para volver a entrar sin repetir la validación.'}</p>
          <form onSubmit={alEnviar(({ email, clave }) => ejecutar(async () => {
            const r = await api.cuenta({ ficha: e.ficha, email: email!, clave: clave! }).catch(reiniciarSiVencio({ t: 'elegir' }))
            ir({ t: 'codigo', ficha: e.ficha, email: email!, simulado: r.emailSimulado, paso: 'Paso 4 de 4', antes: e })
          }))}>
            <Campo nombre="email" etiqueta="Email" type="email" autoComplete="username" {...(prueba ? { defaultValue: prueba.email, readOnly: true, ayuda: 'Es de prueba y no se puede cambiar.' } : { ayuda: 'En la simulación podés inventarlo. No se envía nada.' })} />
            <Campo nombre="clave" etiqueta="Contraseña" type="password" autoComplete="new-password" minLength={10} maxLength={128}
              ayuda="Al menos 10 caracteres. Una frase corta funciona bien." />
            <Error_>{error}</Error_>
            <Boton ocupado={ocupado}>Continuar</Boton>
          </form>
        </Pantalla>
      )

    case 'codigo':
      return (
        <Pantalla titulo="Escribí el código" {...(e.paso && { paso: e.paso })} volver={() => ir(e.antes)}>
          <p>Lo enviamos a <strong className="cortar">{e.email}</strong>.</p>
          {e.simulado && (
            <aside className="email">
              <p>Email simulado para {e.simulado.para}</p>
              <p>Tu código es <strong>{e.simulado.codigo}</strong></p>
            </aside>
          )}
          <form onSubmit={alEnviar(({ codigo }) => ejecutar(async () => {
            await api.codigo({ ficha: e.ficha, codigo: codigo! }).catch((err) => {
              if (err instanceof ErrorApi && err.codigo === 'email-en-uso') ir(e.antes)
              return reiniciarSiVencio({ t: 'elegir' })(err)
            })
            await listo()
          }))}>
            <Campo nombre="codigo" etiqueta="Código de 6 números" inputMode="numeric" autoComplete="one-time-code"
              pattern="[0-9]{6}" maxLength={6} title="Son 6 números" className="codigo" />
            <Error_>{error}</Error_>
            <Boton ocupado={ocupado}>Entrar</Boton>
          </form>
        </Pantalla>
      )
  }
}
