import { useState } from 'react'
import { Alert, Button, Empty, Flex, Grid, Input, Segmented, Select } from 'antd'
import { FileClock, LayoutGrid, Plus, Search, Table2 } from 'lucide-react'
import { MEMORY_KINDS, type MemoryFactView } from '@shared/memory'
import { plural } from '@renderer/components/tasks/bulkActionText'
import { usePersistedState } from '@renderer/hooks/usePersistedState'
import { ICON, KIND_META } from './memoryMeta'
import { MemoryList, type MemoryListProps } from './MemoryList'
import { NO_FILTERS, filterFacts, groupFacts, isChanged, type MemoryFilters } from './memoryView'

const FOR_ALL = 0
const SITUATIONS: { value: MemoryFilters['situation']; label: string }[] = [
  { value: 'all', label: 'Qualquer situação' },
  { value: 'conferir', label: 'A conferir' },
  { value: 'semprova', label: 'Sem prova' },
  { value: 'inutil', label: 'Nunca úteis' }
]

export function MemoryFacts({
  facts,
  onNew,
  ...list
}: Omit<MemoryListProps, 'groups' | 'view'> & {
  facts: MemoryFactView[]
  /** Sem filtro de projeto, chega `undefined`: a pessoa escolhe onde o fato vale. */
  onNew: (project: number | null | undefined) => void
}): React.JSX.Element {
  const screens = Grid.useBreakpoint()
  const [filters, setFilters] = useState(NO_FILTERS)
  const [stored, setView] = usePersistedState<'cards' | 'tabela'>('pamis:memoryView', 'tabela')
  const { query, project, kind, situation } = filters
  const set = (patch: Partial<MemoryFilters>): void => setFilters({ ...filters, ...patch })
  const clear = (): void => setFilters(NO_FILTERS)
  const create = (): void => onNew(project === 'all' ? undefined : project)

  if (facts.length === 0)
    return (
      <Empty
        image={Empty.PRESENTED_IMAGE_SIMPLE}
        style={{ marginTop: 48 }}
        description={
          <span style={{ display: 'inline-block', maxWidth: 420 }}>
            Guarde aqui o que os agentes precisam saber e o código não mostra. Ao concluir tarefas,
            a Pamis sugere fatos para você revisar.
          </span>
        }
      >
        <Button type="primary" icon={<Plus {...ICON} />} onClick={() => onNew(undefined)}>
          Novo fato
        </Button>
      </Empty>
    )

  const wide = screens.sm !== false
  const table = screens.md !== false
  const view = table && stored !== 'cards' ? 'tabela' : 'cards'
  const rows = filterFacts(facts, filters)
  const toCheck = facts.filter(isChanged).length
  const used = [
    ...new Set([...facts.map((fact) => fact.project_id), project === 'all' ? null : project])
  ].filter((id): id is number => id !== null)
  const projectOptions = used
    .map((id) => ({ value: id, label: list.projects.get(id)?.name ?? `Projeto #${id}` }))
    .sort((a, b) => a.label.localeCompare(b.label, 'pt-BR'))

  return (
    <>
      <Flex gap={8} wrap align="center" style={{ marginBottom: 12 }}>
        <Input
          allowClear
          aria-label="Buscar na memória"
          placeholder="Buscar fato, sinônimo ou arquivo"
          prefix={<Search {...ICON} />}
          value={query}
          onChange={(event) => set({ query: event.target.value })}
          style={{ flex: '1 1 220px', maxWidth: wide ? 320 : 'none' }}
        />
        <Select<number | 'all'>
          aria-label="Projeto"
          value={project ?? FOR_ALL}
          onChange={(value) => set({ project: value === FOR_ALL ? null : value })}
          popupMatchSelectWidth={false}
          style={{ width: wide ? 190 : '100%' }}
          options={[
            { value: 'all', label: 'Qualquer projeto' },
            { value: FOR_ALL, label: 'Só os que valem para todos' },
            ...projectOptions
          ]}
        />
        <Select<MemoryFilters['kind']>
          aria-label="Tipo"
          value={kind}
          onChange={(value) => set({ kind: value })}
          style={{ width: wide ? 150 : 'calc(50% - 4px)' }}
          options={[
            { value: 'all', label: 'Todos os tipos' },
            ...MEMORY_KINDS.map((value) => ({ value, label: KIND_META[value].plural }))
          ]}
        />
        <Select<MemoryFilters['situation']>
          aria-label="Situação"
          value={situation}
          onChange={(value) => set({ situation: value })}
          style={{ width: wide ? 160 : 'calc(50% - 4px)' }}
          options={SITUATIONS}
        />
        <div style={{ flex: 1 }} />
        {table && (
          <Segmented<'cards' | 'tabela'>
            aria-label="Visualização"
            value={view}
            onChange={setView}
            options={[
              {
                value: 'cards',
                icon: <LayoutGrid {...ICON} />,
                label: screens.lg ? 'Cards' : <span className="sr-only">Cards</span>,
                title: 'Cards'
              },
              {
                value: 'tabela',
                icon: <Table2 {...ICON} />,
                label: screens.lg ? 'Tabela' : <span className="sr-only">Tabela</span>,
                title: 'Tabela'
              }
            ]}
          />
        )}
        <Button
          type="primary"
          icon={<Plus {...ICON} />}
          onClick={create}
          style={{ width: wide ? 'auto' : '100%' }}
        >
          Novo fato
        </Button>
      </Flex>
      {toCheck > 0 && situation !== 'conferir' && (
        <Alert
          type="warning"
          showIcon
          icon={<FileClock size={16} strokeWidth={1.75} aria-hidden />}
          style={{ marginBottom: 12 }}
          title={plural(toCheck, 'fato cita arquivo que mudou', 'fatos citam arquivos que mudaram')}
          action={
            <Button size="small" onClick={() => set({ situation: 'conferir' })}>
              Conferir
            </Button>
          }
        />
      )}
      {rows.length === 0 ? (
        <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description="Nenhum fato com esses filtros.">
          <Button onClick={clear}>Limpar filtros</Button>
        </Empty>
      ) : (
        <MemoryList groups={groupFacts(rows)} view={view} {...list} />
      )}
    </>
  )
}
