import { useEffect, useId, useState } from 'react'
import { App, Form, Input, Modal } from 'antd'
import type { Team } from '@shared/types'
import { errorMessage } from '@renderer/components/settings/settingsStatus'
import { ColorSwatches } from '@renderer/components/color/ColorSwatches'
import { DEFAULT_TEAM_COLOR } from './teamMeta'

export function NewTeamModal({
  open,
  onCancel,
  onCreated
}: {
  open: boolean
  onCancel: () => void
  onCreated: (team: Team) => void
}): React.JSX.Element {
  const { message } = App.useApp()
  const nameId = useId()
  const [name, setName] = useState('')
  const [color, setColor] = useState(DEFAULT_TEAM_COLOR)
  const [saving, setSaving] = useState(false)

  useEffect(() => {
    if (!open) return
    setName('')
    setColor(DEFAULT_TEAM_COLOR)
  }, [open])

  async function submit(): Promise<void> {
    const trimmed = name.trim()
    if (!trimmed || saving) return
    setSaving(true)
    try {
      const team = await window.api.createTeam({ name: trimmed, color })
      message.success(`Time criado: ${team.name}. Monte o organograma.`)
      onCreated(team)
    } catch (error) {
      message.error(`Não consegui criar o time: ${errorMessage(error)}`)
    } finally {
      setSaving(false)
    }
  }

  return (
    <Modal
      open={open}
      title="Novo time"
      okText="Salvar"
      cancelText="Cancelar"
      width={420}
      onCancel={onCancel}
      onOk={() => void submit()}
      okButtonProps={{ disabled: !name.trim(), loading: saving }}
      destroyOnHidden
    >
      <Form layout="vertical" requiredMark={false} component="div">
        <Form.Item label="Nome" htmlFor={nameId} required>
          <Input
            id={nameId}
            autoFocus
            value={name}
            maxLength={200}
            placeholder="Ex.: Squad do app"
            onChange={(e) => setName(e.target.value)}
            onPressEnter={() => void submit()}
          />
        </Form.Item>
        <Form.Item label="Cor" style={{ marginBottom: 0 }}>
          <ColorSwatches value={color} onChange={setColor} />
        </Form.Item>
      </Form>
    </Modal>
  )
}
