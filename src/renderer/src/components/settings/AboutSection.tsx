import { useEffect, useState } from 'react'
import { Button, Descriptions, Flex, Typography, theme } from 'antd'
import { useBrandNoticeStore } from '@renderer/stores/brandNoticeStore'
import { BRAND_NAME, PamisLogo } from '@renderer/components/shell/PamisLogo'
import { SettingsCard } from './SettingsLayout'

const DOCS_URL = 'https://uesleinasch.github.io/pamis/'

export function AboutSection(): React.JSX.Element {
  const { token } = theme.useToken()
  const [version, setVersion] = useState('')
  const showBrandNotice = useBrandNoticeStore((s) => s.show)
  const runtime = window.electron.process.versions

  useEffect(() => {
    void window.api.appGetVersion().then(setVersion)
  }, [])

  const mono = { fontFamily: token.fontFamilyCode, fontVariantNumeric: 'tabular-nums' as const }
  const rows: [string, string][] = [
    [BRAND_NAME, version],
    ['Electron', runtime.electron ?? ''],
    ['Chromium', runtime.chrome ?? ''],
    ['Node', runtime.node ?? '']
  ]

  return (
    <Flex vertical gap={16}>
      <SettingsCard title="Aplicativo">
        <div style={{ padding: '14px 0' }}>
          <PamisLogo size={28} />
          <Typography.Text type="secondary" style={{ display: 'block', marginTop: 6 }}>
            Personal Action & Mind Inbox System
          </Typography.Text>
          <Button
            type="link"
            size="small"
            style={{ paddingInline: 0, marginTop: 4 }}
            onClick={showBrandNotice}
          >
            O que mudou com o nome novo
          </Button>
        </div>
      </SettingsCard>
      <SettingsCard title="Versões">
        <div style={{ padding: '12px 0' }}>
          <Descriptions
            column={1}
            size="small"
            items={[
              ...rows.map(([label, value]) => ({
                key: label,
                label,
                children: <span style={mono}>{value || '—'}</span>
              })),
              {
                key: 'docs',
                label: 'Documentação',
                children: (
                  <a
                    href={DOCS_URL}
                    onClick={(e) => {
                      e.preventDefault()
                      void window.api.appOpenExternal(DOCS_URL)
                    }}
                  >
                    uesleinasch.github.io/pamis
                  </a>
                )
              }
            ]}
          />
        </div>
      </SettingsCard>
    </Flex>
  )
}
