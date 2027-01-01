import { Suspense, lazy, useMemo, type ReactNode } from 'react'
import { Alert, Button, Empty, Flex, Input, Segmented, Spin, Tag, Tooltip, theme } from 'antd'
import { FolderOpen, Save } from 'lucide-react'
import type { FileReadResult } from '@shared/filesTypes'
import { GitPath } from '@renderer/components/git/GitPath'
import { splitPath } from '@renderer/components/git/gitView'
import { RegionBoundary } from '@renderer/components/shell/RegionBoundary'
import { ExternalChangeAlert } from '@renderer/components/workflow/CatalogEditor'
import { FileMarkdownView } from './FileMarkdownView'
import { MermaidDiagram } from './MermaidView'
import { useMermaid } from './useMermaid'
import { defaultView, fileKind, parseDrawingFile, type FileDraft, type FileView } from './filesView'

const FileDrawingView = lazy(() =>
  import('./FileDrawingView').then((m) => ({ default: m.FileDrawingView }))
)

const ICON = { size: 16, strokeWidth: 1.75, 'aria-hidden': true } as const

interface FileViewerProps {
  path: string
  result: FileReadResult | undefined
  draft: FileDraft | undefined
  view: FileView | undefined
  saving: boolean
  back: ReactNode
  onView: (view: FileView) => void
  onCode: (text: string) => void
  onSave: (view: FileView) => void
  onKeep: () => void
  onLoadNew: () => void
  onShow: () => void
}

function Centered({ children }: { children: ReactNode }): React.JSX.Element {
  return <div className="ct-gitpane-empty">{children}</div>
}

