import { useCallback, useEffect, useRef, useState } from 'react'
import { useLocation, useNavigate } from 'react-router-dom'
import { Button, ContentSwitcher, Switch, Tab, TabList, TabPanel, TabPanels, Tabs } from '@carbon/react'
import { Add, RecentlyViewed, ToolKit } from '@carbon/icons-react'
import { useAuthStore } from '@/store/authStore'
import { QueryWorkspace, type IncomingQuery } from '@/components/search/QueryWorkspace'
import { BatchPanel } from '@/components/search/BatchPanel'
import { ToolboxContent } from '@/components/search/ToolboxContent'
import { HistoryDrawer } from '@/components/search/HistoryDrawer'
import { SidePanel } from '@/components/common/SidePanel'

type Mode = 'single' | 'batch'

interface QueryTab {
  id: number
  title: string
  mode: Mode
  incoming: IncomingQuery | null
  /** Has run or is about to run something, so a query from elsewhere should not overwrite it. */
  used: boolean
}

const blankTab = (id: number): QueryTab => ({ id, title: '新查询', mode: 'single', incoming: null, used: false })

/**
 * The query workspace: several queries side by side, each with its own conditions, results and selection.
 * The shell keeps this page mounted once opened, so the tabs survive a visit to another section.
 */
export function SearchPage() {
  const location = useLocation()
  const navigate = useNavigate()
  const canWrite = useAuthStore((s) => s.user?.role !== 'viewer')
  const [tabs, setTabs] = useState<QueryTab[]>([blankTab(1)])
  const [activeId, setActiveId] = useState(1)
  const [historyOpen, setHistoryOpen] = useState(false)
  const [toolsOpen, setToolsOpen] = useState(false)
  const nextId = useRef(2)
  const nonce = useRef(0)
  const handledKey = useRef('')

  const activeIndex = Math.max(
    0,
    tabs.findIndex((t) => t.id === activeId)
  )
  const active = tabs[activeIndex]

  const patchTab = (id: number, patch: Partial<QueryTab>) =>
    setTabs((list) => list.map((t) => (t.id === id ? { ...t, ...patch } : t)))

  const addTab = (seed?: Partial<QueryTab>) => {
    const id = nextId.current++
    setTabs((list) => [...list, { ...blankTab(id), ...seed }])
    setActiveId(id)
  }

  const closeTab = (index: number) => {
    if (tabs.length === 1) return
    const rest = tabs.filter((_, i) => i !== index)
    if (tabs[index].id === activeId) setActiveId(rest[Math.min(index, rest.length - 1)].id)
    setTabs(rest)
  }

  const onPage = location.pathname === '/'
  useEffect(() => {
    if (!onPage) {
      setHistoryOpen(false)
      setToolsOpen(false)
    }
  }, [onPage])

  // Use the current tab while it is still blank, otherwise open another one.
  const runQuery = useCallback(
    (query: string, provider: string) => {
      const incoming = { nonce: ++nonce.current, query, provider }
      if (!active.used && active.mode === 'single') {
        patchTab(active.id, { incoming, used: true })
      } else {
        addTab({ incoming, used: true })
      }
    },
    [active]
  )

  // History, bookmarks, ICP records and links arrive as router state or URL parameters.
  useEffect(() => {
    if (location.pathname !== '/' || handledKey.current === location.key) return
    handledKey.current = location.key
    const state = location.state as { query?: string; provider?: string } | null
    const params = new URLSearchParams(location.search)
    if (params.get('mode') === 'batch' && canWrite) {
      if (active.mode !== 'batch') {
        if (!active.used) patchTab(active.id, { mode: 'batch', title: '批量查询', used: true })
        else addTab({ mode: 'batch', title: '批量查询', used: true })
      }
    }
    if (params.get('tools')) setToolsOpen(true)
    if (state?.query) runQuery(state.query, state.provider || '')
    if (location.search || state) navigate('/', { replace: true, state: null })
  }, [location, navigate, active, canWrite, runQuery])

  return (
    <div className="vl-page" hidden={location.pathname !== '/'}>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h1 className="vl-title">测绘</h1>
        <div className="flex flex-wrap items-center gap-2">
          {canWrite && (
            <div className="w-40">
              <ContentSwitcher
                size="sm"
                selectedIndex={active.mode === 'single' ? 0 : 1}
                onChange={({ name }: { name?: string | number }) => patchTab(active.id, { mode: name as Mode })}
              >
                <Switch name="single" text="单条" />
                <Switch name="batch" text="批量" />
              </ContentSwitcher>
            </div>
          )}
          <Button kind="ghost" size="sm" renderIcon={RecentlyViewed} onClick={() => setHistoryOpen(true)}>
            历史与收藏
          </Button>
          <Button kind="ghost" size="sm" renderIcon={ToolKit} onClick={() => setToolsOpen(true)}>
            工具
          </Button>
        </div>
      </div>

      <Tabs
        selectedIndex={activeIndex}
        onChange={({ selectedIndex }) => setActiveId(tabs[selectedIndex]?.id ?? activeId)}
        dismissable={tabs.length > 1}
        onTabCloseRequest={closeTab}
      >
        <div className="vl-query-tabs">
          <TabList aria-label="查询标签" contained>
            {tabs.map((t) => (
              <Tab key={t.id} title={t.title}>
                {t.title}
              </Tab>
            ))}
          </TabList>
          <Button
            kind="ghost"
            size="md"
            hasIconOnly
            renderIcon={Add}
            iconDescription="新建查询标签"
            tooltipPosition="left"
            onClick={() => addTab()}
          />
        </div>
        <TabPanels>
          {tabs.map((t) => (
            <TabPanel key={t.id} className="!px-0 !pb-0">
              {/* Both modes stay mounted so switching back and forth loses nothing. */}
              <div hidden={t.mode !== 'single'}>
                <QueryWorkspace
                  incoming={t.incoming}
                  onTitle={(title) => patchTab(t.id, { title: title || '新查询', used: true })}
                  onOpenQuery={(query, provider) => {
                    addTab({ incoming: { nonce: ++nonce.current, query, provider }, used: true })
                  }}
                />
              </div>
              {canWrite && (
                <div hidden={t.mode !== 'batch'}>
                  <BatchPanel />
                </div>
              )}
            </TabPanel>
          ))}
        </TabPanels>
      </Tabs>

      <HistoryDrawer open={historyOpen} onClose={() => setHistoryOpen(false)} onRun={runQuery} />

      <SidePanel open={toolsOpen} onClose={() => setToolsOpen(false)} title="测绘工具" label="测绘" wide>
        <ToolboxContent
          onRun={(query, provider) => {
            setToolsOpen(false)
            runQuery(query, provider)
          }}
        />
      </SidePanel>
    </div>
  )
}
