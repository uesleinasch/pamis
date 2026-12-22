import { App, Drawer, Grid, Layout, theme } from 'antd'
import { useEffect, useState } from 'react'
import { Outlet, useLocation, useNavigate } from 'react-router-dom'
import { TerminalPanel } from '@renderer/components/terminal/TerminalPanel'
import { NewTaskModal } from '@renderer/components/tasks/NewTaskModal'
import { usePersistedState } from '@renderer/hooks/usePersistedState'
import { useBrandNoticeStore } from '@renderer/stores/brandNoticeStore'
import { useMcpRegistrationStore } from '@renderer/stores/mcpRegistrationStore'
import { BrandNoticeModal, type BrandNoticeMcp } from './BrandNoticeModal'
import { BRAND_NOTICE_KEY, hasStoredPrefs } from './brandNotice'
import { CommandPalette } from './CommandPalette'
import { RegionBoundary } from './RegionBoundary'
import { SimulatedCrash } from './SimulatedCrash'
import { ShellHeader } from './ShellHeader'
import { SiderNav } from './SiderNav'
import { StatusBar } from './StatusBar'
import { screenTitle } from './navigation'
import { regionResetKey } from './regionError'
import { useShellEvents } from './useShellEvents'

const { Sider, Header, Content } = Layout

export const SIDER_WIDTH = 232
export const SIDER_COLLAPSED_WIDTH = 64

export function AppShell(): React.JSX.Element {
  const location = useLocation()
  const navigate = useNavigate()
  const { message } = App.useApp()
  const { token } = theme.useToken()
  const [collapsed, setCollapsed] = usePersistedState('ticktask:siderCollapsed', false)
  const [drawerOpen, setDrawerOpen] = useState(false)
  const [brandNoticeSeen, setBrandNoticeSeen] = usePersistedState(BRAND_NOTICE_KEY, false)
  const brandNotice = useBrandNoticeStore()
  const mcpRegistration = useMcpRegistrationStore()
  const screens = Grid.useBreakpoint()
  const drawerMode = screens.md === false
  const forceCollapsed = screens.lg === false
  useShellEvents()

  useEffect(() => {
    if (!drawerMode) setDrawerOpen(false)
  }, [drawerMode])

  const showBrandNotice = brandNotice.show
  useEffect(() => {
    if (brandNoticeSeen) return
    let usedBefore: Promise<boolean>
    try {
      usedBefore = hasStoredPrefs(window.localStorage)
        ? Promise.resolve(true)
        : window.api.listTasks({ status: 'all', limit: 1 }).then((tasks) => tasks.length > 0)
    } catch {
      usedBefore = Promise.resolve(false)
    }
    void usedBefore
      .catch(() => false)
      .then((used) => (used ? showBrandNotice() : setBrandNoticeSeen(true)))
  }, [brandNoticeSeen, setBrandNoticeSeen, showBrandNotice])

  const checkMcpRegistration = mcpRegistration.check
  useEffect(() => {
    if (brandNotice.open) void checkMcpRegistration()
  }, [brandNotice.open, checkMcpRegistration])

  const closeBrandNotice = (): void => {
    brandNotice.hide()
    setBrandNoticeSeen(true)
  }
  const mcpState = mcpRegistration.state
  const brandNoticeMcp: BrandNoticeMcp | undefined =
    mcpState === 'desconhecido' || mcpState === 'nenhum'
      ? undefined
      : {
          state: mcpState,
          migrate: () =>
            void mcpRegistration.migrate().then((ok) => {
              if (ok) message.success('Claude Code migrado para pamis')
            }),
          openMcpSettings: () => {
            closeBrandNotice()
            void navigate('/settings?section=mcp')
          }
        }

  return (
    <Layout hasSider data-popup-root className="ct-shell" style={{ height: '100vh' }}>
      {drawerMode ? (
        <Drawer
          placement="left"
          size={SIDER_WIDTH}
          open={drawerOpen}
          onClose={() => setDrawerOpen(false)}
          closable={false}
          styles={{ body: { padding: 0 } }}
        >
          <RegionBoundary region="navegação">
            <SiderNav collapsed={false} onNavigate={() => setDrawerOpen(false)} />
          </RegionBoundary>
        </Drawer>
      ) : (
        <Sider
          width={SIDER_WIDTH}
          collapsedWidth={SIDER_COLLAPSED_WIDTH}
          collapsible
          collapsed={forceCollapsed || collapsed}
          trigger={null}
          theme="light"
          style={{ borderInlineEnd: `1px solid ${token.colorBorderSecondary}` }}
        >
          <RegionBoundary region="navegação">
            <SiderNav
              collapsed={forceCollapsed || collapsed}
              onToggleCollapsed={forceCollapsed ? undefined : () => setCollapsed(!collapsed)}
            />
          </RegionBoundary>
        </Sider>
      )}
      <Layout style={{ minWidth: 0 }}>
        <Header
          style={{ borderBottom: `1px solid ${token.colorBorderSecondary}`, lineHeight: 'normal' }}
        >
          <RegionBoundary region="barra superior">
            <ShellHeader onOpenMenu={drawerMode ? () => setDrawerOpen(true) : undefined} />
          </RegionBoundary>
        </Header>
        {/* lido pelos testes de UI: a troca de rota é uma transição e a tela antiga segue na DOM até ela terminar */}
        <Content
          style={{ minHeight: 0, overflow: 'hidden' }}
          data-route={location.pathname + location.search}
        >
          <RegionBoundary
            region={screenTitle(location.pathname)}
            resetKeys={[regionResetKey(location.pathname, location.search)]}
          >
            {import.meta.env.DEV && <SimulatedCrash />}
            <Outlet />
          </RegionBoundary>
        </Content>
        <RegionBoundary region="painel do terminal">
          <TerminalPanel />
        </RegionBoundary>
        <StatusBar />
      </Layout>
      <CommandPalette />
      <RegionBoundary region="nova tarefa">
        <NewTaskModal />
      </RegionBoundary>
      <BrandNoticeModal open={brandNotice.open} onClose={closeBrandNotice} mcp={brandNoticeMcp} />
    </Layout>
  )
}
