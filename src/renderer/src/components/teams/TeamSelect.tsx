import { Select } from 'antd'
import { useTeams } from '@renderer/hooks/useTeams'
import { TeamLabel } from './TeamLabel'

const GLOBAL = 0

export function TeamSelect({
  value,
  disabled,
  onChange
}: {
  value: number | null
  disabled?: boolean
  onChange: (teamId: number | null) => void
}): React.JSX.Element {
  const teams = useTeams(true) ?? []
  return (
    <Select<number>
      value={value ?? GLOBAL}
      disabled={disabled}
      aria-label="Time"
      onChange={(v) => onChange(v === GLOBAL ? null : v)}
      style={{ width: '100%' }}
      options={[
        { value: GLOBAL, label: <TeamLabel team={null} /> },
        ...teams.map((t) => ({ value: t.id, label: <TeamLabel team={t} /> }))
      ]}
    />
  )
}
