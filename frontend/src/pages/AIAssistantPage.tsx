import { Fragment, useEffect, useMemo, useRef, useState } from 'react'
import { Link, useLocation, useNavigate } from 'react-router-dom'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import {
  Button,
  CodeSnippet,
  ContentSwitcher,
  InlineLoading,
  InlineNotification,
  Select,
  SelectItem,
  Switch,
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
  Tag,
  TextArea,
  Tile,
} from '@carbon/react'
import {
  Add,
  ChevronDown,
  ChevronRight,
  Launch,
  Send,
  SidePanelOpen,
  Tools,
  TrashCan,
} from '@carbon/icons-react'
import { toast } from '@/lib/toast'
import { api } from '@/lib/api'
import { cn, formatRelativeTime } from '@/lib/utils'
import { useAuthStore } from '@/store/authStore'
import { useSyncedEngineSelection } from '@/components/common/EngineSelector'
import { AssetDetailSheet } from '@/components/search/AssetDetailSheet'
import type { AIMessage, AIToolTrace, Asset } from '@/types'
import { ProviderTag } from '@/components/common/ProviderTag'
import { SidePanel } from '@/components/common/SidePanel'

const STARTER_PROMPTS = [
  '查中国境内 443 端口运行 Nginx 且标题包含管理后台的资产',
  '查看当前已启用的测绘引擎状态以及近 7 天积分消耗情况',
  '查询企业清单中已录入的企业与 ICP 备案概况',
  '帮我生成查询 example.com 旗下 Web 管理后台的三引擎测绘语法',
]

