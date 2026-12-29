import { Button, Tooltip } from 'antd'
import { Upload } from 'lucide-react'
import type { UsePackages } from '@renderer/hooks/usePackages'
import { ExportPackageModal } from './ExportPackageModal'
import { ImportPackageModal } from './ImportPackageModal'

export function PackageModals({ packages }: { packages: UsePackages }): React.JSX.Element {
  return (
    <>
      <ExportPackageModal {...packages} />
      <ImportPackageModal {...packages} />
    </>
  )
}

export function ImportPackageButton({
  packages,
  compact = false
}: {
  packages: UsePackages
  compact?: boolean
}): React.JSX.Element {
  return (
    <Tooltip title={compact ? 'Importar pacote' : null}>
      <Button
        icon={<Upload size={14} strokeWidth={1.75} aria-hidden />}
        aria-label="Importar pacote"
        onClick={() => void packages.startImport()}
      >
        {compact ? null : 'Importar'}
      </Button>
    </Tooltip>
  )
}
