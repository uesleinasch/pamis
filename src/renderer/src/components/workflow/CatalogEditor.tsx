import { useEffect, useState, type ReactNode } from 'react'
import {
  Alert,
  App,
  Badge,
  Button,
  Card,
  Col,
  Empty,
  Flex,
  Grid,
  Input,
  Row,
  Space,
  Spin,
  Typography,
  theme
} from 'antd'
import {
  ArrowLeft,
  CircleCheck,
  FileText,
  FolderOpen,
  Lock,
  LoaderCircle,
  TriangleAlert,
  type LucideIcon
} from 'lucide-react'
import { useNavigate } from 'react-router-dom'
import type { JSONContent } from '@tiptap/core'
import type { AgentSource } from '@shared/types'
import { catalogDocToMarkdown, markdownToCatalogDoc } from '@shared/catalogMarkdown'
import {
  TaskNotesEditor,
  type TaskNotesEditorHandle
} from '@renderer/components/editor/TaskNotesEditor'
import { RegionBoundary } from '@renderer/components/shell/RegionBoundary'
import { Section } from '@renderer/components/shell/SectionHeader'
import { errorMessage } from '@renderer/components/settings/settingsStatus'
import { LoadErrorAlert } from '@renderer/components/shell/LoadErrorAlert'
import { inlineEditStyle } from '@renderer/lib/inlineEdit'
import { useWindowFocus } from '@renderer/hooks/useWindowFocus'
import { ItemIcon, ProjectOrigin, SourceTag } from './CatalogTables'
import { catalogTabRoute, type CatalogKind } from './catalog'
import type { SaveState } from './useSaveState'

const ICON = { size: 14, strokeWidth: 1.75, 'aria-hidden': true } as const

export function SaveIndicator({ state }: { state: SaveState }): React.JSX.Element {
  const { token } = theme.useToken()
  const Icon = state === 'saving' ? LoaderCircle : CircleCheck
  return (
    <span role="status" style={{ display: 'inline-flex' }}>
      {state === 'dirty' ? (
        <Badge
          status="warning"
          text={
            <Typography.Text type="secondary" style={{ fontSize: 12 }}>
              Não salvo
            </Typography.Text>
          }
        />
      ) : (
        <Typography.Text
          type="secondary"
          style={{
            fontSize: 12,
            whiteSpace: 'nowrap',
            display: 'inline-flex',
            alignItems: 'center',
            gap: 4
          }}
        >
          <Icon
            {...ICON}
            size={13}
            className={state === 'saving' ? 'animate-spin' : undefined}
            color={token.colorTextTertiary}
          />
          {state === 'saving' ? 'Salvando…' : 'Salvo'}
        </Typography.Text>
      )}
    </span>
  )
}

export function ExternalChangeAlert({
  subject,
  where = 'desta tela',
  reloadLabel = 'Carregar a versão nova',
  onReload,
  onKeep,
  style
}: {
  subject: string
  where?: string
  reloadLabel?: string
  onReload: () => void
  onKeep: () => void
  style?: React.CSSProperties
}): React.JSX.Element {
  return (
    <Alert
      type="warning"
      showIcon
      icon={<TriangleAlert size={16} strokeWidth={1.75} aria-hidden />}
      title={`${subject} mudou fora ${where} e você tem mudanças não salvas.`}
      action={
        <Space wrap>
          <Button size="small" type="primary" onClick={onKeep}>
            Manter as minhas
          </Button>
          <Button size="small" type="text" onClick={onReload}>
            {reloadLabel}
          </Button>
        </Space>
      }
      style={style}
    />
  )
}

export interface CatalogHeaderProps {
  kind: CatalogKind
  icon: LucideIcon
  source: AgentSource
  project?: string | null
  name: string
  description: string
  namePlaceholder: string
  descriptionPlaceholder: string
  nameLabel: string
  descriptionLabel: string
  monoName?: boolean
  readOnly: boolean
  autoFocus: boolean
  onName: (name: string) => void
  onDescription: (description: string) => void
  onNameCommit: () => void
  onDescriptionCommit: () => void
  actions: ReactNode
}

