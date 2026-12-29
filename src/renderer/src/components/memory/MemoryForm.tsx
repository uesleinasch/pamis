import { Flex, Form, Input, Segmented, Select, Switch } from 'antd'
import { MEMORY_KINDS, MEMORY_TEXT_MAX, type MemoryKind } from '@shared/memory'
import type { Project } from '@shared/types'
import { ICON, KIND_META } from './memoryMeta'
import { problemsOf, type FactFields } from './memoryView'

const ALL_PROJECTS = 0
const SECRET = 'Parece ter uma senha ou um token. Tire esse trecho para salvar.'

interface MemoryFormProps {
  fields: FactFields
  /** Projeto que o fato já tinha: aparece na lista mesmo se não estiver ativo. */
  currentProject: number | null | undefined
  projects: Project[]
  rewritten: boolean
  orphan: boolean
  tried: boolean
  busy: boolean
  onChange: (fields: FactFields) => void
}

export function MemoryForm({
  fields,
  currentProject,
  projects,
  rewritten,
  orphan,
  tried,
  busy,
  onChange
}: MemoryFormProps): React.JSX.Element {
  const set = (patch: Partial<FactFields>): void => onChange({ ...fields, ...patch })
  const problems = problemsOf(fields, { tried, orphan, rewritten })
  const options = projects
    .filter((project) => project.status === 'active' || project.id === currentProject)
    .map((project) => ({ value: project.id, label: project.name }))
  if (currentProject && !options.some((option) => option.value === currentProject))
    options.push({ value: currentProject, label: `Projeto #${currentProject}` })

  return (
    <Form layout="vertical" requiredMark={false} disabled={busy}>
      <Form.Item
        label="Fato"
        htmlFor="mem-text"
        validateStatus={problems.text && 'error'}
        help={
          problems.text && (
            <span style={{ display: 'block', paddingInlineEnd: 80 }}>
              {problems.text === 'senha' ? SECRET : 'Escreva o fato.'}
            </span>
          )
        }
      >
        <Input.TextArea
          id="mem-text"
          autoFocus
          autoSize={{ minRows: 3, maxRows: 8 }}
          maxLength={MEMORY_TEXT_MAX}
          showCount
          value={fields.text}
          onChange={(event) => set({ text: event.target.value })}
          placeholder="Uma frase que valha para as próximas tarefas"
        />
      </Form.Item>
      {rewritten && (
        <Form.Item
          label="Por que mudou"
          htmlFor="mem-why"
          validateStatus={problems.why && 'error'}
          help={problems.why && SECRET}
        >
          <Input
            id="mem-why"
            value={fields.why}
            onChange={(event) => set({ why: event.target.value })}
            placeholder="Opcional"
          />
        </Form.Item>
      )}
      <Form.Item
        label="Também chamado de"
        htmlFor="mem-words"
        extra="Outras palavras para achar este fato."
        validateStatus={problems.words && 'error'}
        help={problems.words && SECRET}
      >
        <Select
          id="mem-words"
          mode="tags"
          open={false}
          suffix={null}
          tokenSeparators={[',']}
          value={fields.words}
          onChange={(words: string[]) =>
            set({ words: words.map((word) => word.trim()).filter(Boolean) })
          }
          placeholder="publicar, versão"
        />
      </Form.Item>
      <Form.Item label="Tipo" extra={KIND_META[fields.kind].hint}>
        <Segmented<MemoryKind>
          block
          aria-label="Tipo"
          value={fields.kind}
          onChange={(kind) => set({ kind })}
          options={MEMORY_KINDS.map((value) => {
            const { icon: Icon, label } = KIND_META[value]
            return { value, label, icon: <Icon {...ICON} /> }
          })}
        />
      </Form.Item>
      <Form.Item
        label="Vale para"
        htmlFor="mem-project"
        validateStatus={problems.project && 'error'}
        help={problems.project && 'Escolha onde o fato vale.'}
      >
        <Select
          id="mem-project"
          value={fields.project_id === null ? ALL_PROJECTS : fields.project_id}
          placeholder={orphan ? 'Projeto apagado' : 'Escolha um projeto ou todos'}
          onChange={(value: number) =>
            set(
              value === ALL_PROJECTS
                ? { project_id: null, folder: '', files: [] }
                : { project_id: value }
            )
          }
          options={[{ value: ALL_PROJECTS, label: 'Todos os projetos' }, ...options]}
        />
      </Form.Item>
      {typeof fields.project_id === 'number' && (
        <>
          <Form.Item label="Pasta" htmlFor="mem-folder" extra="Vazio vale para o projeto inteiro.">
            <Input
              id="mem-folder"
              value={fields.folder}
              onChange={(event) => set({ folder: event.target.value })}
              placeholder="src/main"
              style={{ fontFamily: 'var(--font-mono)' }}
            />
          </Form.Item>
          <Form.Item
            label="Arquivos"
            htmlFor="mem-files"
            extra="Se um deles mudar, o fato fica marcado para você conferir."
          >
            <Select
              id="mem-files"
              mode="tags"
              open={false}
              suffix={null}
              value={fields.files}
              onChange={(files: string[]) =>
                set({ files: files.map((path) => path.trim()).filter(Boolean) })
              }
              placeholder="src/main/index.ts"
            />
          </Form.Item>
        </>
      )}
      <Flex align="center" justify="space-between" gap={12}>
        <label htmlFor="mem-pin">Fixar no topo</label>
        <Switch id="mem-pin" checked={fields.pinned} onChange={(pinned) => set({ pinned })} />
      </Flex>
    </Form>
  )
}