export function FileViewer({
  path,
  result,
  draft,
  view,
  saving,
  back,
  onView,
  onCode,
  onSave,
  onKeep,
  onLoadNew,
  onShow
}: FileViewerProps): React.JSX.Element {
  const { token } = theme.useToken()
  const name = splitPath(path)[1]
  const byName = fileKind({ path, kind: 'file' })
  const kind = byName === 'bin' ? 'text' : byName
  const textResult = result?.ok && result.kind === 'text' ? result : null
  const editing = kind === 'mmd' && (Boolean(textResult) || Boolean(draft))
  const text = draft?.text ?? textResult?.text ?? ''
  const shown = view ?? defaultView(kind, draft?.orig ?? textResult?.text ?? '')
  const mermaid = useMermaid(text, editing)
  const drawing = useMemo(() => (kind === 'draw' ? parseDrawingFile(text) : null), [kind, text])

  const head = (
    <div className="ct-git-panebar">
      {back}
      <span style={{ flex: '1 1 160px', minWidth: 0, display: 'flex' }}>
        <GitPath path={path} strong />
      </span>
      {kind === 'md' && textResult && (
        <Segmented
          size="small"
          value={shown}
          onChange={(value) => onView(value as FileView)}
          options={[
            { value: 'fmt', label: 'Formatado' },
            { value: 'raw', label: 'Raw' }
          ]}
        />
      )}
      {kind === 'draw' && textResult && (
        <Segmented
          size="small"
          value={shown}
          onChange={(value) => onView(value as FileView)}
          options={[
            { value: 'draw', label: 'Desenho' },
            { value: 'raw', label: 'Raw' }
          ]}
        />
      )}
      {editing && (
        <>
          <Segmented
            size="small"
            value={shown}
            onChange={(value) => onView(value as FileView)}
            options={[
              { value: 'diag', label: 'Diagrama' },
              { value: 'code', label: 'Código' }
            ]}
          />
          {draft && (
            <Tag variant="filled" style={{ margin: 0, flex: 'none' }}>
              Não salvo
            </Tag>
          )}
          <Tooltip title={draft ? 'Salvar (Ctrl+S)' : 'Nada para salvar'}>
            <Button
              size="small"
              icon={<Save {...ICON} />}
              disabled={!draft}
              loading={saving}
              onClick={() => onSave(shown)}
              style={{ flex: 'none' }}
            >
              Salvar
            </Button>
          </Tooltip>
        </>
      )}
    </div>
  )

  const showButton = (
    <Button icon={<FolderOpen {...ICON} />} onClick={onShow}>
      Mostrar na pasta
    </Button>
  )
  const secondary = {
    fontSize: 12,
    color: token.colorTextSecondary,
    overflowWrap: 'anywhere' as const
  }

  let body: ReactNode
  if (!result && !draft) {
    body = (
      <Centered>
        <Spin />
      </Centered>
    )
  } else if (editing) {
    const err = mermaid.error
    const errNote = shown === 'diag' ? 'O diagrama abaixo é a última versão sem erro.' : null
    body = (
      <>
        {draft?.conflict && (
          <ExternalChangeAlert
            subject="Este arquivo"
            onKeep={onKeep}
            onReload={onLoadNew}
            style={{ margin: '12px 16px 0' }}
          />
        )}
        {err && (
          <Alert
            type="error"
            showIcon
            title={
              err.line ? `O diagrama tem um erro na linha ${err.line}.` : 'O diagrama tem um erro.'
            }
            description={
              err.line ? (
                errNote
              ) : (
                <Flex vertical gap={4}>
                  <span style={{ fontFamily: token.fontFamilyCode, ...secondary }}>
                    {err.message}
                  </span>
                  {errNote && <span>{errNote}</span>}
                </Flex>
              )
            }
            style={{ margin: '12px 16px 0' }}
          />
        )}
        {shown === 'code' ? (
          <div style={{ flex: 1, minHeight: 0, display: 'flex', padding: 12 }}>
            <Input.TextArea
              value={text}
              onChange={(event) => onCode(event.target.value)}
              aria-label={`Código de ${name}`}
              spellCheck={false}
              onKeyDown={(event) => {
                if (event.key.toLowerCase() === 's' && (event.ctrlKey || event.metaKey)) {
                  event.preventDefault()
                  if (draft && !saving) onSave(shown)
                }
              }}
              style={{
                flex: 1,
                minHeight: 200,
                resize: 'none',
                fontFamily: token.fontFamilyCode,
                fontSize: 12,
                lineHeight: '20px'
              }}
            />
          </div>
        ) : !text.trim() ? (
          <Centered>
            <Empty
              image={Empty.PRESENTED_IMAGE_SIMPLE}
              description="Diagrama vazio. Escreva em Código."
            />
          </Centered>
        ) : mermaid.svg ? (
          <div style={{ flex: 1, minHeight: 0, overflow: 'auto' }}>
            <MermaidDiagram svg={mermaid.svg} label={`Diagrama de ${name}`} />
          </div>
        ) : err ? null : (
          <Centered>
            <Spin />
          </Centered>
        )}
      </>
    )
  } else if (result && !result.ok) {
    body = (
      <Centered>
        <Empty
          image={Empty.PRESENTED_IMAGE_SIMPLE}
          description={
            result.reason === 'missing'
              ? 'Este arquivo não existe mais.'
              : 'Não dá para mostrar este arquivo aqui.'
          }
        >
          {result.reason !== 'missing' && showButton}
        </Empty>
      </Centered>
    )
  } else if (result && result.kind !== 'text') {
    body = (
      <Centered>
        <Empty
          image={Empty.PRESENTED_IMAGE_SIMPLE}
          description={
            <Flex vertical gap={4} align="center">
              <span>Não dá para mostrar este arquivo aqui.</span>
              <span style={secondary}>
                {result.kind === 'link' ? (
                  <>
                    Link simbólico para{' '}
                    <span style={{ fontFamily: token.fontFamilyCode }}>{result.target}</span>
                  </>
                ) : result.kind === 'too-big' ? (
                  'Arquivo maior que 1 MB.'
                ) : (
                  'Arquivo binário.'
                )}
              </span>
            </Flex>
          }
        >
          {showButton}
        </Empty>
      </Centered>
    )
  } else if (kind === 'draw' && shown === 'draw' && textResult) {
    body = drawing?.elements.length ? (
      <RegionBoundary region="desenho do arquivo" resetKeys={[path, textResult.mtimeMs]}>
        <Suspense
          fallback={
            <Centered>
              <Spin />
            </Centered>
          }
        >
          <FileDrawingView key={textResult.mtimeMs} drawing={drawing} name={name} />
        </Suspense>
      </RegionBoundary>
    ) : (
      <Centered>
        <Empty
          image={Empty.PRESENTED_IMAGE_SIMPLE}
          description={
            drawing ? (
              'Desenho vazio.'
            ) : (
              <Flex vertical gap={4} align="center">
                <span>Não dá para mostrar este desenho.</span>
                <span style={secondary}>
                  O arquivo não é um desenho válido do Excalidraw. Veja o conteúdo em Raw.
                </span>
              </Flex>
            )
          }
        />
      </Centered>
    )
  } else if (kind === 'md' && shown === 'fmt') {
    body = <FileMarkdownView text={text} />
  } else {
    body = (
      <pre
        className="ct-files-raw"
        tabIndex={0}
        role="region"
        aria-label={`Conteúdo de ${name}, só leitura`}
      >
        {text || ' '}
      </pre>
    )
  }

  return (
    <Flex vertical style={{ flex: 1, minWidth: 0, minHeight: 0 }}>
      {head}
      {body}
    </Flex>
  )
}
