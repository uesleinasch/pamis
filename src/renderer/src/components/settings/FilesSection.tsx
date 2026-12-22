import { App, Switch } from 'antd'
import { updateWorkflowPrefs, useWorkflowPrefs } from '@renderer/lib/workflowPrefs'
import { errorMessage } from './settingsStatus'
import { SettingRow, SettingsCard } from './SettingsLayout'

export function FilesSection(): React.JSX.Element {
  const { message } = App.useApp()
  const { showFilesTab } = useWorkflowPrefs()

  const change = (on: boolean): void => {
    updateWorkflowPrefs({ showFilesTab: on }).then(
      () =>
        message.success(
          on ? 'A aba Arquivos voltou às tarefas.' : 'A aba Arquivos saiu das tarefas.'
        ),
      (error: unknown) => message.error(`Não foi possível salvar: ${errorMessage(error)}`)
    )
  }

  return (
    <SettingsCard title="Explorador de arquivos">
      <SettingRow
        title="Mostrar a aba Arquivos nas tarefas"
        description={
          showFilesTab
            ? 'A tarefa abre a pasta de trabalho dela na aba Arquivos: criar, renomear, excluir e ler Markdown e diagramas.'
            : 'A aba Arquivos não aparece. A aba Git continua na tarefa.'
        }
      >
        <Switch
          checked={showFilesTab}
          onChange={change}
          aria-label="Mostrar a aba Arquivos nas tarefas"
        />
      </SettingRow>
    </SettingsCard>
  )
}
