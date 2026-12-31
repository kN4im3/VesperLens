import { Link } from 'react-router-dom'
import { Accordion, AccordionItem, Button, Tag } from '@carbon/react'
import { Renew } from '@carbon/icons-react'
import { engineName } from '@/components/common/ProviderTag'
import { percentages } from '@/components/dashboard/format'
import { toast } from '@/lib/toast'
import { formatDateTime } from '@/lib/utils'
import type { DashboardStats, QuotaInfo } from '@/types'

interface Props {
  quotas?: QuotaInfo[]
  quotasFailed: boolean
  refreshing: boolean
  refresh: () => Promise<{ isError: boolean }>
  stats?: DashboardStats
  statsFailed: boolean
}

// The colour follows the engine, not its rank, so it does not change when another engine overtakes it.
const FILLS: Record<string, string> = {
  quake: 'vl-dash-fill-live',
  zoomeye: 'vl-dash-fill-cached',
  fofa: 'vl-dash-fill-third',
}

export function EngineUsage({ quotas, quotasFailed, refreshing, refresh, stats, statsFailed }: Props) {
  // The share is of queries in the server's seven-day window, cached and failed ones included, so it
  // says nothing about upstream calls or credits. A query sent to several engines counts once for
  // each, so the shares have their own denominator rather than the query count.
  const rows = [...(stats?.engine_breakdown ?? [])].filter((r) => r.value > 0).sort((a, b) => b.value - a.value)
  const shares = percentages(rows.map((r) => r.value))
  const items = rows.map((r, i) => {
    const provider = r.name.toLowerCase()
    return { key: provider, name: engineName(provider), value: r.value, pct: shares[i], fill: FILLS[provider] ?? 'vl-dash-fill-other' }
  })

  return (
    <section className="vl-dash-panel" aria-labelledby="dash-engines">
      <div className="vl-dash-head">
        <h2 id="dash-engines" className="vl-heading">
          引擎用量
        </h2>
        <Button
          kind="ghost"
          size="sm"
          renderIcon={Renew}
          disabled={refreshing}
          onClick={() =>
            refresh().then((r) => (r.isError ? toast.error('配额刷新失败') : toast.success('已刷新平台配额')))
          }
        >
          {refreshing ? '刷新中...' : '刷新'}
        </Button>
      </div>

      {quotas?.length ? (
        <Accordion>
          {quotas.map((q) => (
            <AccordionItem key={q.provider} title={<QuotaTitle q={q} />}>
              <QuotaDetail q={q} />
            </AccordionItem>
          ))}
        </Accordion>
      ) : (
        <div className="vl-dash-empty">{quotasFailed ? '引擎配额加载失败' : quotas ? '没有配置引擎' : '加载中…'}</div>
      )}

      <div className="vl-dash-share">
        <h3 className="vl-dash-support">近 7 日查询占比</h3>
        {items.length ? (
          <>
            <p className="vl-dash-support">多引擎查询时每个引擎各计一次，含缓存命中和失败的查询。</p>
            <div className="vl-dash-bar" aria-hidden="true">
              {items.map((item) => (
                <span key={item.key} className={item.fill} style={{ flexGrow: item.value }} />
              ))}
            </div>
            <ul className="vl-dash-shares">
              {items.map((item) => (
                <li key={item.key}>
                  <i className={`vl-dash-swatch ${item.fill}`} aria-hidden="true" />
                  <span className="vl-dash-title vl-dash-grow">{item.name}</span>
                  <span className="vl-dash-support">{item.value.toLocaleString()} 次</span>
                  <span className="vl-dash-share-pct">{item.pct}%</span>
                </li>
              ))}
            </ul>
          </>
        ) : (
          <div className="vl-dash-support">
            {stats ? '近 7 日暂无查询记录' : statsFailed ? '占比数据加载失败' : '加载中…'}
          </div>
        )}
      </div>

      <div className="vl-dash-foot">
        <Link to="/records/credits" className="cds--link">
          积分流水
        </Link>
        <Link to="/settings/providers" className="cds--link">
          引擎配置
        </Link>
      </div>
    </section>
  )
}

function QuotaTitle({ q }: { q: QuotaInfo }) {
  return (
    <span className="vl-dash-quota">
      <span className="vl-dash-title vl-dash-grow">{q.display_name}</span>
      {!q.enabled ? (
        <Tag type="warm-gray" size="sm">已关闭</Tag>
      ) : q.connected ? (
        <span className="vl-dash-balance">{q.remaining_credits.toLocaleString()}</span>
      ) : (
        <Tag type={q.configured ? 'red' : 'gray'} size="sm">{q.configured ? '异常' : '未配置'}</Tag>
      )}
    </span>
  )
}

function QuotaDetail({ q }: { q: QuotaInfo }) {
  const n = (v: number) => (q.connected ? v.toLocaleString() : '-')
  const rows: [string, string][] = [
    ['平台账号', q.username || '-'],
    ['会员等级', q.plan || '-'],
    ['总可用积分', n(q.remaining_credits)],
    ['到期时间', q.expire_date || '-'],
    ['月度 / 常规', n(q.monthly_credits)],
    ['永久 / 扩展', n(q.persistent_credits)],
  ]
  return (
    <div>
      <dl className="m-0 grid grid-cols-2 gap-2">
        {rows.map(([label, value]) => (
          <div key={label} className="min-w-0">
            <dt className="vl-dash-support">{label}</dt>
            <dd className="m-0 truncate tabular-nums" title={value}>
              {value}
            </dd>
          </div>
        ))}
      </dl>
      {/* upstream error text can be one long unbroken string */}
      <div className="vl-dash-support mt-2 break-all">状态：{q.message || '-'}</div>
      <div className="vl-dash-support">更新：{formatDateTime(q.checked_at)}</div>
    </div>
  )
}
