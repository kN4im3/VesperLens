import { Pagination } from '@carbon/react'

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
  // Without a page-size handler the only choice is the current one.
  const sizes = onPageSizeChange
    ? Array.from(new Set([...pageSizeOptions, safeSize])).sort((a, b) => a - b)
    : [safeSize]

  return (
    <Pagination
      page={current}
      pageSize={safeSize}
      pageSizes={sizes}
      totalItems={total}
      disabled={disabled}
      size="md"
      backwardText="上一页"
      forwardText="下一页"
      itemsPerPageText="每页条数"
      itemRangeText={(min: number, max: number, all: number) =>
        `第 ${min.toLocaleString()}–${max.toLocaleString()} 条，共 ${all.toLocaleString()} 条`
      }
      pageRangeText={(_: number, pages: number) => `共 ${pages.toLocaleString()} 页`}
      pageNumberText="页码"
      // Deep result sets would render tens of thousands of <option>s in the page picker.
      pagesUnknown={totalPages > 1000}
      pageText={(p: number) => `第 ${p.toLocaleString()} 页`}
      isLastPage={current >= totalPages}
      onChange={({ page: nextPage, pageSize: nextSize }: { page: number; pageSize: number }) => {
        if (nextSize !== safeSize) onPageSizeChange?.(nextSize)
        else if (nextPage !== current) onPageChange(nextPage)
      }}
    />
  )
}
