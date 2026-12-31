import { useNavigate, useParams } from 'react-router-dom'
import { Tab, TabList, Tabs } from '@carbon/react'
import { CreditLedger } from '@/components/records/CreditLedger'
import { Exports } from '@/components/records/Exports'
import { History } from '@/components/records/History'
import { Saved } from '@/components/records/Saved'

const TABS = [
  { id: 'exports', label: '导出任务' },
  { id: 'history', label: '查询历史' },
  { id: 'saved', label: '收藏语法' },
  { id: 'credits', label: '积分流水' },
]

export function RecordsPage() {
  const navigate = useNavigate()
  const { tab = 'exports' } = useParams()
  const index = Math.max(
    0,
    TABS.findIndex((t) => t.id === tab)
  )
  const current = TABS[index].id

  return (
    <div className="vl-page vl-console">
      <h1 className="vl-title">记录</h1>
      <Tabs
        selectedIndex={index}
        onChange={({ selectedIndex }) => navigate(`/records/${TABS[selectedIndex].id}`)}
      >
        <TabList aria-label="记录类型">
          {TABS.map((t) => (
            <Tab key={t.id}>{t.label}</Tab>
          ))}
        </TabList>
      </Tabs>

      {current === 'exports' && <Exports />}
      {current === 'history' && <History />}
      {current === 'saved' && <Saved />}
      {current === 'credits' && <CreditLedger />}
    </div>
  )
}
