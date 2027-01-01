import { Alert, Button, Flex, Typography, theme } from 'antd'
import {
  ChartNetwork,
  CircleDashed,
  File,
  FileCheck,
  FileClock,
  FileX,
  Fingerprint,
  History,
  MapPin,
  Pencil,
  Pin,
  PinOff,
  Send,
  Trash2,
  type LucideIcon
} from 'lucide-react'
import { useNavigate } from 'react-router-dom'
import type { MemoryFactView, MemoryFileState } from '@shared/memory'
import type { Project } from '@shared/types'
import { Field, Section } from '@renderer/components/shell/SectionHeader'
import { formatArchivedDate } from '@renderer/components/tasks/archiveView'
import { useParentTask } from '@renderer/hooks/useParentTask'
import { ICON, SOURCE_META } from './memoryMeta'
import { MemoryKindLabel, MemoryMarks, MemoryProject, MemoryUse } from './MemoryParts'
import { MemoryTaskLink } from './MemoryTaskLink'
import {
  isChanged,
  isDoubtful,
  isMissingFile,
  isOrphan,
  isUnproven,
  needsCheck
} from './memoryView'

const FILE_META: Record<MemoryFileState, { icon: LucideIcon; label: string | null }> = {
  igual: { icon: FileCheck, label: 'igual' },
  mudou: { icon: FileClock, label: 'mudou' },
  sumiu: { icon: FileX, label: 'não existe mais' },
  existe: { icon: File, label: null },
  desconhecido: { icon: File, label: null }
}

interface MemoryDetailProps {
  fact: MemoryFactView
  projects: Map<number, Project>
  busy: boolean
  onEdit: () => void
  onPin: () => void
  onDelete: () => void
  onKeep: () => void
  onConfirm: () => void
}

export function MemoryDetail({
  fact,
  projects,
  busy,
  onEdit,
  onPin,
  onDelete,
  onKeep,
  onConfirm
}: MemoryDetailProps): React.JSX.Element {
  const { token } = theme.useToken()
  const navigate = useNavigate()
  const task = useParentTask(fact.task_id)
  const doubtful = isDoubtful(fact)
  const { icon: SourceIcon, label: sourceLabel } = SOURCE_META[fact.source]
  const PinIcon = fact.pinned ? PinOff : Pin

  return (
    <Flex vertical gap={18} style={{ minWidth: 0 }}>
      <Flex vertical gap={10} style={{ minWidth: 0 }}>
        <Flex gap={8} wrap align="center">
          <MemoryKindLabel kind={fact.kind} />
          <MemoryMarks fact={fact} />
        </Flex>
        <div
          role="heading"
          aria-level={2}
          style={{ fontSize: 16, fontWeight: 500, lineHeight: 1.45, overflowWrap: 'anywhere' }}
        >
          {fact.text}
        </div>
        {fact.words.length > 0 && (
          <Typography.Text type="secondary" style={{ fontSize: 13, overflowWrap: 'anywhere' }}>
            Também chamado de: {fact.words.join(', ')}
          </Typography.Text>
        )}
      </Flex>
      {doubtful && (
        <Alert
          type="warning"
          showIcon
          icon={<FileClock size={16} strokeWidth={1.75} aria-hidden />}
          title="Este fato ainda vale?"
          description={
            isMissingFile(fact)
              ? 'Um arquivo citado não existe mais.'
              : isChanged(fact)
                ? 'Um arquivo citado mudou depois que o fato foi gravado.'
                : 'Nenhum agente achou este fato útil nos últimos 90 dias.'
          }
          action={
            <Flex vertical gap={6}>
              <Button size="small" type="primary" disabled={busy} onClick={onKeep}>
                Ainda vale
              </Button>
              <Button size="small" disabled={busy} onClick={onEdit}>
                Corrigir
              </Button>
            </Flex>
          }
        />
      )}
      {isUnproven(fact) && !doubtful && (
        <Alert
          type="info"
          showIcon
          icon={<CircleDashed size={16} strokeWidth={1.75} aria-hidden />}
          title="O agente gravou sem prova"
          description="Só chega a outros agentes quando eles procuram por ele."
          action={
            <Button size="small" disabled={busy} onClick={onConfirm}>
              Confirmar
            </Button>
          }
        />
      )}
      <Section icon={MapPin} title="Onde vale">
        <Field label="Projeto">
          <MemoryProject projectId={fact.project_id} orphan={isOrphan(fact)} projects={projects} />
        </Field>
        {fact.folder && (
          <Field label="Pasta">
            <div className="ct-ellipsis ct-wf-mono" title={fact.folder}>
              {fact.folder}/
            </div>
          </Field>
        )}
        {fact.files.length > 0 && (
          <div className="ct-mem-files">
            {fact.files.map(({ path, state }) => {
              const { icon: Icon, label } = FILE_META[state]
              return (
                <div key={path} className="ct-mem-file">
                  <Icon
                    {...ICON}
                    color={needsCheck(state) ? token.colorWarning : token.colorTextTertiary}
                    style={{ flex: 'none' }}
                  />
                  <span className="ct-ellipsis ct-wf-mono" title={path}>
                    {path}
                  </span>
                  {label && (
                    <Typography.Text type="secondary" style={{ fontSize: 12, flex: 'none' }}>
                      {label}
                    </Typography.Text>
                  )}
                </div>
              )
            })}
          </div>
        )}
      </Section>
      <Section icon={Fingerprint} title="De onde veio">
        <Field label="Origem">
          <span className="ct-mem-type">
            <SourceIcon {...ICON} />
            {sourceLabel}
          </span>
        </Field>
        {task && typeof task === 'object' && (
          <Field label="Tarefa">
            <MemoryTaskLink task={task} />
          </Field>
        )}
        <Field label="Gravado em">
          <span className="ct-wf-mono">{formatArchivedDate(fact.created_at)}</span>
        </Field>
      </Section>
      <Section icon={Send} title="Uso">
        <Field label="Entregas">
          <MemoryUse fact={fact} />
        </Field>
        {fact.last_delivered_at && (
          <Field label="Última">
            <span className="ct-wf-mono">{formatArchivedDate(fact.last_delivered_at)}</span>
          </Field>
        )}
      </Section>
      {fact.history.length > 0 && (
        <Section icon={History} title="Antes deste">
          {fact.history.map((old, index) => (
            <div key={index} className="ct-mem-old">
              <span style={{ overflowWrap: 'anywhere' }}>{old.text}</span>
              <Typography.Text type="secondary" style={{ fontSize: 12, overflowWrap: 'anywhere' }}>
                Valeu até <span className="ct-wf-mono">{formatArchivedDate(old.until)}</span>
                {old.why ? `. ${old.why}` : ''}
              </Typography.Text>
            </div>
          ))}
        </Section>
      )}
      <Flex gap={8} wrap>
        <Button icon={<Pencil {...ICON} />} disabled={busy} onClick={onEdit}>
          Editar
        </Button>
        <Button icon={<PinIcon {...ICON} />} disabled={busy} onClick={onPin}>
          {fact.pinned ? 'Desafixar' : 'Fixar'}
        </Button>
        <Button
          icon={<ChartNetwork {...ICON} />}
          onClick={() =>
            void navigate(
              `/graph?node=f${fact.id}${fact.project_id ? `&project=${fact.project_id}` : ''}`
            )
          }
        >
          Ver no grafo
        </Button>
        <Button
          danger
          icon={<Trash2 {...ICON} />}
          disabled={busy}
          onClick={onDelete}
          style={{ marginInlineStart: 'auto' }}
        >
          Apagar
        </Button>
      </Flex>
    </Flex>
  )
}
