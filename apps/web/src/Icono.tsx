const TRAZOS = {
  atras: 'm15 5-7 7 7 7',
  bien: 'm5 12.5 4.5 4.5L19 7.5',
  candado: 'M7 11V8a5 5 0 0 1 10 0v3M5.5 11h13v9h-13zM12 14.5v2',
  custodios: 'M9 11a3.5 3.5 0 1 0 0-7 3.5 3.5 0 0 0 0 7ZM2.5 20a6.5 6.5 0 0 1 13 0M16 4.5a3.5 3.5 0 0 1 0 6.5M18 14.5a6.5 6.5 0 0 1 3.5 5.5',
  comprobante: 'M6 3h12v18l-3-2-3 2-3-2-3 2zM9 8.5h6M9 12.5h6',
  edificio: 'M4 20h16M6 20V9l6-5 6 5v11M10 20v-5h4v5',
  persona: 'M12 11.5a4 4 0 1 0 0-8 4 4 0 0 0 0 8ZM4.5 20.5a7.5 7.5 0 0 1 15 0',
  reloj: 'M12 21a9 9 0 1 0 0-18 9 9 0 0 0 0 18ZM12 7v5l3.5 2',
  barras: 'M5 20v-7M12 20V4M19 20v-11',
} as const

/** Siempre acompaña a un texto, por eso se oculta a los lectores de pantalla. */
export const Icono = ({ de }: { de: keyof typeof TRAZOS }) => (
  <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.75" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    <path d={TRAZOS[de]} />
  </svg>
)

export const Marca = ({ children = 'AppVotar' }: { children?: string }) => (
  <span className="marca">
    <svg viewBox="0 0 32 32" aria-hidden="true">
      <defs><linearGradient id="marca" x2="0" y2="1"><stop stopColor="#74acdf" /><stop offset="1" stopColor="#0b62b0" /></linearGradient></defs>
      <rect width="32" height="32" rx="9" fill="url(#marca)" />
      <path d="m8.5 17 5 5 10-11" fill="none" stroke="#fff" strokeWidth="3.25" strokeLinecap="round" strokeLinejoin="round" />
      <circle cx="23.5" cy="23.5" r="2.25" fill="#f6b40e" />
    </svg>
    {children}
  </span>
)