function renderInlineFormatted(text: string, keyPrefix: string) {
  const parts = text.split(/(\*\*[^*]+\*\*|`[^`]+`)/g)
  return parts.map((part, idx) => {
    const key = `${keyPrefix}-${idx}`
    if (part.startsWith('**') && part.endsWith('**') && part.length > 4) {
      return (
        <strong key={key} className="font-semibold">
          {part.slice(2, -2)}
        </strong>
      )
    }
    if (part.startsWith('`') && part.endsWith('`') && part.length > 2) {
      return (
        <code key={key} className="vl-inline-code">
          {part.slice(1, -1)}
        </code>
      )
    }
    return <Fragment key={key}>{part}</Fragment>
  })
}

function SafeMarkdownContent({ content }: { content: string }) {
  const blocks = useMemo(() => {
    const result: { type: 'text' | 'code'; lang?: string; body: string }[] = []
    const regex = /```([a-zA-Z0-9_-]*)\n?([\s\S]*?)```/g
    let lastIdx = 0
    let match: RegExpExecArray | null
    while ((match = regex.exec(content)) !== null) {
      if (match.index > lastIdx) {
        result.push({ type: 'text', body: content.slice(lastIdx, match.index) })
      }
      result.push({
        type: 'code',
        lang: match[1] || 'text',
        body: match[2].replace(/\n$/, ''),
      })
      lastIdx = regex.lastIndex
    }
    if (lastIdx < content.length) {
      result.push({ type: 'text', body: content.slice(lastIdx) })
    }
    return result
  }, [content])

  return (
    <div className="space-y-2 text-sm leading-relaxed break-words">
      {blocks.map((block, bIdx) => {
        if (block.type === 'code') {
          return (
            <div key={bIdx}>
              <div className="vl-stat-label font-mono">{block.lang || 'text'}</div>
              <CodeSnippet
                type="multi"
                minCollapsedNumberOfRows={1}
                wrapText
                copyText={block.body}
                onClick={() => toast.success('已复制代码')}
                aria-label="复制代码"
                feedback="已复制"
                showMoreText="展开"
                showLessText="收起"
              >
                {block.body}
              </CodeSnippet>
            </div>
          )
        }

        const lines = block.body.split('\n')
        return (
          <div key={bIdx} className="space-y-1">
            {lines.map((line, lIdx) => {
              const trimmed = line.trim()
              if (!trimmed) return <div key={lIdx} className="h-1" />
              if (trimmed.startsWith('### ')) {
                return (
                  <div key={lIdx} className="pt-1 font-semibold">
                    {renderInlineFormatted(trimmed.slice(4), `${bIdx}-${lIdx}`)}
                  </div>
                )
              }
              if (trimmed.startsWith('## ') || trimmed.startsWith('# ')) {
                const heading = trimmed.replace(/^#+\s+/, '')
                return (
                  <div key={lIdx} className="pt-1 text-base font-semibold">
                    {renderInlineFormatted(heading, `${bIdx}-${lIdx}`)}
                  </div>
                )
              }
              if (/^[-*•]\s+/.test(trimmed)) {
                return (
                  <div key={lIdx} className="flex items-start gap-2 pl-1">
                    <span className="vl-bullet" />
                    <span className="flex-1">
                      {renderInlineFormatted(trimmed.replace(/^[-*•]\s+/, ''), `${bIdx}-${lIdx}`)}
                    </span>
                  </div>
                )
              }
              if (/^\d+\.\s+/.test(trimmed)) {
                const numMatch = trimmed.match(/^(\d+\.)\s+(.*)$/)
                return (
                  <div key={lIdx} className="flex items-start gap-1.5 pl-1">
                    <span className="shrink-0 font-mono text-secondary">
                      {numMatch?.[1]}
                    </span>
                    <span className="flex-1">
                      {renderInlineFormatted(numMatch?.[2] || trimmed, `${bIdx}-${lIdx}`)}
                    </span>
                  </div>
                )
              }
              return (
                <p key={lIdx}>{renderInlineFormatted(line, `${bIdx}-${lIdx}`)}</p>
              )
            })}
          </div>
        )
      })}
    </div>
  )
}

function ToolTraceList({ traces }: { traces: AIToolTrace[] }) {
  const [expanded, setExpanded] = useState(false)
  if (traces.length === 0) return null

  return (
    <div className="vl-trace mb-3">
      <button
        type="button"
        className="vl-list-button flex w-full items-center justify-between gap-2"
        aria-expanded={expanded}
        onClick={() => setExpanded((v) => !v)}
      >
        <span className="flex items-center gap-2 text-xs text-secondary">
          <Tools size={16} />
          已调用 {traces.length} 项工具
        </span>
        {expanded ? <ChevronDown size={16} /> : <ChevronRight size={16} />}
      </button>

      <div className="flex flex-wrap gap-1 px-3 pb-2">
        {traces.map((t, i) => (
          <Tag
            key={i}
            size="sm"
            type={t.status === 'error' ? 'red' : t.status === 'fallback' ? 'warm-gray' : t.from_cache ? 'outline' : 'blue'}
            title={t.summary}
          >
            {t.label}
            {typeof t.count === 'number' && t.count > 0 ? ` · ${t.count} 条` : ''}
            {t.status === 'ok' && t.name === 'search_assets' ? ` · ${t.from_cache ? '缓存' : '实时'}` : ''}
            {typeof t.duration_ms === 'number' && t.duration_ms > 0 ? ` (${t.duration_ms}ms)` : ''}
          </Tag>
        ))}
      </div>

      {expanded && (
        <div className="px-3 pb-2 text-xs text-secondary">
          {traces.map((t, i) => (
            <div key={i} className="flex items-start gap-2">
              <span className="shrink-0 font-mono">{t.name}:</span>
              <span className="break-all">{t.summary}</span>
            </div>
          ))}
        </div>
      )}
    </div>
  )
}

export function AIAssistantPage() {
  const navigate = useNavigate()
  const location = useLocation()
  const qc = useQueryClient()
  const user = useAuthStore((s) => s.user)
  const isAdmin = user?.role === 'admin'

  const { selected: selectedProviders, enabledIds } = useSyncedEngineSelection()

  const { data: llmProviders = [] } = useQuery({
    queryKey: ['llm-providers'],
    queryFn: api.listLLMProviders,
  })
  const enabledLLMs = useMemo(
    () => llmProviders.filter((p) => p.enabled),
    [llmProviders]
  )

  const { data: conversations = [] } = useQuery({
    queryKey: ['ai-conversations', user?.id],
    queryFn: api.listAIConversations,
    enabled: Boolean(user?.id),
  })

  const [selectedLLMId, setSelectedLLMId] = useState<number | undefined>(undefined)
  const [mode, setMode] = useState<'agent' | 'syntax'>('agent')
  const [activeConvId, setActiveConvId] = useState<number | null>(null)
  const [messages, setMessages] = useState<AIMessage[]>([])
  const [input, setInput] = useState('')
  const [historyDrawerOpen, setHistoryDrawerOpen] = useState(false)
  const [detailAsset, setDetailAsset] = useState<Asset | null>(null)
  const endRef = useRef<HTMLDivElement | null>(null)
  const sessionNonceRef = useRef(0)
  // Optimistic (not yet confirmed by the server) user messages get negative ids so they can't clash with real ones.
  const tempIdRef = useRef(0)
  const activeConvIdRef = useRef<number | null>(null)
  const currentUserIdRef = useRef<number | undefined>(user?.id)
  currentUserIdRef.current = user?.id

  // Reset visible chat state when authenticated user changes
  useEffect(() => {
    sessionNonceRef.current += 1
    activeConvIdRef.current = null
    setActiveConvId(null)
    setMessages([])
    setInput('')
  }, [user?.id])

  // Pick default enabled LLM once loaded
  useEffect(() => {
    if (enabledLLMs.length === 0) {
      setSelectedLLMId(undefined)
      return
    }
    if (!selectedLLMId || !enabledLLMs.some((m) => m.id === selectedLLMId)) {
      const def = enabledLLMs.find((m) => m.is_default) || enabledLLMs[0]
      setSelectedLLMId(def.id)
    }
  }, [enabledLLMs, selectedLLMId])

  // Prefill prompt when arriving from SearchPage
  useEffect(() => {
    const st = location.state as { prompt?: string } | null
    if (st?.prompt) {
      setInput(`帮我分析或查询：${st.prompt}`)
      window.history.replaceState({}, '')
    }
  }, [location.state])

  // Auto-scroll to latest message
  useEffect(() => {
    endRef.current?.scrollIntoView({ behavior: 'smooth', block: 'nearest' })
  }, [messages.length])

  const loadConversation = async (id: number) => {
    const reqNonce = ++sessionNonceRef.current
    try {
      const detail = await api.getAIConversation(id)
      if (sessionNonceRef.current !== reqNonce) return
      activeConvIdRef.current = detail.conversation.id
      setActiveConvId(detail.conversation.id)
      setMessages(detail.messages || [])
      if (detail.conversation.mode === 'syntax' || detail.conversation.mode === 'agent') {
        setMode(detail.conversation.mode)
      }
      if (
        detail.conversation.llm_provider_id &&
        enabledLLMs.some((m) => m.id === detail.conversation.llm_provider_id)
      ) {
        setSelectedLLMId(detail.conversation.llm_provider_id)
      }
      setHistoryDrawerOpen(false)
    } catch (err) {
      if (sessionNonceRef.current === reqNonce) {
        toast.error(err instanceof Error ? err.message : '加载对话失败')
      }
    }
  }

  const handleNewChat = () => {
    sessionNonceRef.current += 1
    activeConvIdRef.current = null
    setActiveConvId(null)
    setMessages([])
    setHistoryDrawerOpen(false)
  }

  const deleteConvMutation = useMutation({
    mutationFn: (id: number) => api.deleteAIConversation(id),
    onSuccess: (_, id) => {
      if (activeConvIdRef.current === id) {
        handleNewChat()
      }
      qc.invalidateQueries({ queryKey: ['ai-conversations', user?.id] })
      toast.success('已删除对话')
    },
    onError: (err) => {
      toast.error(err instanceof Error ? err.message : '删除失败')
    },
  })

  const chatMutation = useMutation({
    mutationFn: async (vars: {
      text: string
      originConvId: number | null
      originNonce: number
      originUserId?: number
      tempId: number
    }) => {
      const provs = selectedProviders.length > 0 ? selectedProviders : enabledIds
      return api.aiChat({
        conversation_id: vars.originConvId || undefined,
        llm_provider_id: selectedLLMId,
        mode,
        message: vars.text,
        providers: provs.length > 0 ? provs : undefined,
      })
    },
    onSuccess: (resp, vars) => {
      const sameUser = currentUserIdRef.current === vars.originUserId
      if (sameUser && vars.originUserId) {
        qc.invalidateQueries({ queryKey: ['ai-conversations', vars.originUserId] })
      }
      if (
        sameUser &&
        sessionNonceRef.current === vars.originNonce &&
        activeConvIdRef.current === vars.originConvId
      ) {
        activeConvIdRef.current = resp.conversation.id
        setActiveConvId(resp.conversation.id)
        // Swap the optimistic bubble for the server's copy and append the reply.
        setMessages((prev) => [
          ...prev.filter((m) => m.id !== vars.tempId),
          resp.user_message,
          resp.assistant_message,
        ])
      } else if (sameUser) {
        toast.info('原对话回复已生成，可在左侧历史记录中查看')
      }
    },
    onError: (err, vars) => {
      if (currentUserIdRef.current === vars.originUserId) {
        toast.error(err instanceof Error ? err.message : 'AI 回复失败')
      }
      // The message never got an answer: take the optimistic bubble back out and give the text back to the
      // user (unless they have already started typing something else), so nothing they wrote is lost.
      setMessages((prev) => prev.filter((m) => m.id !== vars.tempId))
      if (sessionNonceRef.current === vars.originNonce && currentUserIdRef.current === vars.originUserId) {
        setInput((cur) => cur || vars.text)
      }
    },
  })

  const handleSend = (overrideText?: string) => {
    const text = (overrideText ?? input).trim()
    if (!text || chatMutation.isPending) return
    if (enabledLLMs.length === 0) {
      toast.error('尚未配置可用的大模型，请先前往「大模型配置」启用')
      return
    }
    // Show the message in the conversation and empty the composer right away; the answer follows when ready.
    const tempId = --tempIdRef.current
    setMessages((prev) => [
      ...prev,
      {
        id: tempId,
        conversation_id: activeConvIdRef.current ?? 0,
        role: 'user',
        content: text,
        created_at: new Date().toISOString(),
      },
    ])
    if (overrideText === undefined) setInput('')
    chatMutation.mutate({
      text,
      originConvId: activeConvIdRef.current,
      originNonce: sessionNonceRef.current,
      originUserId: currentUserIdRef.current,
      tempId,
    })
  }

  const openInSearchPage = (msg: AIMessage) => {
    if (!msg.structured_query) return
    const provs = selectedProviders.length > 0 ? selectedProviders : enabledIds
    navigate('/', {
      state: {
        query: JSON.stringify(msg.structured_query),
        provider: provs.join(','),
      },
    })
  }

  const sidebarContent = (
    <div className="flex h-full min-h-0 flex-col">
      <Button className="!w-full !max-w-full" size="md" renderIcon={Add} onClick={handleNewChat}>
        新建对话
      </Button>

      <div className="min-h-0 flex-1 overflow-y-auto">
        {conversations.length === 0 ? (
          <div className="vl-empty">暂无历史对话</div>
        ) : (
          <ul className="m-0 list-none p-0">
            {conversations.map((conv) => (
              <li key={conv.id} className={cn('vl-list-item', activeConvId === conv.id && 'vl-list-item--active')}>
                <button
                  type="button"
                  className="vl-list-button"
                  aria-current={activeConvId === conv.id ? 'true' : undefined}
                  onClick={() => loadConversation(conv.id)}
                >
                  <span className="block truncate">{conv.title}</span>
                  <span className="block truncate text-xs text-secondary">
                    {conv.mode === 'syntax' ? '语法' : '查询'} · {formatRelativeTime(conv.updated_at)}
                  </span>
                </button>
                <Button
                  kind="danger--ghost"
                  size="sm"
                  hasIconOnly
                  renderIcon={TrashCan}
                  iconDescription="删除对话"
                  tooltipPosition="left"
                  onClick={() => deleteConvMutation.mutate(conv.id)}
                />
              </li>
            ))}
          </ul>
        )}
      </div>
    </div>
  )

  return (
    <div className="vl-chat">
      {/* Desktop conversation list */}
      <aside className="vl-panel hidden w-64 shrink-0 md:flex md:flex-col">{sidebarContent}</aside>

      {/* Mobile conversation drawer */}
      <SidePanel open={historyDrawerOpen} onClose={() => setHistoryDrawerOpen(false)} title="对话历史">
        {sidebarContent}
      </SidePanel>

      <div className="vl-panel flex min-w-0 flex-1 flex-col overflow-hidden">
        {/* Top control bar */}
        <div className="vl-panel-header flex-wrap">
          <div className="flex flex-wrap items-center gap-2">
            <Button
              className="md:!hidden"
              kind="ghost"
              size="sm"
              hasIconOnly
              renderIcon={SidePanelOpen}
              iconDescription="对话历史"
              tooltipAlignment="start"
              onClick={() => setHistoryDrawerOpen(true)}
            />
            <div className="w-56">
              <Select
                id="ai-model"
                size="sm"
                labelText="大模型"
                hideLabel
                value={selectedLLMId ?? ''}
                disabled={enabledLLMs.length === 0}
                onChange={(e: React.ChangeEvent<HTMLSelectElement>) =>
                  setSelectedLLMId(e.target.value ? Number(e.target.value) : undefined)
                }
              >
                {enabledLLMs.length === 0 ? (
                  <SelectItem value="" text="暂无可用模型" />
                ) : (
                  enabledLLMs.map((m) => <SelectItem key={m.id} value={m.id} text={`${m.name} (${m.model})`} />)
                )}
              </Select>
            </div>

            {enabledIds.length > 0 && (
              <Tag type="outline" size="sm" className="!hidden sm:!inline-flex">
                引擎：{selectedProviders.length > 0 ? selectedProviders.join(', ') : enabledIds.join(', ')}
              </Tag>
            )}
          </div>

          <div className="w-64">
            <ContentSwitcher
              size="sm"
              selectedIndex={mode === 'agent' ? 0 : 1}
              onChange={({ name }: { name?: string | number }) => setMode(name as 'agent' | 'syntax')}
            >
              <Switch name="agent" text="直接帮我查" title="自动调用测绘与企业工具（缓存优先，单次最多返回 20 条）" />
              <Switch name="syntax" text="仅生成语法" title="仅调用语法翻译工具生成三引擎语句，消耗 0 测绘积分" />
            </ContentSwitcher>
          </div>
        </div>

        {/* Messages */}
        <div className="flex min-h-0 flex-1 flex-col gap-4 overflow-y-auto p-4" role="log" aria-label="对话内容">
          {enabledLLMs.length === 0 && (
            <div className="flex flex-wrap items-center gap-2">
              <InlineNotification
                kind="warning"
                lowContrast
                hideCloseButton
                className="!m-0 !max-w-full flex-1"
                title="尚未配置或启用任何大模型。"
                subtitle={isAdmin ? '请先添加并启用至少一个模型厂商。' : '请联系管理员在「大模型配置」中添加模型。'}
              />
              {isAdmin && (
                <Button as={Link} to="/llm" kind="tertiary" size="sm">
                  前往大模型配置
                </Button>
              )}
            </div>
          )}

          {messages.length === 0 && !chatMutation.isPending ? (
            <div className="my-auto flex flex-col items-center gap-6 py-6">
              <div className="text-center">
                <h2 className="vl-title">VesperLens AI 助手</h2>
                <p className="vl-description max-w-md">
                  {mode === 'agent'
                    ? '当前为「直接帮我查」模式：自动调用资产测绘（缓存优先、单次上限 20 条）、企业情报、ICP 备案与平台积分工具。'
                    : '当前为「仅生成语法」模式：不发起实时资产请求，0 积分生成三引擎查询语法并支持一键跳转资产测绘。'}
                </p>
              </div>

              <div className="grid w-full max-w-2xl gap-2 sm:grid-cols-2">
                {STARTER_PROMPTS.map((prompt) => (
                  <button
                    key={prompt}
                    type="button"
                    className="vl-prompt"
                    disabled={enabledLLMs.length === 0}
                    onClick={() => handleSend(prompt)}
                  >
                    {prompt}
                  </button>
                ))}
              </div>
            </div>
          ) : (
            messages.map((msg) => {
              const isUser = msg.role === 'user'
              return (
                <div key={msg.id} className={cn('flex', isUser ? 'justify-end' : 'justify-start')}>
                  <div
                    className={cn('vl-message', isUser ? 'vl-message--user' : 'vl-message--assistant')}
                    data-role={msg.role}
                  >
                    <span className="cds--visually-hidden">{isUser ? '我' : 'AI 助手'}：</span>
                    {isUser ? (
                      <div className="whitespace-pre-wrap break-words">{msg.content}</div>
                    ) : (
                      <div>
                        {msg.tool_calls && msg.tool_calls.length > 0 && <ToolTraceList traces={msg.tool_calls} />}

                        <SafeMarkdownContent content={msg.content} />

                        {msg.assets_preview && msg.assets_preview.length > 0 && (
                          <div className="mt-3">
                            <div className="vl-stat-label mb-1">
                              资产预览（共 {msg.assets_preview.length} 条，点击查看详情）
                            </div>
                            <div className="vl-table-wrap">
                              <Table size="sm" aria-label="资产预览">
                                <TableHead>
                                  <TableRow>
                                    {['IP:端口', '域名 / 标题', '服务 / 组件', '来源'].map((h) => (
                                      <TableHeader key={h}>{h}</TableHeader>
                                    ))}
                                  </TableRow>
                                </TableHead>
                                <TableBody>
                                  {msg.assets_preview.map((a, idx) => (
                                    <TableRow
                                      key={a.id || `${a.ip}:${a.port}-${idx}`}
                                      className="vl-clickable"
                                      tabIndex={0}
                                      onClick={() => setDetailAsset(a)}
                                      onKeyDown={(e: React.KeyboardEvent) => {
                                        if (e.key === 'Enter') setDetailAsset(a)
                                      }}
                                    >
                                      <TableCell className="whitespace-nowrap font-mono">
                                        {a.ip}:{a.port}
                                      </TableCell>
                                      <TableCell className="max-w-[220px] truncate">
                                        {a.title || a.domain || a.url || '-'}
                                      </TableCell>
                                      <TableCell className="max-w-[140px] truncate">
                                        {[a.service, a.product].filter(Boolean).join(' / ') || '-'}
                                      </TableCell>
                                      <TableCell>
                                        <div className="flex gap-1">
                                          {(a.sources || []).map((src) => (
                                            <ProviderTag key={src} provider={src} />
                                          ))}
                                        </div>
                                      </TableCell>
                                    </TableRow>
                                  ))}
                                </TableBody>
                              </Table>
                            </div>
                          </div>
                        )}

                        {msg.structured_query && (
                          <div className="mt-3">
                            <Button kind="tertiary" size="sm" renderIcon={Launch} onClick={() => openInSearchPage(msg)}>
                              在资产测绘中打开 / 全量导出
                            </Button>
                          </div>
                        )}

                        {(msg.provider_name || msg.model_used) && (
                          <div className="mt-2 text-xs text-helper">
                            {[msg.provider_name, msg.model_used].filter(Boolean).join(' · ')}
                          </div>
                        )}
                      </div>
                    )}
                  </div>
                </div>
              )
            })
          )}

          {chatMutation.isPending && (
            <Tile className="self-start">
              <InlineLoading description="AI 正在思考并调用工具..." />
            </Tile>
          )}

          <div ref={endRef} />
        </div>

        {/* Composer */}
        <div className="vl-composer">
          <div className="flex items-end gap-2">
            <div className="min-w-0 flex-1">
              <TextArea
                id="ai-input"
                labelText="输入消息"
                hideLabel
                rows={2}
                maxLength={8000}
                value={input}
                onChange={(e: React.ChangeEvent<HTMLTextAreaElement>) => setInput(e.target.value)}
                onKeyDown={(e: React.KeyboardEvent) => {
                  if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) {
                    e.preventDefault()
                    handleSend()
                  }
                }}
                placeholder={
                  mode === 'agent'
                    ? '输入测绘需求，例如：查上海 443 端口的 Nginx 服务...（Enter 发送，Shift+Enter 换行）'
                    : '描述你想生成的测绘条件...（仅生成语法，0 积分）'
                }
              />
            </div>
            <Button
              size="lg"
              renderIcon={Send}
              disabled={!input.trim() || chatMutation.isPending || enabledLLMs.length === 0}
              onClick={() => handleSend()}
            >
              发送
            </Button>
          </div>
          <div className="mt-2 flex items-center justify-between gap-2 text-xs text-helper">
            <span>
              {mode === 'agent'
                ? '缓存优先策略已启用，查询结果上限 20 条/次，遵循当前账号 RBAC 与日限额。'
                : '仅生成语法模式不会调用测绘引擎实时接口（0 积分）。'}
            </span>
            <span className="font-mono">{input.length}/8000</span>
          </div>
        </div>
      </div>

      <AssetDetailSheet
        asset={detailAsset}
        open={Boolean(detailAsset)}
        onOpenChange={(open) => {
          if (!open) setDetailAsset(null)
        }}
      />
    </div>
  )
}
