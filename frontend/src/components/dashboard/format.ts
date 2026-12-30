const pad = (n: number) => String(n).padStart(2, '0')

/** A short timestamp for list rows: the year is only shown when it is not the current one. */
export function shortDateTime(input?: string | null): string {
  if (!input) return '-'
  const d = new Date(input)
  if (Number.isNaN(d.getTime())) return input
  const day = `${pad(d.getMonth() + 1)}-${pad(d.getDate())}`
  const time = `${pad(d.getHours())}:${pad(d.getMinutes())}`
  return d.getFullYear() === new Date().getFullYear() ? `${day} ${time}` : `${d.getFullYear()}-${day} ${time}`
}

export interface TrendDay {
  date: string
  /** null: the server sent nothing for this day, which is not the same as zero queries. */
  data: { total: number; live: number; cached: number } | null
}

/** The seven days that end on the newest date the server reported ("MM-DD"), gaps kept as missing. */
export function sevenDays(trend: { date: string; total: number; live: number; cached: number }[]): TrendDay[] {
  const last = trend[trend.length - 1]?.date
  const match = last?.match(/^(\d{2})-(\d{2})$/)
  if (!match) return trend.map((d) => ({ date: d.date, data: d }))
  const year = new Date().getFullYear()
  return Array.from({ length: 7 }, (_, i) => {
    const d = new Date(year, Number(match[1]) - 1, Number(match[2]) - (6 - i))
    const date = `${pad(d.getMonth() + 1)}-${pad(d.getDate())}`
    const row = trend.find((t) => t.date === date)
    return { date, data: row && Number.isFinite(row.total) ? row : null }
  })
}

/** Whole percentages that add up to exactly 100 (largest remainder). */
export function percentages(values: number[]): number[] {
  const total = values.reduce((a, b) => a + b, 0)
  if (total <= 0) return values.map(() => 0)
  const exact = values.map((v) => (v * 100) / total)
  const result = exact.map(Math.floor)
  const order = exact.map((v, i) => [v - result[i], i] as const).sort((a, b) => b[0] - a[0])
  for (let k = 0, rest = 100 - result.reduce((a, b) => a + b, 0); k < rest; k++) result[order[k][1]]++
  return result
}
