import { ENSAYO } from './api.ts'
import { Marca } from './Icono.tsx'
import { Pantalla, Simulacion } from './ui.tsx'

/** A donde llega el enlace de un custodio. La clave no se genera acá: la página la sirve quien no debe tenerla. */
export function Custodio({ enlace }: { enlace: string }) {
  return (
    <>
      <Simulacion />
      <header><Marca /></header>
      <Pantalla titulo="Te invitaron a ser custodio">
        <p>Vas a guardar una parte de la clave que abre los resultados. Por sí sola no sirve: hace falta juntarla con las de otros custodios.</p>
        <p>La clave se genera con un programa en tu computadora, no en esta página. Así nadie más la ve, tampoco quien administra AppVotar.</p>
        <p>{ENSAYO ? <>Seguí la guía que te enviaron. En la carpeta donde guardaste <code>custodio.mjs</code>, ejecutá:</> : 'En la carpeta de AppVotar, ejecutá:'}</p>
        <pre className="comando">{`${ENSAYO ? 'node custodio.mjs' : 'npm run custodio --'} "${enlace}" mi-clave.json`}</pre>
        <p className="aviso">No compartas este enlace. Quien lo use primero ocupa tu lugar.</p>
      </Pantalla>
    </>
  )
}
