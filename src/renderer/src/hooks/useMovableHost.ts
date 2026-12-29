import { useState } from 'react'

/** Elemento para um portal que troca de lugar na tela (`MovableSlot`) sem remontar o conteúdo. */
export function useMovableHost(): HTMLElement {
  const [host] = useState(() => {
    const element = document.createElement('div')
    element.style.display = 'contents'
    return element
  })
  return host
}
