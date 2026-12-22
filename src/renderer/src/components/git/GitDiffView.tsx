import { Fragment, useEffect, useState, type ReactNode } from 'react'
import { Button, Empty, Flex, Spin, Tooltip } from 'antd'
import { Minus, Plus, TriangleAlert } from 'lucide-react'
import type { GitDiffResult, GitFile } from '@shared/gitTypes'
import { GitLetter } from './GitFileList'
import { GitPath } from './GitPath'
import { CONFLICT_STAGE, fileKey } from './gitView'

interface GitDiffViewProps {
  taskId: number
  file: GitFile
  version: unknown
  back: ReactNode
  onToggle: () => void
}

function Blank({ text }: { text: string }): React.JSX.Element {
  return (
    <div className="ct-gitpane-empty">
      <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description={text} />
    </div>
  )
}

export function GitDiffView({
  taskId,
  file,
  version,
  back,
  onToggle
}: GitDiffViewProps): React.JSX.Element {
  const key = fileKey(file)
  const [loaded, setLoaded] = useState<{ key: string; result: GitDiffResult | null }>()

  useEffect(() => {
    let alive = true
    window.api
      .gitDiff(taskId, {
        path: file.path,
        staged: file.staged,
        from: file.from,
        untracked: file.status === 'U' && !file.staged
      })
      .then(
        (result) => alive && setLoaded({ key, result }),
        () => alive && setLoaded({ key, result: null })
      )
    return () => {
      alive = false
    }
  }, [taskId, key, file.path, file.staged, file.from, file.status, version])

  const result = loaded?.key === key ? loaded.result : undefined

  let body: ReactNode
  if (result === undefined) {
    body = (
      <div className="ct-gitpane-empty">
        <Spin />
      </div>
    )
  } else if (result === null || !result.ok) {
    body = <Blank text="Não deu para ler o diff deste arquivo." />
  } else if (result.binary) {
    body = <Blank text="Arquivo binário: não dá para mostrar o diff aqui." />
  } else if (result.truncated && result.hunks.length === 0) {
    body = <Blank text="Arquivo grande demais: não dá para mostrar o diff aqui." />
  } else {
    body = (
      <div className="ct-diff" tabIndex={0} role="region" aria-label={`Diff de ${file.path}`}>
        <table>
          <tbody>
            {result.hunks.map((hunk, hi) => (
              <Fragment key={hi}>
                <tr className="ct-diff-hunk">
                  <td colSpan={4}>{hunk.header}</td>
                </tr>
                {hunk.lines.map((line, li) => (
                  <Fragment key={li}>
                    <tr
                      className={
                        line.type === 'add'
                          ? 'ct-diff-add'
                          : line.type === 'del'
                            ? 'ct-diff-del'
                            : undefined
                      }
                    >
                      <td className="ln">{line.oldLine ?? ''}</td>
                      <td className="ln">{line.newLine ?? ''}</td>
                      <td className="sg">
                        {line.type === 'add' && (
                          <>
                            <span aria-hidden="true">+</span>
                            <span className="sr-only">adicionada</span>
                          </>
                        )}
                        {line.type === 'del' && (
                          <>
                            <span aria-hidden="true">−</span>
                            <span className="sr-only">removida</span>
                          </>
                        )}
                      </td>
                      <td>{line.text}</td>
                    </tr>
                    {line.noEol && (
                      <tr>
                        <td className="ln" />
                        <td className="ln" />
                        <td className="sg" />
                        <td className="noeol">Sem quebra de linha no fim do arquivo</td>
                      </tr>
                    )}
                  </Fragment>
                ))}
              </Fragment>
            ))}
          </tbody>
        </table>
      </div>
    )
  }

  const truncated = result?.ok && !result.binary && result.truncated && result.hunks.length > 0

  return (
    <Flex vertical style={{ flex: 1, minWidth: 0, minHeight: 0 }}>
      <div className="ct-git-panebar">
        {back}
        <span style={{ flex: '1 1 160px', minWidth: 0, display: 'flex' }}>
          <GitPath path={file.path} strong />
        </span>
        <GitLetter file={file} />
        <Tooltip title={file.conflicted && !file.staged ? CONFLICT_STAGE : undefined}>
          <Button
            size="small"
            icon={
              file.staged ? (
                <Minus size={14} strokeWidth={1.75} aria-hidden />
              ) : (
                <Plus size={14} strokeWidth={1.75} aria-hidden />
              )
            }
            onClick={onToggle}
            style={{ flex: 'none' }}
          >
            {file.staged ? 'Unstage' : 'Stage'}
          </Button>
        </Tooltip>
        {file.conflicted && (
          <span className="ct-git-note">
            <span className="ct-git-conflict">
              <TriangleAlert size={14} strokeWidth={1.75} aria-hidden />
            </span>
            <span style={{ minWidth: 0 }}>
              Em conflito. O diff mostra o arquivo com as duas versões marcadas.
            </span>
          </span>
        )}
      </div>
      {body}
      {truncated && (
        <div className="ct-diff-foot">
          Diff cortado: o arquivo é grande demais para mostrar inteiro.
        </div>
      )}
    </Flex>
  )
}
