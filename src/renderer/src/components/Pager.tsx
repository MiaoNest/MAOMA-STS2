import { useEffect, useState } from 'react'
import { ChevronLeft, ChevronRight, Search } from 'lucide-react'

/** PC 宽屏展示更多页码：首尾各 2 个 + 当前页 ±2，中间用省略号折叠 */
function pageList(current: number, total: number): (number | 'gap')[] {
  if (total <= 9) return Array.from({ length: total }, (_unused, index) => index + 1)
  const pages: (number | 'gap')[] = [1, 2]
  const start = Math.max(3, current - 2)
  const end = Math.min(total - 2, current + 2)
  if (start > 3) pages.push('gap')
  for (let page = start; page <= end; page += 1) pages.push(page)
  if (end < total - 2) pages.push('gap')
  pages.push(total - 1, total)
  return pages
}

/** 底部分页器：大号圆角药丸 + 当前页反色填充 + 放大镜跳转输入 */
export function Pager({
  page,
  totalPages,
  onChange
}: {
  page: number
  totalPages: number
  onChange: (next: number) => void
}) {
  const [jumping, setJumping] = useState(false)
  const [draft, setDraft] = useState(String(page))

  useEffect(() => {
    setDraft(String(page))
  }, [page])

  if (totalPages <= 1) return null

  const commitJump = (): void => {
    const target = Number.parseInt(draft, 10)
    if (Number.isFinite(target) && target >= 1 && target <= totalPages && target !== page) {
      onChange(target)
    } else {
      setDraft(String(page))
    }
    setJumping(false)
  }

  return (
    <nav className="pager" aria-label="分页">
      <button
        type="button"
        className="pager-btn pager-arrow"
        disabled={page <= 1}
        onClick={() => onChange(page - 1)}
        aria-label="上一页"
      >
        <ChevronLeft size={18} />
      </button>
      {pageList(page, totalPages).map((item, index) =>
        item === 'gap' ? (
          <span key={`gap-${index}`} className="pager-gap" aria-hidden="true">⋯</span>
        ) : (
          <button
            key={item}
            type="button"
            className={`pager-btn ${item === page ? 'active' : ''}`}
            onClick={() => onChange(item)}
            aria-current={item === page ? 'page' : undefined}
          >
            {item}
          </button>
        )
      )}
      <button
        type="button"
        className="pager-btn pager-arrow"
        disabled={page >= totalPages}
        onClick={() => onChange(page + 1)}
        aria-label="下一页"
      >
        <ChevronRight size={18} />
      </button>
      {jumping ? (
        <span className="pager-jump">
          <input
            className="pager-input"
            type="number"
            min={1}
            max={totalPages}
            autoFocus
            value={draft}
            onChange={(event) => setDraft(event.target.value)}
            onBlur={commitJump}
            onKeyDown={(event) => {
              if (event.key === 'Enter') {
                event.preventDefault()
                commitJump()
              } else if (event.key === 'Escape') {
                setDraft(String(page))
                setJumping(false)
              }
            }}
            aria-label="跳转到页码"
          />
        </span>
      ) : (
        <button
          type="button"
          className="pager-btn pager-jump-btn"
          onClick={() => { setDraft(String(page)); setJumping(true) }}
          aria-label="跳转到页码"
          title="跳转到页码"
        >
          <Search size={18} />
        </button>
      )}
    </nav>
  )
}
