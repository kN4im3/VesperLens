import { ChevronLeft, ChevronRight } from 'lucide-react'
import { Button } from '@/components/ui/button'

function buildPageNumbers(current: number, totalPages: number): (number | '...')[] {
  if (totalPages <= 7) {
    return Array.from({ length: totalPages }, (_, i) => i + 1)
  }
  const pages: (number | '...')[] = [1]
  const start = Math.max(2, current - 1)
  const end = Math.min(totalPages - 1, current + 1)
  if (start > 2) pages.push('...')
  for (let i = start; i <= end; i++) pages.push(i)
  if (end < totalPages - 1) pages.push('...')
  pages.push(totalPages)
  return pages
}

export interface PaginationBarProps {
  page: number
  pageSize: number
  total: number
  onPageChange: (page: number) => void
  onPageSizeChange?: (pageSize: number) => void
  pageSizeOptions?: number[]
  disabled?: boolean
}

export function PaginationBar({
  page,
  pageSize,
  total,
  onPageChange,
  onPageSizeChange,
  pageSizeOptions = [10, 20, 50, 100],
  disabled = false,
}: PaginationBarProps) {
  if (total <= 0) return null

  const safeSize = pageSize > 0 ? pageSize : 20
  const totalPages = Math.max(1, Math.ceil(total / safeSize))
  const current = Math.min(Math.max(1, page), totalPages)
  const pageNumbers = buildPageNumbers(current, totalPages)

  return (
    <div className="flex flex-wrap items-center justify-between gap-3 border-t px-4 py-2.5 text-xs text-muted-foreground">
      <div className="flex flex-wrap items-center gap-3">
        <span>
          第 <strong className="font-semibold tabular-nums text-foreground">{current}</strong> /{' '}
          <span className="tabular-nums">{totalPages}</span> 页 · 共{' '}
          <strong className="font-semibold tabular-nums text-foreground">
            {total.toLocaleString()}
          </strong>{' '}
          条
        </span>

        {onPageSizeChange && (
          <div className="flex items-center gap-1.5">
            <span>每页</span>
            <select
              value={safeSize}
              disabled={disabled}
              onChange={(e) => onPageSizeChange(Number(e.target.value))}
              className="h-7 rounded-md border bg-background px-2 text-xs font-mono text-foreground"
            >
              {pageSizeOptions.map((opt) => (
                <option key={opt} value={opt}>
                  {opt}
                </option>
              ))}
            </select>
            <span>条</span>
          </div>
        )}
      </div>

      <div className="flex flex-wrap items-center gap-1">
        <Button
          variant="outline"
          size="sm"
          className="h-7 px-2 text-xs"
          disabled={disabled || current <= 1}
          onClick={() => onPageChange(current - 1)}
        >
          <ChevronLeft className="h-3.5 w-3.5" /> 上一页
        </Button>

        {pageNumbers.map((num, idx) =>
          num === '...' ? (
            <span key={`ellipsis-${idx}`} className="px-1.5 text-muted-foreground">
              …
            </span>
          ) : (
            <Button
              key={num}
              variant={num === current ? 'default' : 'outline'}
              size="sm"
              className="h-7 min-w-7 px-2 font-mono text-xs tabular-nums"
              disabled={disabled}
              onClick={() => onPageChange(num)}
            >
              {num}
            </Button>
          )
        )}

        <Button
          variant="outline"
          size="sm"
          className="h-7 px-2 text-xs"
          disabled={disabled || current >= totalPages}
          onClick={() => onPageChange(current + 1)}
        >
          下一页 <ChevronRight className="h-3.5 w-3.5" />
        </Button>
      </div>
    </div>
  )
}
