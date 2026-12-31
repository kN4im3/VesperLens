import { useEffect, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { ComposedModal, ModalBody, ModalHeader, Search } from '@carbon/react'
import { useAuthStore } from '@/store/authStore'
import { useUiStore } from '@/store/uiStore'
import { cn } from '@/lib/utils'
import { parseUnifiedSearchInput, hasStructuredValues, isRawSyntax } from '@/lib/queryParser'
import { DESTINATIONS } from '@/components/layout/nav'

interface Command {
  key: string
  label: string
  group: string
  run: () => void
}

interface Props {
  open: boolean
  /** `dismissed` when the reader backed out rather than picking something. */
  onClose: (dismissed?: boolean) => void
}

export function CommandPalette({ open, onClose }: Props) {
  const navigate = useNavigate()
  const role = useAuthStore((s) => s.user?.role)
  const openAi = useUiStore((s) => s.openAi)
  const [text, setText] = useState('')
  const [cursor, setCursor] = useState(0)

  useEffect(() => {
    if (open) {
      setText('')
      setCursor(0)
    }
  }, [open])

  const term = text.trim()
  const jumps: Command[] = DESTINATIONS.filter(
    (d) =>
      !(d.admin && role !== 'admin') &&
      !(d.write && role === 'viewer') &&
      (!term || `${d.group} ${d.label}`.toLowerCase().includes(term.toLowerCase()))
  ).map((d) => ({ key: d.to, group: d.group, label: d.label, run: () => navigate(d.to) }))
  const queries: Command[] = []
  if (term) {
    const structured = parseUnifiedSearchInput(term)
    const rawSyntax = isRawSyntax(term)
    if (rawSyntax || hasStructuredValues(structured)) {
      const query = rawSyntax ? term : JSON.stringify(structured)
      queries.push({
        key: 'search',
        group: '查询',
        label: `在测绘中查询 “${term}”`,
        run: () => navigate('/', { state: { query, provider: '' } }),
      })
    }
    queries.push({ key: 'ask', group: '查询', label: `问 AI 助手 “${term}”`, run: () => openAi(term) })
  }
  // A page name should jump there on Enter; anything else is something to look up.
  const commands = [...jumps, ...queries]
  const active = Math.min(cursor, Math.max(0, commands.length - 1))

  const choose = (command?: Command) => {
    if (!command) return
    onClose()
    command.run()
  }

  return (
    <ComposedModal
      open={open}
      size="sm"
      onClose={() => {
        onClose(true)
        return true
      }}
    >
      <ModalHeader title="跳转或查询" iconDescription="关闭" />
      <ModalBody>
        <Search
          id="command-input"
          size="lg"
          labelText="输入页面名称，或直接输入要查询的内容"
          placeholder="页面名称、域名、IP 或关键词"
          closeButtonLabelText="清空"
          data-modal-primary-focus
          value={text}
          onChange={(e) => {
            setText(e.target.value)
            setCursor(0)
          }}
          onKeyDown={(e: React.KeyboardEvent) => {
            // Carbon's search box keeps Escape to itself; with nothing left to clear it closes the dialog.
            if (e.key === 'Escape' && !text && !e.nativeEvent.isComposing) {
              onClose(true)
            } else if (e.key === 'ArrowDown') {
              e.preventDefault()
              setCursor(Math.min(active + 1, commands.length - 1))
            } else if (e.key === 'ArrowUp') {
              e.preventDefault()
              setCursor(Math.max(active - 1, 0))
            } else if (e.key === 'Enter' && !e.nativeEvent.isComposing) {
              e.preventDefault()
              choose(commands[active])
            }
          }}
        />
        <ul className="vl-commands">
          {commands.map((c, i) => (
            <li key={c.key}>
              <button
                type="button"
                className={cn('vl-navitem', i === active && 'vl-navitem--active')}
                onClick={() => choose(c)}
                ref={(el) => {
                  if (i === active) el?.scrollIntoView({ block: 'nearest' })
                }}
              >
                <span className="truncate">{c.label}</span>
                <span className="text-xs text-helper">{c.group}</span>
              </button>
            </li>
          ))}
        </ul>
      </ModalBody>
    </ComposedModal>
  )
}
