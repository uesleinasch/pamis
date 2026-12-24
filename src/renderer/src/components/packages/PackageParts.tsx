import { useEffect, useRef, type ReactNode, type RefObject } from 'react'
import { Alert, Skeleton, Tooltip, Typography, theme } from 'antd'
import { TriangleAlert, type LucideIcon } from 'lucide-react'
import type { PackageItem, PackageKind, PackageNotice } from '@shared/packageTypes'
import { PACKAGE_KINDS } from '@shared/packageTypes'
import type { StageFailure } from '@renderer/hooks/usePackages'
import { Section } from '@renderer/components/shell/SectionHeader'
import { ItemIcon } from '@renderer/components/workflow/CatalogTables'
import { KIND_ICON } from './packageIcons'
import { KIND_TEXT, capitalize, failureView, type NoticeGroup } from './packageView'

const ICON = { size: 16, strokeWidth: 1.75, 'aria-hidden': true } as const

export function PackageLoading({ text }: { text: string }): React.JSX.Element {
  return (
    <div className="ct-pkg" role="status" aria-busy="true">
      <Typography.Text type="secondary">{text}</Typography.Text>
      <Skeleton active title={{ width: '45%' }} paragraph={{ rows: 5 }} />
    </div>
  )
}

/** Miolo que rola. Cada prévia nova leva o foco ao nome do item, para o começo não sair da vista. */
export function PackageBody({
  label,
  preview,
  error,
  children
}: {
  label: string
  preview: object
  error: StageFailure | null
  children: (title: RefObject<HTMLHeadingElement | null>) => ReactNode
}): React.JSX.Element {
  const region = useRef<HTMLDivElement>(null)
  const title = useRef<HTMLHeadingElement>(null)
  useEffect(() => title.current?.focus({ preventScroll: true }), [preview])
  useEffect(() => {
    if (error) region.current?.scrollTo({ top: 0 })
  }, [error])
  return (
    <div ref={region} className="ct-pkg" tabIndex={0} role="region" aria-label={label}>
      {error && <PackageErrorAlert error={error} />}
      {children(title)}
    </div>
  )
}

export function PackageErrorAlert({
  error: { stage, failure },
  kind
}: {
  error: StageFailure
  kind?: PackageKind
}): React.JSX.Element {
  return (
    <Alert
      type="error"
      showIcon
      role="alert"
      title={failureView(stage, failure.reason, kind).title}
      description={<span style={{ overflowWrap: 'anywhere' }}>{failure.message}</span>}
    />
  )
}

export function PackageRoot({
  item,
  summary,
  titleRef
}: {
  item: PackageItem
  summary: string
  titleRef: RefObject<HTMLHeadingElement | null>
}): React.JSX.Element {
  const about = `${capitalize(KIND_TEXT[item.kind].one)}${item.description ? ` · ${item.description}` : ''}`
  return (
    <div className="ct-pkg-root">
      <ItemIcon icon={KIND_ICON[item.kind]} />
      <div style={{ minWidth: 0, flex: 1 }}>
        <h3 ref={titleRef} tabIndex={-1} className="ct-pkg-title">
          {item.name}
        </h3>
        <Typography.Paragraph
          type="secondary"
          ellipsis={{ rows: 2, tooltip: about }}
          style={{ margin: 0, fontSize: 13 }}
        >
          {about}
        </Typography.Paragraph>
        <div style={{ marginTop: 6 }}>{summary}</div>
      </div>
    </div>
  )
}

export interface NoticeRow extends NoticeGroup {
  icon: LucideIcon
  warning?: boolean
}

export function PackageNotices({ rows }: { rows: NoticeRow[] }): React.JSX.Element | null {
  const { token } = theme.useToken()
  if (!rows.length) return null
  return (
    <ul className="ct-pkg-notices" aria-label="Avisos">
      {rows.map(({ icon: Icon, message, names, warning }) => (
        <li key={message}>
          <Icon {...ICON} color={warning ? token.colorWarning : token.colorTextSecondary} />
          <div style={{ minWidth: 0 }}>
            {message}
            {names.length > 0 && (
              <Typography.Text type="secondary" style={{ display: 'block', fontSize: 12 }}>
                {names.join(', ')}
              </Typography.Text>
            )}
          </div>
        </li>
      ))}
    </ul>
  )
}

export function PackageItems({
  items,
  notices = []
}: {
  items: PackageItem[]
  notices?: PackageNotice[]
}): React.JSX.Element {
  const { token } = theme.useToken()
  return (
    <>
      {PACKAGE_KINDS.map((kind) => {
        const rows = items.filter((i) => i.kind === kind)
        if (!rows.length) return null
        return (
          <Section
            key={kind}
            icon={KIND_ICON[kind]}
            title={KIND_TEXT[kind].title}
            extra={rows.length}
          >
            <ul className="ct-pkg-items" aria-label={KIND_TEXT[kind].title}>
              {rows.map((item) => {
                const notice = notices
                  .filter((n) => n.ref === item.ref)
                  .map((n) => n.message)
                  .join(' ')
                return (
                  <li key={item.ref}>
                    <span className="ct-pkg-name">
                      <Typography.Text ellipsis={{ tooltip: item.name }} style={{ minWidth: 0 }}>
                        {item.name}
                      </Typography.Text>
                      {notice && (
                        <Tooltip title={notice}>
                          <TriangleAlert
                            size={14}
                            strokeWidth={1.75}
                            role="img"
                            aria-label="Tem aviso"
                            color={token.colorWarning}
                            style={{ flex: 'none' }}
                          />
                        </Tooltip>
                      )}
                    </span>
                    {item.description && (
                      <Typography.Text
                        type="secondary"
                        ellipsis={{ tooltip: item.description }}
                        style={{ display: 'block', minWidth: 0, fontSize: 12 }}
                      >
                        {item.description}
                      </Typography.Text>
                    )}
                  </li>
                )
              })}
            </ul>
          </Section>
        )
      })}
    </>
  )
}
