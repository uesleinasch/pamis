import { useMemo, useRef, useState } from 'react'
import { App, Button, Drawer, Flex, Grid, Spin, Tabs } from 'antd'
import { Brain, ListChecks, type LucideIcon } from 'lucide-react'
import { useSearchParams } from 'react-router-dom'
import type {
  MemoryFactView,
  MemorySaveOptions,
  MemorySaveResult,
  MemorySuggestionView,
  SimilarFact
} from '@shared/memory'
import { ICON } from '@renderer/components/memory/memoryMeta'
import { MemoryDetail } from '@renderer/components/memory/MemoryDetail'
import { MemoryFacts } from '@renderer/components/memory/MemoryFacts'
import { MemoryForm } from '@renderer/components/memory/MemoryForm'
import { MemorySimilar } from '@renderer/components/memory/MemoryParts'
import { MemoryReview } from '@renderer/components/memory/MemoryReview'
import {
  changesOf,
  draftOf,
  factFields,
  isMissingFile,
  isOrphan,
  isRewritten,
  newFields,
  problemsOf,
  suggestionFields,
  type FactFields
} from '@renderer/components/memory/memoryView'
import { errorMessage } from '@renderer/components/settings/settingsStatus'
import { LoadErrorAlert } from '@renderer/components/shell/LoadErrorAlert'
import { PageContainer } from '@renderer/components/shell/PageContainer'
import { RegionBoundary } from '@renderer/components/shell/RegionBoundary'
import { useMemory } from '@renderer/hooks/useMemory'
import { useProjects } from '@renderer/hooks/useProjects'

interface Editing {
  target: { kind: 'new' } | { kind: 'fact' | 'suggestion'; id: number }
  before: FactFields
  fields: FactFields
  orphan: boolean
  tried: boolean
  similar: SimilarFact | null
}

const FORM_TITLE = { new: 'Novo fato', fact: 'Editar fato', suggestion: 'Editar sugestão' }

const editing = (target: Editing['target'], fields: FactFields, orphan = false): Editing => ({
  target,
  before: fields,
  fields,
  orphan,
  tried: false,
  similar: null
})

const tabLabel = (Icon: LucideIcon, label: string, count: number): React.ReactNode => (
  <span className="ct-mem-tab">
    <Icon {...ICON} />
    {label}
    <span className="ct-wf-mono ct-mem-count">{count}</span>
  </span>
)

