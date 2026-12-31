import type { ReactNode } from 'react'
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@carbon/react'
import { useWidth } from '@/hooks/useWidth'

export interface Column<T> {
  key: string
  header: string
  /** Width in the table; columns without one share what is left. */
  width?: string
  /** In the narrow list: the row's heading, a line of its own, or a line under its header. */
  place: 'title' | 'plain' | 'labelled'
  cell: (row: T, narrow: boolean) => ReactNode
}

/** A table where there is room for its columns, and one block per row where there is not. */
export function DataList<T>({
  label,
  rows,
  rowKey,
  columns,
  buttons,
  menu,
  actionsWidth = '4.5rem',
  wideAt = 48,
}: {
  /** Accessible name of the table or list. */
  label: string
  rows: T[]
  rowKey: (row: T) => number
  columns: Column<T>[]
  /** Actions spelled out: in the actions column, or at the foot of a narrow row. */
  buttons?: (row: T) => ReactNode
  /** The row's menu: in the actions column, or beside a narrow row's heading. */
  menu?: (row: T) => ReactNode
  actionsWidth?: string
  /** rem of room the columns need */
  wideAt?: number
}) {
  const [ref, width] = useWidth<HTMLDivElement>()
  const actions = Boolean(buttons || menu)
  const title = columns.find((c) => c.place === 'title')

  return (
    <div ref={ref} className="vl-data">
      {width === 0 ? null : width >= wideAt ? (
        <Table size="md" aria-label={label}>
          <colgroup>
            {columns.map((c) => (
              <col key={c.key} style={c.width ? { width: c.width } : undefined} />
            ))}
            {actions && <col style={{ width: actionsWidth }} />}
          </colgroup>
          <TableHead>
            <TableRow>
              {columns.map((c) => (
                <TableHeader key={c.key}>{c.header}</TableHeader>
              ))}
              {actions && <TableHeader>操作</TableHeader>}
            </TableRow>
          </TableHead>
          <TableBody>
            {rows.map((row) => (
              <TableRow key={rowKey(row)}>
                {columns.map((c) => (
                  <TableCell key={c.key}>{c.cell(row, false)}</TableCell>
                ))}
                {actions && (
                  <TableCell>
                    <div className="vl-data-actions">
                      {buttons?.(row)}
                      {menu?.(row)}
                    </div>
                  </TableCell>
                )}
              </TableRow>
            ))}
          </TableBody>
        </Table>
      ) : (
        <ul className="vl-records" aria-label={label}>
          {rows.map((row) => (
            <li key={rowKey(row)} className="vl-record">
              <div className="vl-record-head">
                <div className="vl-record-title">{title?.cell(row, true)}</div>
                {menu?.(row)}
              </div>
              {columns.map((c) => {
                if (c.place === 'title') return null
                const content = c.cell(row, true)
                if (!content) return null
                return c.place === 'labelled' ? (
                  <div key={c.key} className="vl-record-field">
                    <span className="vl-stat-label">{c.header}</span>
                    <div className="min-w-0">{content}</div>
                  </div>
                ) : (
                  <div key={c.key}>{content}</div>
                )
              })}
              {buttons && <div className="vl-record-buttons">{buttons(row)}</div>}
            </li>
          ))}
        </ul>
      )}
    </div>
  )
}
