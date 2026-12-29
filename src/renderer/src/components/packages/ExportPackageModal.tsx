import { Alert, Button, Flex, Modal, Typography } from 'antd'
import { Download, RotateCcw, TriangleAlert } from 'lucide-react'
import type { PackageKind } from '@shared/packageTypes'
import type { UsePackages } from '@renderer/hooks/usePackages'
import {
  PackageBody,
  PackageErrorAlert,
  PackageItems,
  PackageLoading,
  PackageNotices,
  PackageRoot
} from './PackageParts'
import { KIND_TEXT, besidesRoot, exportSummary, failureView, groupNotices } from './packageView'

const ICON = { size: 14, strokeWidth: 1.75, 'aria-hidden': true } as const

const WHOLE_TEXT = 'Instruções, prompts e textos das skills vão no arquivo como estão escritos.'
const REVIEW_TEXT: Record<PackageKind, string> = {
  team: WHOLE_TEXT,
  workflow: WHOLE_TEXT,
  agent: 'As instruções do agente e o texto das skills vão no arquivo como estão escritos.',
  skill: 'O texto da skill vai no arquivo como está escrito.'
}

export function ExportPackageModal({
  exporting,
  startExport,
  saveFile,
  closeExport
}: UsePackages): React.JSX.Element {
  const busy = exporting?.busy
  const saving = busy === 'saving'
  const preview = exporting?.preview
  const kind = exporting?.target.kind ?? 'team'
  const error = exporting?.error ?? null
  const failed = error && failureView(error.stage, error.failure.reason, kind)
  const stuck = !!failed && !failed.keepsPreview
  const others = preview ? besidesRoot(preview.root, preview.items) : []

  return (
    <Modal
      open={!!exporting}
      onCancel={closeExport}
      title={`Exportar ${KIND_TEXT[kind].one}`}
      width={600}
      style={{ top: 48 }}
      closable={{ disabled: saving }}
      mask={{ closable: !saving }}
      keyboard={!saving}
      footer={
        <Flex justify="end" gap={8} wrap="wrap">
          <Button disabled={saving} onClick={closeExport}>
            {stuck ? 'Fechar' : 'Cancelar'}
          </Button>
          {exporting && failed?.retry && (
            <Button
              type="primary"
              icon={<RotateCcw {...ICON} />}
              onClick={() => void startExport(exporting.target)}
            >
              Tentar de novo
            </Button>
          )}
          {!stuck && (
            <Button
              type="primary"
              icon={<Download {...ICON} />}
              loading={saving}
              disabled={!preview}
              onClick={() => void saveFile()}
            >
              {saving ? 'Salvando…' : 'Salvar arquivo…'}
            </Button>
          )}
        </Flex>
      }
    >
      {busy === 'loading' && <PackageLoading text="Juntando o que vai no arquivo…" />}
      {stuck && error && <PackageErrorAlert error={error} kind={kind} />}
      {preview && (
        <PackageBody label="O que vai no arquivo" preview={preview} error={error}>
          {(titleRef) => (
            <>
              <PackageRoot
                item={preview.root}
                summary={exportSummary(preview)}
                titleRef={titleRef}
              />
              <Alert
                type="warning"
                showIcon
                icon={<TriangleAlert size={16} strokeWidth={1.75} aria-hidden />}
                title="Revise o texto antes de publicar"
                description={`${REVIEW_TEXT[kind]} Procure senhas, nomes de clientes e caminhos do seu computador.`}
              />
              <PackageNotices
                rows={groupNotices(preview.notices, preview.items).map((group) => ({
                  ...group,
                  icon: TriangleAlert,
                  warning: true
                }))}
              />
              {others.length > 0 && (
                <div>
                  <h3 className="ct-pkg-sub">O que vai junto</h3>
                  {(kind === 'team' || kind === 'workflow') && (
                    <Typography.Text type="secondary" style={{ fontSize: 12 }}>
                      Não vão: pasta de trabalho, projeto, execuções e o que você liberou em “Sempre
                      permitir”.
                    </Typography.Text>
                  )}
                </div>
              )}
              <PackageItems items={others} notices={preview.notices} />
            </>
          )}
        </PackageBody>
      )}
    </Modal>
  )
}
