import { useEffect, useRef, useState } from 'react'
import { App } from 'antd'
import { useNavigate } from 'react-router-dom'
import type {
  ExportPreview,
  ImportChoice,
  ImportPreview,
  PackageFailure,
  PackageRef,
  PackageResult,
  PackageTarget
} from '@shared/packageTypes'
import { errorMessage } from '@renderer/components/settings/settingsStatus'
import {
  chooseItem,
  defaultChoices,
  failureView,
  importInput,
  successText,
  type ImportDecision,
  type PackageStage
} from '@renderer/components/packages/packageView'

const NOTICE_SECONDS = 6

export interface StageFailure {
  stage: PackageStage
  failure: PackageFailure
}

export interface ExportFlow {
  target: PackageTarget
  busy: 'loading' | 'saving' | null
  preview: ExportPreview | null
  error: StageFailure | null
}

export interface ImportFlow extends ImportDecision {
  busy: 'opening' | 'importing' | null
  preview: ImportPreview | null
  error: StageFailure | null
}

export interface UsePackages {
  exporting: ExportFlow | null
  startExport: (target: PackageTarget) => Promise<void>
  saveThenExport: (target: PackageTarget, save: () => Promise<boolean>) => Promise<void>
  saveFile: () => Promise<void>
  closeExport: () => void
  importing: ImportFlow | null
  startImport: () => Promise<void>
  choose: (ref: PackageRef, choice: ImportChoice) => void
  setKeep: (keep: boolean) => void
  runImport: () => Promise<void>
  closeImport: () => void
}

const settled = <T,>(request: Promise<PackageResult<T>>): Promise<PackageResult<T>> =>
  request.catch((error: unknown) => {
    console.error('Falha no pacote:', error)
    return { ok: false, reason: 'io', message: errorMessage(error) }
  })

export function usePackages(): UsePackages {
  const { message } = App.useApp()
  const navigate = useNavigate()
  const [exporting, setExporting] = useState<ExportFlow | null>(null)
  const [importing, setImporting] = useState<ImportFlow | null>(null)
  // Resposta de um pedido que a pessoa já fechou, ou que outro substituiu, não mexe na tela.
  const turn = useRef({ export: 0, import: 0 })
  useEffect(() => {
    const turns = turn.current
    return () => {
      turns.export++
      turns.import++
    }
  }, [])

  const startExport = async (target: PackageTarget): Promise<void> => {
    const mine = ++turn.current.export
    const flow: ExportFlow = { target, busy: 'loading', preview: null, error: null }
    setExporting(flow)
    const result = await settled(window.api.previewPackage(target))
    if (mine !== turn.current.export) return
    setExporting({
      ...flow,
      busy: null,
      ...(result.ok
        ? { preview: result.data }
        : { error: { stage: 'preview', failure: result } as const })
    })
  }

  const saveThenExport: UsePackages['saveThenExport'] = async (target, save) => {
    const mine = turn.current.export
    const saved = await save()
    if (mine !== turn.current.export) return
    if (saved) await startExport(target)
    else message.warning('Não exportei: há mudança sem salvar nesta tela. Confira e tente de novo.')
  }

  const closeExport = (): void => {
    turn.current.export++
    setExporting(null)
  }

  const saveFile = async (): Promise<void> => {
    if (!exporting?.preview || exporting.busy) return
    const mine = ++turn.current.export
    const { target, preview } = exporting
    setExporting({ target, preview, busy: 'saving', error: null })
    const result = await settled(window.api.exportPackage(target))
    if (result.ok && result.data)
      message.success({
        duration: NOTICE_SECONDS,
        content: (
          <span style={{ overflowWrap: 'anywhere' }}>
            Arquivo salvo em <span className="ct-wf-mono">{result.data.path}</span>
          </span>
        )
      })
    if (mine !== turn.current.export) return
    if (result.ok) return setExporting(result.data ? null : { ...exporting, error: null })
    const { keepsPreview } = failureView('save', result.reason)
    setExporting({
      target,
      preview: keepsPreview ? preview : null,
      busy: null,
      error: { stage: 'save', failure: result }
    })
  }

  const startImport = async (): Promise<void> => {
    const mine = ++turn.current.import
    const flow: ImportFlow = {
      busy: 'opening',
      preview: null,
      error: null,
      choices: {},
      keep: false
    }
    setImporting(flow)
    const result = await settled(window.api.openPackage())
    if (mine !== turn.current.import) return
    if (!result.ok)
      return setImporting({ ...flow, busy: null, error: { stage: 'open', failure: result } })
    const preview = result.data
    setImporting(
      preview && { ...flow, busy: null, preview, choices: defaultChoices(preview.items) }
    )
  }

  const closeImport = (): void => {
    turn.current.import++
    setImporting(null)
  }

  const choose = (ref: PackageRef, choice: ImportChoice): void =>
    setImporting((flow) =>
      flow?.preview ? { ...flow, ...chooseItem(flow.preview, flow, ref, choice) } : flow
    )

  const setKeep = (keep: boolean): void => setImporting((flow) => flow && { ...flow, keep })

  const runImport = async (): Promise<void> => {
    if (!importing?.preview || importing.busy) return
    const mine = ++turn.current.import
    const { preview } = importing
    setImporting({ ...importing, busy: 'importing', error: null })
    const result = await settled(window.api.importPackage(importInput(preview, importing)))
    const mounted = mine === turn.current.import
    if (!result.ok) {
      if (!mounted) return
      const { keepsPreview } = failureView('import', result.reason)
      return setImporting({
        ...importing,
        preview: keepsPreview ? preview : null,
        error: { stage: 'import', failure: result }
      })
    }
    const { root, created } = result.data
    message.open({
      type: created[root.kind] ? 'success' : 'info',
      duration: NOTICE_SECONDS,
      content: (
        <span style={{ overflowWrap: 'anywhere' }}>{successText(preview.root, result.data)}</span>
      )
    })
    if (!mounted) return
    setImporting(null)
    void navigate(root.route)
  }

  return {
    exporting,
    startExport,
    saveThenExport,
    saveFile,
    closeExport,
    importing,
    startImport,
    choose,
    setKeep,
    runImport,
    closeImport
  }
}
