import { useEffect, useRef } from 'react'
import { Button, Flex, Typography, theme } from 'antd'
import { CopyPlus, FolderX, Globe, Replace } from 'lucide-react'
import type { MemoryFactView, MemoryKind, SimilarFact } from '@shared/memory'
import type { Project } from '@shared/types'
import { chipStyle } from '@renderer/components/chips/chipStyle'
import { ProjectLabel } from '@renderer/components/tasks/ProjectLabel'
import { STATUS_COLORS } from '@renderer/theme/semantic'
import { useThemeSettings } from '@renderer/theme/themeSettings'
import { ICON, KIND_META, MARK_META } from './memoryMeta'
import { isDoubtful, isUnproven } from './memoryView'

export function MemoryKindLabel({ kind }: { kind: MemoryKind }): React.JSX.Element {
  const { label, icon: Icon } = KIND_META[kind]
  return (
    <span className="ct-mem-type">
      <Icon {...ICON} />
      {label}
    </span>
  )
}

interface MemoryProjectProps {
  projectId: number | null
  orphan?: boolean
  projects: Map<number, Project>
}

export function MemoryProject({
  projectId,
  orphan = false,
  projects
}: MemoryProjectProps): React.JSX.Element {
  if (projectId !== null) {
    const project = projects.get(projectId)
    const name = project?.name ?? `Projeto #${projectId}`
    return (
      <span title={name} style={{ minWidth: 0, maxWidth: '100%' }}>
        <ProjectLabel name={name} color={project?.color} />
      </span>
    )
  }
  const Icon = orphan ? FolderX : Globe
  return (
    <span className="ct-mem-all">
      <Icon {...ICON} />
      {orphan ? 'Projeto apagado' : 'Todos os projetos'}
    </span>
  )
}

export function MemoryScope({
  folder,
  stacked = false,
  ...project
}: MemoryProjectProps & { folder: string; stacked?: boolean }): React.JSX.Element {
  return (
    <span className={stacked ? 'ct-mem-scope stacked' : 'ct-mem-scope'}>
      <MemoryProject {...project} />
      {folder && (
        <span className="ct-ellipsis ct-wf-mono ct-mem-path" title={folder}>
          {folder}/
        </span>
      )}
    </span>
  )
}

export function MemoryUse({ fact }: { fact: MemoryFactView }): React.JSX.Element {
  const { delivered, ratings } = fact
  if (!delivered)
    return (
      <Typography.Text type="secondary" className="ct-mem-use">
        Nunca entregue
      </Typography.Text>
    )
  return (
    <span className="ct-mem-use">
      <span>
        <b className="ct-wf-mono">{delivered}</b> {delivered === 1 ? 'entrega' : 'entregas'}
      </span>
      <Typography.Text type="secondary">
        {ratings.util ? (
          <>
            útil em <span className="ct-wf-mono">{ratings.util}</span>
          </>
        ) : (
          'nenhuma útil'
        )}
      </Typography.Text>
    </span>
  )
}

export function MemoryMarks({ fact }: { fact: MemoryFactView }): React.JSX.Element {
  const { token } = theme.useToken()
  const { mode } = useThemeSettings()
  const marks = [
    ...(isDoubtful(fact) ? [MARK_META.conferir] : []),
    ...(isUnproven(fact) ? [MARK_META.semprova] : [])
  ]
  return (
    <>
      {marks.map(({ label, icon: Icon, colors }) => {
        const { fg, bg } = STATUS_COLORS[colors][mode]
        return (
          <span key={label} style={chipStyle(fg, bg, 'transparent', token.borderRadiusSM)}>
            <Icon size={13} strokeWidth={2} aria-hidden />
            {label}
          </span>
        )
      })}
    </>
  )
}

export function MemorySimilar({
  fact,
  busy,
  takeFocus = false,
  onReplace,
  onKeep,
  children
}: {
  fact: SimilarFact
  busy: boolean
  takeFocus?: boolean
  onReplace: () => void
  onKeep: () => void
  children: React.ReactNode
}): React.JSX.Element {
  const box = useRef<HTMLDivElement>(null)
  useEffect(() => {
    if (takeFocus) box.current?.focus()
  }, [takeFocus])
  return (
    <div ref={box} tabIndex={-1} className="ct-mem-similar" role="group" aria-label="Fato parecido">
      <Typography.Text strong style={{ fontSize: 13 }}>
        Já existe um fato parecido
      </Typography.Text>
      <Typography.Text type="secondary" style={{ overflowWrap: 'anywhere' }}>
        {fact.text}
      </Typography.Text>
      {fact.scope === 'todos' && (
        <Typography.Text style={{ fontSize: 13 }}>Vale para todos os projetos</Typography.Text>
      )}
      <Flex gap={8} wrap>
        <Button
          size="small"
          type="primary"
          icon={<Replace {...ICON} />}
          disabled={busy}
          onClick={onReplace}
        >
          Trocar o antigo
        </Button>
        <Button size="small" icon={<CopyPlus {...ICON} />} disabled={busy} onClick={onKeep}>
          Guardar os dois
        </Button>
        {children}
      </Flex>
    </div>
  )
}
