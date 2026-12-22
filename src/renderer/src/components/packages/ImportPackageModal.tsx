import { useId } from 'react'
import { Alert, Button, Checkbox, Collapse, Flex, Modal, Segmented, Typography, theme } from 'antd'
import { CalendarClock, Copy, FolderOpen, Info, ShieldAlert, Upload } from 'lucide-react'
import type { ImportChoice, ImportPreview, ImportPreviewItem } from '@shared/packageTypes'
import type { ImportFlow, UsePackages } from '@renderer/hooks/usePackages'
import { Section } from '@renderer/components/shell/SectionHeader'
import { KIND_ICON } from './packageIcons'
import {
  PackageBody,
  PackageErrorAlert,
  PackageItems,
  PackageLoading,
  PackageNotices,
  PackageRoot
} from './PackageParts'
import {
  KIND_TEXT,
  besidesRoot,
  capitalize,
  failureView,
  groupNotices,
  importSummary,
  joinNames,
  packageCounts,
  permissionRequests,
  permissionTitle,
  scheduleNotice,
  type PermissionRequests
} from './packageView'

const ICON = { size: 14, strokeWidth: 1.75, 'aria-hidden': true } as const
const OPEN_TOOLS_UP_TO = 3

const CHOICES: { value: ImportChoice; label: string }[] = [
  { value: 'usar', label: 'Usar o que já existe' },
  { value: 'criar', label: 'Criar outro' }
]

export function ImportPackageModal(packages: UsePackages): React.JSX.Element {
  const { importing, startImport, runImport, closeImport } = packages
  const running = importing?.busy === 'importing'
  const preview = importing?.preview
  const error = importing?.error ?? null
  const stuck = !!error && !failureView(error.stage, error.failure.reason).keepsPreview
  const requests = importing && preview ? permissionRequests(preview, importing.choices) : null

  return (
    <Modal
      open={!!importing}
      onCancel={closeImport}
      title="Importar pacote"
      width={640}
      style={{ top: 48 }}
      closable={{ disabled: running }}
      mask={{ closable: false }}
      keyboard={!running}
      footer={
        <Flex justify="end" gap={8} wrap="wrap">
          <Button disabled={running} onClick={closeImport}>
            {stuck ? 'Fechar' : 'Cancelar'}
          </Button>
          {stuck ? (
            <Button
              type="primary"
              icon={<FolderOpen {...ICON} />}
              onClick={() => void startImport()}
            >
              Escolher arquivo…
            </Button>
          ) : (
            <Button
              type="primary"
              icon={<Upload {...ICON} />}
              loading={running}
              disabled={!preview}
              onClick={() => void runImport()}
            >
              {running
                ? 'Importando…'
                : requests && importing?.keep
                  ? 'Importar com permissões'
                  : 'Importar'}
            </Button>
          )}
        </Flex>
      }
    >
      {importing?.busy === 'opening' && (
        <PackageLoading text="Escolha o arquivo do pacote. A prévia aparece aqui." />
      )}
      {stuck && error && <PackageErrorAlert error={error} />}
      {importing && preview && (
        <PackageBody label="Prévia do pacote" preview={preview} error={error}>
          {(titleRef) => (
            <>
              <PackageRoot
                item={preview.root}
                summary={importSummary(preview)}
                titleRef={titleRef}
              />
              {requests && (
                <Permissions
                  requests={requests}
                  keep={importing.keep}
                  disabled={running}
                  onKeep={packages.setKeep}
                />
              )}
              <PreviewContent
                preview={preview}
                flow={importing}
                disabled={running}
                onChoose={packages.choose}
              />
            </>
          )}
        </PackageBody>
      )}
    </Modal>
  )
}

