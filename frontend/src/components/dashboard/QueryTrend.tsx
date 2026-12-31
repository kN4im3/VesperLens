import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { ContentSwitcher, Switch } from '@carbon/react'
import { sevenDays, type TrendDay } from '@/components/dashboard/format'
import type { DashboardStats } from '@/types'

type Mode = 'daily' | 'total'

const END = 4
const compact = new Intl.NumberFormat('zh-CN', { notation: 'compact' })

/** A round step so that about three gridlines cover the largest value. */
function tickStep(max: number) {
  const raw = Math.max(max, 1) / 3
  const unit = 10 ** Math.floor(Math.log10(raw))
  const step = [1, 2, 5, 10].map((m) => m * unit).find((s) => s >= raw) ?? raw
  return Math.max(1, Math.ceil(step))
}

/** Running totals from the first day of the window; unknown from the first missing day on. */
function cumulate(days: TrendDay[]) {
  let sum: number | null = 0
  return days.map((d) => (sum = sum === null || !d.data ? null : sum + d.data.total))
}

export function QueryTrend({ stats, failed }: { stats?: DashboardStats; failed: boolean }) {
  const [mode, setMode] = useState<Mode>('daily')
  const [picked, setPicked] = useState<number | null>(null)
  const [size, setSize] = useState({ width: 0, height: 0 })
  const plot = useRef<HTMLDivElement>(null)
  // The size and width of a date label as drawn, which follow the reader's text size.
  const sample = useRef<SVGTextElement>(null)
  const [text, setText] = useState({ size: 12, date: 36 })
  const [, setFontsReady] = useState(false)

  const days = sevenDays(stats?.query_trend ?? [])
  const totals = cumulate(days)
  const values = days.map((d, i) => (mode === 'daily' ? (d.data?.total ?? null) : totals[i]))
  const latest = values.reduce<number>((found, v, i) => (v === null ? found : i), days.length - 1)
  const selected = picked !== null && picked < days.length ? picked : latest
  const day = days[selected]

  const hasDays = days.length > 0
  useLayoutEffect(() => {
    const element = plot.current
    if (!element) return
    const observer = new ResizeObserver(([entry]) =>
      setSize({ width: entry.contentRect.width, height: entry.contentRect.height })
    )
    observer.observe(element)
    return () => observer.disconnect()
  }, [hasDays])

  useEffect(() => {
    document.fonts?.ready.then(() => setFontsReady(true))
  }, [])
  useLayoutEffect(() => {
    const element = sample.current
    if (!element) return
    const next = {
      size: parseFloat(getComputedStyle(element).fontSize),
      date: Math.ceil(element.getComputedTextLength()),
    }
    setText((old) => (old.size === next.size && old.date === next.date ? old : next))
  })

  const step = tickStep(Math.max(...values.map((v) => v ?? 0), 0))
  const top = step * Math.max(1, Math.ceil(Math.max(...values.map((v) => v ?? 0), 0) / step))
  const ticks = Array.from({ length: Math.round(top / step) + 1 }, (_, i) => i * step)

  // Room for the widest y-axis label. If that would take over a third of the plot (large numbers in
  // large text), write the axis in 万 / 亿 instead.
  const room = (label: string) => Math.max(32, Math.ceil((label.length * text.size * 2) / 3) + 12)
  const short = room(top.toLocaleString()) > size.width * 0.35
  const tickLabel = (v: number) => (short ? compact.format(v) : v.toLocaleString())
  const axis = room(tickLabel(top))
  const foot = text.size > 16 ? text.size * 2 : 24 // room for the dates
  const head = text.size > 16 ? Math.ceil(text.size / 2) + 2 : 8
  const inner = Math.max(size.width - axis - END, 0)
  const column = days.length ? inner / days.length : 0
  const base = size.height - foot
  const y = (v: number) => base - (v / top) * (base - head)
  const x = (i: number) => axis + column * (i + 0.5)
  const bar = Math.min(24, column * 0.5)
  // Narrow plots cannot fit every date: keep every other one (fewer in large text), ending on the last.
  // The first and last dates can be wider than the room beside their day, so they move inwards to
  // stay whole, and the dates kept have to clear that shift as well.
  const shift = Math.max(0, text.date / 2 + 1 - (END + column / 2))
  const every = Math.max(column < 44 ? 2 : 1, column > 0 ? Math.ceil((text.date + 4 + shift) / column) : 1)
  const labelX = (i: number) => Math.min(Math.max(x(i), text.date / 2 + 1), size.width - text.date / 2 - 1)

  const describe = (i: number) => {
    const d = days[i]
    if (values[i] === null) return `${d.date}：无数据`
    const { total, live, cached } = d.data!
    if (mode === 'total') return `${days[0].date} 至 ${d.date}：累计 ${values[i]!.toLocaleString()} 次，当日 ${total.toLocaleString()} 次`
    return `${d.date}：${total.toLocaleString()} 次，实时 ${live.toLocaleString()}，缓存 ${cached.toLocaleString()}`
  }

  const move = (event: React.KeyboardEvent<HTMLButtonElement>, i: number) => {
    const next = event.key === 'ArrowLeft' ? i - 1 : event.key === 'ArrowRight' ? i + 1 : -1
    if (next < 0 || next >= days.length) return
    event.preventDefault()
    ;(event.currentTarget.parentElement?.children[next] as HTMLButtonElement | undefined)?.focus()
  }

  const line = values
    .map((v, i) => (v === null ? null : `${x(i)},${y(v)}`))
    .filter(Boolean)
    .join(' ')

  return (
    <section className="vl-dash-panel" aria-labelledby="dash-trend">
      <div className="vl-dash-head">
        <h2 id="dash-trend" className="vl-heading">
          近 7 日查询
        </h2>
        <div className="vl-dash-switch">
          <ContentSwitcher
            size="sm"
            selectedIndex={mode === 'daily' ? 0 : 1}
            onChange={({ name }: { name?: string | number }) => setMode(name as Mode)}
          >
            <Switch name="daily" text="每日" />
            <Switch name="total" text="累计" />
          </ContentSwitcher>
        </div>
      </div>

      {!hasDays ? (
        <div className="vl-dash-empty">{failed ? '查询趋势加载失败' : stats ? '没有趋势数据' : '加载中…'}</div>
      ) : (
        <div className="vl-dash-trend">
          <div className="vl-dash-readout">
            <span aria-live="polite">{describe(selected)}</span>
            {mode === 'daily' && (
              <span className="vl-dash-legend">
                <span>
                  <i className="vl-dash-swatch vl-dash-fill-live" /> 实时
                </span>
                <span>
                  <i className="vl-dash-swatch vl-dash-fill-cached" /> 缓存
                </span>
              </span>
            )}
          </div>

          <div ref={plot} className="vl-dash-plot">
            {size.width > 0 && (
              <svg width={size.width} height={size.height} aria-hidden="true">
                <text ref={sample} className="vl-dash-tick vl-dash-tick--picked" visibility="hidden">
                  00-00
                </text>
                <rect className="vl-dash-picked" x={axis + column * selected} y={head} width={column} height={base - head} />
                {ticks.map((t) => (
                  <g key={t}>
                    <line className="vl-dash-grid" x1={axis} x2={size.width} y1={y(t)} y2={y(t)} />
                    <text className="vl-dash-tick" x={axis - 8} y={y(t)} textAnchor="end" dominantBaseline="middle">
                      {tickLabel(t)}
                    </text>
                  </g>
                ))}

                {mode === 'daily' ? (
                  days.map((d, i) => {
                    if (!d.data) return null
                    const live = base - y(d.data.live)
                    const cached = base - y(d.data.cached)
                    const gap = live > 0 && cached > 0 ? 2 : 0
                    return (
                      <g key={d.date}>
                        <rect className="vl-dash-fill-live" x={x(i) - bar / 2} y={base - live} width={bar} height={live} />
                        <rect
                          className="vl-dash-fill-cached"
                          x={x(i) - bar / 2}
                          y={base - live - cached}
                          width={bar}
                          height={Math.max(cached - gap, 0)}
                        />
                      </g>
                    )
                  })
                ) : (
                  <g>
                    <polyline className="vl-dash-line" points={line} />
                    {values.map((v, i) =>
                      v === null ? null : (
                        <circle key={days[i].date} className="vl-dash-point" cx={x(i)} cy={y(v)} r={i === selected ? 5 : 4} />
                      )
                    )}
                  </g>
                )}

                {days.map((d, i) => (
                  <g key={d.date}>
                    {values[i] === null && (
                      <text className="vl-dash-tick" x={x(i)} y={base - 8} textAnchor="middle">
                        缺
                      </text>
                    )}
                    {((days.length - 1 - i) % every === 0 || i === selected) && (
                      <text
                        className={i === selected ? 'vl-dash-tick vl-dash-tick--picked' : 'vl-dash-tick'}
                        // near the selected date there is no room for its neighbours' labels
                        visibility={i !== selected && Math.abs(i - selected) < every ? 'hidden' : undefined}
                        x={labelX(i)}
                        y={size.height - 6}
                        textAnchor="middle"
                      >
                        {d.date}
                      </text>
                    )}
                  </g>
                ))}
              </svg>
            )}
            {/* One full-height target per day, for pointer, keyboard and touch alike. */}
            <div className="vl-dash-hits" style={{ insetInlineStart: axis, insetInlineEnd: END }}>
              {days.map((d, i) => (
                <button
                  key={d.date}
                  type="button"
                  aria-label={describe(i)}
                  aria-pressed={i === selected}
                  onClick={() => setPicked(i)}
                  onFocus={() => setPicked(i)}
                  onMouseEnter={() => setPicked(i)}
                  onKeyDown={(e) => move(e, i)}
                />
              ))}
            </div>
          </div>
        </div>
      )}
    </section>
  )
}