export function MemoryPage(): React.JSX.Element {
  const { message, modal } = App.useApp()
  const screens = Grid.useBreakpoint()
  const { facts, suggestions, error, reload } = useMemory()
  const { projects } = useProjects()
  const [tab, setTab] = useState('fatos')
  const [params] = useSearchParams()
  const [openId, setOpenId] = useState<number | null>(() => Number(params.get('fact')) || null)
  const [form, setForm] = useState<Editing | null>(null)
  const [reviewed, setReviewed] = useState<ReadonlySet<number>>(new Set())
  const [busy, setBusy] = useState(false)
  const running = useRef(false)
  const projectMap = useMemo(() => new Map(projects.map((item) => [item.id, item])), [projects])

  const pending = suggestions?.filter((item) => !reviewed.has(item.id)) ?? []
  const current = facts?.find((fact) => fact.id === openId) ?? null
  const rewritten = form?.target.kind === 'fact' && isRewritten(form.before, form.fields)

  const run = async (what: string, action: () => Promise<void>): Promise<void> => {
    if (running.current) return
    running.current = true
    setBusy(true)
    try {
      await action()
    } catch (failure) {
      message.error(`Não deu para ${what}: ${errorMessage(failure)}`)
    } finally {
      running.current = false
      setBusy(false)
    }
  }

  const leaveQueue = (id: number): void => setReviewed((ids) => new Set(ids).add(id))
  const tellSaved = (result: MemorySaveResult, replaced: boolean): void => {
    if (result.kind === 'same') message.info('Já existe um fato igual. Nada novo foi gravado.')
    else message.success(replaced ? 'Fato antigo trocado' : 'Fato guardado')
  }

  const save = (options: MemorySaveOptions = {}): void => {
    if (!form) return
    const { target, before, fields, orphan } = form
    setForm({ ...form, tried: true })
    const problems = problemsOf(fields, { tried: true, orphan, rewritten })
    if (Object.keys(problems).length > 0) return
    void run('salvar o fato', async () => {
      if (target.kind === 'fact') {
        await window.api.updateMemory(target.id, {
          ...changesOf(before, fields),
          ...(rewritten && { why: fields.why.trim() })
        })
        message.success('Fato atualizado')
        setForm(null)
        return
      }
      const result =
        target.kind === 'suggestion'
          ? await window.api.acceptMemorySuggestion(target.id, {
              ...options,
              edit: changesOf(before, fields)
            })
          : await window.api.createMemory(draftOf(fields), options)
      if (result.kind === 'similar') {
        setForm((open) => open && { ...open, similar: result.fact })
        return
      }
      if (target.kind === 'suggestion') leaveQueue(target.id)
      tellSaved(result, options.replaces !== undefined)
      setForm(null)
    })
  }

  const accept = (suggestion: MemorySuggestionView, replaces?: number): void =>
    void run('guardar o fato', async () => {
      const result = await window.api.acceptMemorySuggestion(
        suggestion.id,
        replaces === undefined ? undefined : { replaces }
      )
      leaveQueue(suggestion.id)
      tellSaved(result, replaces !== undefined)
    })

  const refuse = (suggestion: MemorySuggestionView): void =>
    void run('recusar a sugestão', async () => {
      await window.api.refuseMemorySuggestion(suggestion.id)
      leaveQueue(suggestion.id)
      message.info('Sugestão recusada')
    })

  const edit = (fact: MemoryFactView): void =>
    setForm(editing({ kind: 'fact', id: fact.id }, factFields(fact), isOrphan(fact)))

  const pin = (fact: MemoryFactView): void =>
    void run(fact.pinned ? 'desafixar o fato' : 'fixar o fato', async () => {
      await window.api.pinMemory(fact.id, !fact.pinned)
      message.success(fact.pinned ? 'Fato desafixado' : 'Fato fixado')
    })

  const keep = (fact: MemoryFactView): void =>
    void run('confirmar o fato', async () => {
      await window.api.keepMemory(fact.id)
      message.success(
        isMissingFile(fact) ? 'Fato confirmado, sem o arquivo que não existe' : 'Fato confirmado'
      )
    })

  const confirm = (fact: MemoryFactView): void =>
    void run('confirmar o fato', async () => {
      await window.api.confirmMemory(fact.id)
      message.success('Fato confirmado')
    })

  const remove = (fact: MemoryFactView): void =>
    void modal.confirm({
      title: 'Apagar este fato?',
      content: <span style={{ overflowWrap: 'anywhere' }}>{fact.text}</span>,
      okText: 'Apagar',
      okButtonProps: { danger: true },
      cancelText: 'Cancelar',
      onOk: () =>
        run('apagar o fato', async () => {
          await window.api.deleteMemory(fact.id)
          setOpenId(null)
          message.success('Fato apagado')
        })
    })

  const closeForm = (): void => setForm(null)
  const closeDrawer = (): void => {
    if (busy) return
    if (form) closeForm()
    else setOpenId(null)
  }

  let body: React.ReactNode
  if (error !== undefined && !facts)
    body = <LoadErrorAlert title="Não deu para carregar a memória" error={error} onRetry={reload} />
  else if (!facts)
    body = (
      <Flex justify="center" style={{ padding: 48 }}>
        <Spin />
      </Flex>
    )
  else
    body = (
      <Tabs
        activeKey={tab}
        onChange={setTab}
        items={[
          {
            key: 'fatos',
            label: tabLabel(Brain, 'Fatos', facts.length),
            children: (
              <MemoryFacts
                facts={facts}
                projects={projectMap}
                busy={busy}
                onNew={(project) => setForm(editing({ kind: 'new' }, newFields(project)))}
                onOpen={(fact) => setOpenId(fact.id)}
                onEdit={edit}
                onPin={pin}
                onDelete={remove}
              />
            )
          },
          {
            key: 'revisar',
            label: tabLabel(ListChecks, 'Para revisar', pending.length),
            children: (
              <MemoryReview
                suggestions={pending}
                projects={projectMap}
                busy={busy}
                onAccept={accept}
                onReplace={accept}
                onEdit={(suggestion) =>
                  setForm(
                    editing({ kind: 'suggestion', id: suggestion.id }, suggestionFields(suggestion))
                  )
                }
                onRefuse={refuse}
              />
            )
          }
        ]}
      />
    )

  return (
    <div className="h-full overflow-y-auto">
      <PageContainer>{body}</PageContainer>
      <Drawer
        placement="right"
        size={screens.sm !== false ? 460 : '100%'}
        open={form !== null || current !== null}
        onClose={closeDrawer}
        title={form ? FORM_TITLE[form.target.kind] : 'Fato'}
        footer={
          form && !form.similar ? (
            <Flex gap={8} justify="flex-end">
              <Button disabled={busy} onClick={closeForm}>
                Cancelar
              </Button>
              <Button type="primary" disabled={busy} onClick={() => save()}>
                {form.target.kind === 'fact' ? 'Salvar' : 'Guardar fato'}
              </Button>
            </Flex>
          ) : null
        }
      >
        <RegionBoundary region="Fato" resetKeys={[openId, form?.target]}>
          {form ? (
            <>
              <MemoryForm
                fields={form.fields}
                currentProject={form.before.project_id}
                projects={projects}
                rewritten={rewritten}
                orphan={form.orphan}
                tried={form.tried}
                busy={busy}
                onChange={(fields) => setForm((open) => open && { ...open, fields, similar: null })}
              />
              {form.similar && (
                <div style={{ marginTop: 20 }}>
                  <MemorySimilar
                    fact={form.similar}
                    busy={busy}
                    takeFocus
                    onReplace={() => save({ replaces: form.similar?.id })}
                    onKeep={() => save({ distinct: true })}
                  >
                    <Button size="small" type="text" disabled={busy} onClick={closeForm}>
                      Cancelar
                    </Button>
                  </MemorySimilar>
                </div>
              )}
            </>
          ) : (
            current && (
              <MemoryDetail
                fact={current}
                projects={projectMap}
                busy={busy}
                onEdit={() => edit(current)}
                onPin={() => pin(current)}
                onDelete={() => remove(current)}
                onKeep={() => keep(current)}
                onConfirm={() => confirm(current)}
              />
            )
          )}
        </RegionBoundary>
      </Drawer>
    </div>
  )
}
