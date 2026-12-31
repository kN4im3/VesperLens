import { useNavigate, useParams } from 'react-router-dom'
import { Tab, TabList, Tabs } from '@carbon/react'
import { Ledger } from '@/components/assets/Ledger'
import { Monitoring, type MonitorView } from '@/components/assets/Monitoring'

const VIEWS = [
  { id: '', label: '资产台账' },
  { id: 'monitors', label: '监控任务' },
  { id: 'alerts', label: '告警' },
  { id: 'channels', label: '通知渠道' },
]

export function AssetsPage() {
  const navigate = useNavigate()
  const { view = '' } = useParams()
  const index = Math.max(
    0,
    VIEWS.findIndex((v) => v.id === view)
  )

  return (
    <div className="vl-page vl-assets">
      <h1 className="vl-title">资产</h1>
      <Tabs
        selectedIndex={index}
        onChange={({ selectedIndex }) => navigate(`/assets/${VIEWS[selectedIndex].id}`.replace(/\/$/, ''))}
      >
        <TabList aria-label="资产视图">
          {VIEWS.map((v) => (
            <Tab key={v.label}>{v.label}</Tab>
          ))}
        </TabList>
      </Tabs>
      {index === 0 ? <Ledger /> : <Monitoring view={VIEWS[index].id as MonitorView} />}
    </div>
  )
}