export function CatalogHeader(props: CatalogHeaderProps): React.JSX.Element {
  const { token } = theme.useToken()
  const navigate = useNavigate()
  const Icon = props.readOnly && props.kind === 'agents' ? Lock : props.icon
  const nameStyle: React.CSSProperties = {
    fontSize: 22,
    fontWeight: 600,
    letterSpacing: '-.01em',
    fontFamily: props.monoName ? token.fontFamilyCode : undefined
  }
  return (
    <div>
      <Button
        size="small"
        type="text"
        icon={<ArrowLeft {...ICON} />}
        onClick={() => void navigate(catalogTabRoute(props.kind))}
        style={{ marginInline: -7 }}
      >
        {props.kind === 'agents' ? 'Agentes' : 'Skills'}
      </Button>
      <Flex align="start" gap={16} wrap="wrap" style={{ marginTop: 12 }}>
        <div style={{ flex: '1 1 380px', minWidth: 0 }}>
          <Flex align="center" gap={8} wrap="wrap" style={{ minWidth: 0 }}>
            <ItemIcon icon={Icon} />
            <SourceTag source={props.source} />
            {props.project && (
              <div style={{ minWidth: 0, flex: '0 1 auto' }}>
                <ProjectOrigin project={props.project} />
              </div>
            )}
          </Flex>
          {props.readOnly ? (
            <Typography.Text
              ellipsis={{ tooltip: props.name }}
              style={{ ...nameStyle, display: 'block', marginTop: 4 }}
            >
              {props.name}
            </Typography.Text>
          ) : (
            <Input
              variant="borderless"
              value={props.name}
              autoFocus={props.autoFocus}
              placeholder={props.namePlaceholder}
              aria-label={props.nameLabel}
              onChange={(e) => props.onName(e.target.value)}
              onBlur={props.onNameCommit}
              onPressEnter={(e) => e.currentTarget.blur()}
              style={inlineEditStyle({ ...nameStyle, marginTop: 4 })}
            />
          )}
          <Input.TextArea
            variant="borderless"
            readOnly={props.readOnly}
            autoSize={{ minRows: 1, maxRows: 4 }}
            value={props.description}
            placeholder={props.readOnly ? 'Sem descrição' : props.descriptionPlaceholder}
            aria-label={props.descriptionLabel}
            onChange={(e) => props.onDescription(e.target.value)}
            onBlur={props.onDescriptionCommit}
            style={inlineEditStyle({ color: token.colorTextSecondary })}
          />
        </div>
        <Flex align="center" gap={8} style={{ flex: 'none' }}>
          {props.actions}
        </Flex>
      </Flex>
    </div>
  )
}

export function CatalogWorkspace({
  title,
  hint,
  readOnly,
  children
}: {
  title: string
  hint: string
  readOnly: boolean
  children: ReactNode
}): React.JSX.Element {
  const { token } = theme.useToken()
  const screens = Grid.useBreakpoint()
  return (
    <Card
      size="small"
      styles={{
        body: {
          padding: 0,
          display: 'flex',
          flexDirection: 'column',
          minHeight: screens.lg ? 480 : 320
        }
      }}
    >
      <Flex
        align="center"
        gap={8}
        wrap="wrap"
        style={{
          padding: '0 12px 0 16px',
          minHeight: 46,
          borderBottom: `1px solid ${token.colorBorderSecondary}`
        }}
      >
        <FileText {...ICON} color={token.colorTextTertiary} />
        <span style={{ fontWeight: 600 }}>{title}</span>
        <Typography.Text type="secondary" style={{ fontSize: 12 }}>
          {hint}
        </Typography.Text>
        <span style={{ flex: 1 }} />
        {!readOnly && (
          <Typography.Text type="secondary" style={{ fontSize: 12 }}>
            / blocos · @ menciona
          </Typography.Text>
        )}
      </Flex>
      <div style={{ flex: 1, minWidth: 0 }}>{children}</div>
    </Card>
  )
}

export function CatalogLayout({
  alert,
  header,
  workspace,
  inspector
}: {
  alert?: ReactNode
  header: ReactNode
  workspace: ReactNode
  inspector: ReactNode
}): React.JSX.Element {
  const screens = Grid.useBreakpoint()
  const side = <Card size="small">{inspector}</Card>
  return (
    <>
      {alert}
      {header}
      {screens.lg ? (
        <Row gutter={16} wrap={false} style={{ marginTop: 16 }}>
          <Col flex="1 1 0" style={{ minWidth: 0 }}>
            {workspace}
          </Col>
          <Col flex={screens.xxl ? '0 0 420px' : '0 0 380px'} style={{ minWidth: 0 }}>
            {side}
          </Col>
        </Row>
      ) : (
        <Flex vertical gap={16} style={{ marginTop: 16 }}>
          {workspace}
          {side}
        </Flex>
      )}
    </>
  )
}

export function MarkdownEditor({
  editorRef,
  label,
  markdown,
  placeholder,
  onChange,
  onSave,
  readOnly
}: {
  editorRef?: React.Ref<TaskNotesEditorHandle>
  label: string
  markdown: string
  placeholder?: string
  onChange?: () => void
  onSave?: (markdown: string) => Promise<void>
  readOnly?: boolean
}): React.JSX.Element {
  const [parsed] = useState(() => markdownToCatalogDoc(markdown))
  return (
    <RegionBoundary region="Editor">
      <TaskNotesEditor
        ref={editorRef}
        owner={null}
        label={label}
        placeholder={placeholder}
        initialContent={parsed.doc as JSONContent}
        onChange={onChange}
        readOnly={readOnly}
        save={onSave && ((json) => onSave(catalogDocToMarkdown(json, parsed.frontmatter)))}
      />
    </RegionBoundary>
  )
}

