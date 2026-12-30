import type { ReactNode } from 'react'
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@carbon/react'

/** A Carbon table with a header row, horizontal scrolling and an empty state. */
export function SimpleTable({
  headers,
  label,
  isEmpty = false,
  empty = '暂无数据',
  size = 'md',
  children,
}: {
  headers: ReactNode[]
  /** Accessible name of the table. */
  label: string
  isEmpty?: boolean
  empty?: ReactNode
  size?: 'xs' | 'sm' | 'md' | 'lg'
  children: ReactNode
}) {
  return (
    <div className="vl-table-wrap">
      <Table size={size} aria-label={label}>
        <TableHead>
          <TableRow>
            {headers.map((h, i) => (
              <TableHeader key={i}>{h}</TableHeader>
            ))}
          </TableRow>
        </TableHead>
        <TableBody>
          {isEmpty ? (
            <TableRow>
              <TableCell colSpan={headers.length}>
                <div className="vl-empty">{empty}</div>
              </TableCell>
            </TableRow>
          ) : (
            children
          )}
        </TableBody>
      </Table>
    </div>
  )
}
