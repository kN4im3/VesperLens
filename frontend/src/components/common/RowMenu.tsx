import { useRef, useState } from 'react'
import { OverflowMenu, OverflowMenuItem } from '@carbon/react'

export interface MenuAction {
  text: string
  onClick: () => void
  /** destructive: set apart, red, and asked about before it is done */
  danger?: boolean
}

export function RowMenu({ label = '更多操作', actions }: { label?: string; actions: MenuAction[] }) {
  const box = useRef<HTMLDivElement>(null)
  const [up, setUp] = useState(false)
  // Carbon never turns this menu round by itself: open it upwards when there is no room below
  const place = () => {
    const below = window.innerHeight - (box.current?.getBoundingClientRect().bottom ?? 0)
    setUp(below < actions.length * 44 + 8)
  }
  return (
    <div ref={box} className="shrink-0" onClickCapture={place}>
      <OverflowMenu size="md" flipped direction={up ? 'top' : 'bottom'} align="top-end" aria-label={label} iconDescription={label} menuOptionsClass="vl-more-menu">
        {actions.map((a, i) => (
          <OverflowMenuItem
            key={a.text}
            itemText={a.text}
            isDelete={a.danger}
            hasDivider={a.danger && i > 0}
            onClick={() => {
              // The item is gone once the menu shuts, so a dialog it opens could not give the focus
              // back to it. Put the focus on the menu's own button first.
              box.current?.querySelector('button')?.focus()
              a.onClick()
            }}
          />
        ))}
      </OverflowMenu>
    </div>
  )
}
