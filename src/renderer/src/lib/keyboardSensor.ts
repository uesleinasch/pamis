import { KeyboardSensor, type KeyboardSensorProps } from '@dnd-kit/core'

type SensorInternals = {
  listeners: { add: (name: string, handler: (event: Event) => void) => void }
  handleKeyDown: (event: Event) => void
}

// O KeyboardSensor só passa a ouvir o teclado num setTimeout, e o Chromium atende tecla antes de
// timer: a seta logo depois de pegar o card ia para o navegador, que rolava o quadro 40 px.
// shortcut: usa campos privados do KeyboardSensor (@dnd-kit/core 6.3); conferir ao subir a versão.
export class ImmediateKeyboardSensor extends KeyboardSensor {
  constructor(props: KeyboardSensorProps) {
    super(props)
    const sensor = this as unknown as SensorInternals
    sensor.listeners.add('keydown', (event) => {
      if (event === props.event) return
      event.stopImmediatePropagation()
      sensor.handleKeyDown(event)
    })
  }
}
