import { useState } from 'react'
import { App, AutoComplete } from 'antd'
import { KNOWN_MODELS, MODEL_VERSION_ERROR, exactModelId, modelLabel } from '@shared/workMode'
import { lacksVersion } from './modelHint'

const MODEL_OPTIONS = KNOWN_MODELS.map((id) => ({ value: modelLabel(id) }))

export function ModelField({
  id,
  value,
  onCommit,
  placeholder = 'Padrão',
  disabled = false,
  width = '100%',
  label = 'Modelo e versão'
}: {
  id?: string
  value: string | null
  onCommit: (id: string | null) => void
  placeholder?: string
  disabled?: boolean
  width?: number | string
  label?: string
}): React.JSX.Element {
  const { message } = App.useApp()
  const shown = value ? modelLabel(value) : ''
  const [draft, setDraft] = useState<string | null>(null)
  const commit = (raw: string | null = ''): void => {
    setDraft(null)
    const text = raw?.trim()
    if (text === undefined || text === shown) return
    const model = text ? exactModelId(text) : null
    if (text && !model) {
      message.error(MODEL_VERSION_ERROR)
      return
    }
    onCommit(model)
  }
  return (
    <AutoComplete
      id={id}
      value={draft ?? shown}
      options={MODEL_OPTIONS}
      placeholder={placeholder}
      disabled={disabled}
      allowClear
      status={!disabled && lacksVersion(value) ? 'warning' : undefined}
      aria-label={id ? undefined : label}
      style={{ width }}
      onChange={(next?: string) => setDraft(next ?? '')}
      onSelect={commit}
      // O antd chama onChange depois de onClear, no mesmo clique: gravar antes deixaria o rascunho vazio.
      onClear={() => queueMicrotask(() => commit(''))}
      onBlur={() => commit(draft)}
    />
  )
}