export function ClaudeFileBody({
  path,
  label
}: {
  path: string | null
  label: string
}): React.JSX.Element {
  const [file, setFile] = useState<{ path: string; text: string; version: number } | null>(null)
  const [error, setError] = useState<{ path: string; reason: unknown } | null>(null)
  const [attempt, setAttempt] = useState(0)
  useWindowFocus(path ? () => setAttempt((n) => n + 1) : null)
  useEffect(() => {
    if (!path) return
    let alive = true
    window.api
      .readClaudeItem(path)
      .then((text) => {
        if (!alive) return
        setError(null)
        setFile((old) =>
          old?.path === path && old.text === text
            ? old
            : { path, text, version: (old?.version ?? 0) + 1 }
        )
      })
      .catch((reason: unknown) => alive && setError({ path, reason }))
    return () => {
      alive = false
    }
  }, [path, attempt])
  if (!path)
    return (
      <Typography.Paragraph type="secondary" style={{ padding: '20px 24px', margin: 0 }}>
        O texto fica no arquivo do Claude Code, que o lê na hora de rodar.
      </Typography.Paragraph>
    )
  if (error?.path === path)
    return (
      <div style={{ padding: '20px 24px' }}>
        <LoadErrorAlert
          title="Não deu para carregar o arquivo do Claude Code"
          error={error.reason}
          onRetry={() => {
            setError(null)
            setAttempt((n) => n + 1)
          }}
        />
      </div>
    )
  if (file?.path === path)
    return (
      <MarkdownEditor key={`${path}:${file.version}`} label={label} markdown={file.text} readOnly />
    )
  return (
    <Flex justify="center" style={{ padding: 32 }}>
      <Spin />
    </Flex>
  )
}

export function ClaudeFileSection({
  title,
  path
}: {
  title: string
  path: string
}): React.JSX.Element {
  const { message } = App.useApp()
  return (
    <Section icon={FolderOpen} title={title}>
      <Typography.Text
        copyable={{ text: path, tooltips: ['Copiar caminho', 'Copiado'] }}
        style={{ fontSize: 12, wordBreak: 'break-all' }}
        code
      >
        {path}
      </Typography.Text>
      <Button
        size="small"
        icon={<FolderOpen {...ICON} />}
        style={{ alignSelf: 'start' }}
        onClick={() =>
          void window.api
            .showClaudeItem(path)
            .catch((error: unknown) => void message.error(errorMessage(error)))
        }
      >
        Abrir pasta
      </Button>
    </Section>
  )
}

export function CatalogMissing({
  kind,
  loading
}: {
  kind: CatalogKind
  loading: boolean
}): React.JSX.Element {
  const navigate = useNavigate()
  if (loading)
    return (
      <Flex justify="center" style={{ padding: 48 }}>
        <Spin />
      </Flex>
    )
  return (
    <Empty
      image={Empty.PRESENTED_IMAGE_SIMPLE}
      style={{ padding: '48px 0' }}
      description={kind === 'agents' ? 'Agente não encontrado.' : 'Skill não encontrada.'}
    >
      <Button onClick={() => void navigate(catalogTabRoute(kind))}>
        {kind === 'agents' ? 'Voltar para Agentes' : 'Voltar para Skills'}
      </Button>
    </Empty>
  )
}

export function UsageLink({
  icon: Icon,
  label,
  href,
  extra
}: {
  icon: LucideIcon
  label: string
  href?: string
  extra?: ReactNode
}): React.JSX.Element {
  const { token } = theme.useToken()
  const navigate = useNavigate()
  const text = (
    <Typography.Text ellipsis={{ tooltip: label }} style={{ minWidth: 0, color: 'inherit' }}>
      {label}
    </Typography.Text>
  )
  return (
    <Flex align="center" gap={8} style={{ minWidth: 0 }}>
      <Icon {...ICON} style={{ flex: 'none' }} color={token.colorTextTertiary} />
      {href ? (
        <a
          href={`#${href}`}
          onClick={(e) => {
            e.preventDefault()
            void navigate(href)
          }}
          style={{ color: token.colorText, minWidth: 0, display: 'flex', flex: 1 }}
        >
          {text}
        </a>
      ) : (
        <span style={{ minWidth: 0, display: 'flex', flex: 1 }}>{text}</span>
      )}
      {extra}
    </Flex>
  )
}