function Permissions({
  requests,
  keep,
  disabled,
  onKeep
}: {
  requests: PermissionRequests
  keep: boolean
  disabled: boolean
  onKeep: (keep: boolean) => void
}): React.JSX.Element {
  const hintId = useId()
  const { fullAccess, tools } = requests
  const rules = (
    <ul className="ct-pkg-tools" aria-label="Ferramentas que o pacote pede">
      {tools.map(({ item, rules }) => (
        <li key={item.ref}>
          <span style={{ fontWeight: 500 }}>{item.name}</span>
          <span className="ct-wf-mono">{rules.join(', ')}</span>
        </li>
      ))}
    </ul>
  )
  return (
    <Alert
      type="warning"
      showIcon
      icon={<ShieldAlert size={16} strokeWidth={1.75} aria-hidden />}
      title={permissionTitle(requests)}
      description={
        <Flex vertical gap={10} style={{ minWidth: 0, overflowWrap: 'anywhere' }}>
          {fullAccess.length > 0 && (
            <div>
              <span style={{ fontWeight: 500 }}>{joinNames(fullAccess.map((i) => i.name))}</span>{' '}
              {fullAccess.length === 1 ? 'roda' : 'rodam'} sem limite: os agentes alteram e apagam
              arquivos e rodam comandos, sem perguntar.
            </div>
          )}
          {tools.length > OPEN_TOOLS_UP_TO ? (
            <Collapse
              ghost
              size="small"
              items={[
                {
                  key: 'tools',
                  label: `Ver as ferramentas de ${packageCounts(tools.map((t) => t.item))}`,
                  children: rules,
                  styles: { header: { padding: 0 }, body: { padding: '8px 0 0' } }
                }
              ]}
            />
          ) : (
            tools.length > 0 && rules
          )}
          <div>
            <Checkbox
              checked={keep}
              disabled={disabled}
              onChange={(e) => onKeep(e.target.checked)}
              aria-describedby={hintId}
            >
              Manter estas permissões
            </Checkbox>
            <div id={hintId} style={{ fontSize: 12, paddingInlineStart: 24 }}>
              {keep
                ? 'Tudo entra com as permissões acima. Siga só se você confia em quem fez o pacote.'
                : 'Desmarcado, tudo entra restrito e você libera depois o que precisar.'}
            </div>
          </div>
        </Flex>
      }
    />
  )
}

function PreviewContent({
  preview,
  flow: { choices },
  disabled,
  onChoose
}: {
  preview: ImportPreview
  flow: ImportFlow
  disabled: boolean
  onChoose: UsePackages['choose']
}): React.JSX.Element {
  const repeated = preview.items.filter((i) => i.match)
  const fresh = besidesRoot(preview.root, preview.items).filter((i) => !i.match)
  const reusesAgent = repeated.some((i) => i.kind === 'agent' && choices[i.ref] === 'usar')
  const schedule = scheduleNotice(preview)
  return (
    <>
      {repeated.length > 0 && (
        <Section icon={Copy} title="Nomes que você já tem" extra={repeated.length}>
          <Typography.Text type="secondary" style={{ fontSize: 13 }}>
            O que é seu não muda. “Criar outro” põe o novo ao lado, com outro nome.
            {reusesAgent &&
              preview.items.some((i) => i.kind === 'skill') &&
              ' Ao usar um agente seu, as skills que só ele usava no pacote não entram.'}
          </Typography.Text>
          <ul className="ct-pkg-repeat" aria-label="Nomes que você já tem">
            {repeated.map((item) => (
              <RepeatedItem
                key={item.ref}
                item={item}
                choice={choices[item.ref]}
                disabled={disabled}
                onChoose={(choice) => onChoose(item.ref, choice)}
              />
            ))}
          </ul>
        </Section>
      )}
      <PackageNotices
        rows={[
          ...(schedule ? [{ ...schedule, icon: CalendarClock }] : []),
          ...groupNotices(preview.notices, preview.items).map((group) => ({ ...group, icon: Info }))
        ]}
      />
      {fresh.length > 0 && (
        <h3 className="ct-pkg-sub">
          {repeated.length ? 'O que entra como novo' : 'O que entra junto'}
        </h3>
      )}
      <PackageItems items={fresh} />
    </>
  )
}

function RepeatedItem({
  item,
  choice,
  disabled,
  onChoose
}: {
  item: ImportPreviewItem
  choice: ImportChoice
  disabled: boolean
  onChoose: (choice: ImportChoice) => void
}): React.JSX.Element {
  const { token } = theme.useToken()
  const Icon = KIND_ICON[item.kind]
  const yours = item.kind === 'skill' ? 'sua' : 'seu'
  const comparison = item.match?.same
    ? `igual ${item.kind === 'skill' ? 'à' : 'ao'} ${yours}`
    : `diferente ${item.kind === 'skill' ? 'da' : 'do'} ${yours}`
  return (
    <li>
      <Icon size={16} strokeWidth={1.75} aria-hidden color={token.colorTextTertiary} />
      <div style={{ minWidth: 0 }}>
        <Typography.Text
          ellipsis={{ tooltip: item.name }}
          style={{ display: 'block', minWidth: 0, fontWeight: 500 }}
        >
          {item.name}
        </Typography.Text>
        <Typography.Text type="secondary" style={{ fontSize: 12 }}>
          {capitalize(KIND_TEXT[item.kind].one)} · {comparison}
        </Typography.Text>
      </div>
      <Segmented<ImportChoice>
        size="small"
        name={`pacote-${item.ref}`}
        aria-label={`O que fazer com ${item.name}`}
        disabled={disabled}
        value={choice}
        onChange={onChoose}
        options={CHOICES}
      />
    </li>
  )
}
