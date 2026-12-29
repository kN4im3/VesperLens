import { Fragment, useEffect, useMemo, useRef, useState } from 'react'
import { Link, useLocation, useNavigate } from 'react-router-dom'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import {
  Bot,
  ChevronDown,
  ChevronRight,
  Copy,
  ExternalLink,
  Loader2,
  MessageSquarePlus,
  PanelLeft,
  Send,
  Sparkles,
  Trash2,
  User as UserIcon,
  Wand2,
  Wrench,
  Zap,
  X,
} from 'lucide-react'
import { toast } from 'sonner'
import { api } from '@/lib/api'
import { cn, formatRelativeTime } from '@/lib/utils'
import { useAuthStore } from '@/store/authStore'
import { useSyncedEngineSelection } from '@/components/common/EngineSelector'
import { AssetDetailSheet } from '@/components/search/AssetDetailSheet'
import type { AIMessage, AIToolTrace, Asset } from '@/types'
import { Button } from '@/components/ui/button'
import { Badge } from '@/components/ui/badge'
import { Card, CardContent } from '@/components/ui/card'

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
        <strong key={key} className="font-semibold text-foreground">
          {part.slice(2, -2)}
        </strong>
      )
    }
    if (part.startsWith('`') && part.endsWith('`') && part.length > 2) {
      return (
        <code
          key={key}
          className="rounded bg-muted px-1 py-0.5 font-mono text-[11px] text-foreground"
        >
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

  const copyCode = (code: string) => {
    navigator.clipboard.writeText(code)
    toast.success('已复制代码')
  }

  return (
    <div className="space-y-2 text-sm leading-relaxed break-words">
      {blocks.map((block, bIdx) => {
        if (block.type === 'code') {
          return (
            <div key={bIdx} className="overflow-hidden rounded-md border bg-muted/60">
              <div className="flex items-center justify-between border-b bg-muted px-2.5 py-1 text-[11px] text-muted-foreground">
                <span className="font-mono">{block.lang || 'text'}</span>
                <button
                  type="button"
                  onClick={() => copyCode(block.body)}
                  className="inline-flex items-center gap-1 hover:text-foreground cursor-pointer"
                >
                  <Copy className="h-3 w-3" />
                  复制
                </button>
              </div>
              <pre className="overflow-x-auto p-2.5 font-mono text-xs leading-5">
                <code>{block.body}</code>
              </pre>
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
                  <div key={lIdx} className="pt-1 text-xs font-semibold text-foreground">
                    {renderInlineFormatted(trimmed.slice(4), `${bIdx}-${lIdx}`)}
                  </div>
                )
              }
              if (trimmed.startsWith('## ') || trimmed.startsWith('# ')) {
                const heading = trimmed.replace(/^#+\s+/, '')
                return (
                  <div key={lIdx} className="pt-1 text-sm font-semibold text-foreground">
                    {renderInlineFormatted(heading, `${bIdx}-${lIdx}`)}
                  </div>
                )
              }
              if (/^[-*•]\s+/.test(trimmed)) {
                return (
                  <div key={lIdx} className="flex items-start gap-2 pl-1">
                    <span className="mt-2 h-1.5 w-1.5 shrink-0 rounded-full bg-primary/70" />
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
                    <span className="shrink-0 font-mono text-xs text-muted-foreground">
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
    <div className="mb-2 rounded-md border bg-muted/30 p-2">
      <button
        type="button"
        onClick={() => setExpanded((v) => !v)}
        className="flex w-full items-center justify-between gap-2 text-left text-[11px] font-medium text-muted-foreground hover:text-foreground cursor-pointer"
      >
        <span className="inline-flex items-center gap-1.5">
          <Wrench className="h-3 w-3 text-primary" />
          已调用 {traces.length} 项工具
        </span>
        {expanded ? <ChevronDown className="h-3.5 w-3.5" /> : <ChevronRight className="h-3.5 w-3.5" />}
      </button>

      <div className="mt-1.5 flex flex-wrap gap-1.5">
        {traces.map((t, i) => (
          <Badge
            key={i}
            variant={
              t.status === 'error'
                ? 'destructive'
                : t.status === 'fallback'
                ? 'warning'
                : t.from_cache
                ? 'outline'
                : 'default'
            }
            className="gap-1 text-[10px] font-normal"
            title={t.summary}
          >
            <span>{t.label}</span>
            {typeof t.count === 'number' && t.count > 0 && <span>· {t.count} 条</span>}
            {t.status === 'ok' && t.name === 'search_assets' && (
              <span>· {t.from_cache ? '缓存' : '实时'}</span>
            )}
            {typeof t.duration_ms === 'number' && t.duration_ms > 0 && (
              <span className="opacity-75">({t.duration_ms}ms)</span>
            )}
          </Badge>
        ))}
      </div>

      {expanded && (
        <div className="mt-2 space-y-1 border-t pt-2 text-[11px] text-muted-foreground">
          {traces.map((t, i) => (
            <div key={i} className="flex items-start gap-2">
              <span className="shrink-0 font-mono text-foreground">{t.name}:</span>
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
    endRef.current?.scrollIntoView({ behavior: 'smooth' })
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
    <div className="flex h-full flex-col gap-3">
      <div className="flex items-center justify-between gap-2">
        <Button onClick={handleNewChat} size="sm" className="w-full justify-center gap-1.5">
          <MessageSquarePlus className="h-4 w-4" />
          新建对话
        </Button>
        <Button
          variant="ghost"
          size="icon"
          className="h-8 w-8 shrink-0 md:hidden"
          onClick={() => setHistoryDrawerOpen(false)}
        >
          <X className="h-4 w-4" />
        </Button>
      </div>

      <div className="flex-1 space-y-1 overflow-y-auto pr-0.5">
        {conversations.length === 0 ? (
          <div className="px-2 py-8 text-center text-xs text-muted-foreground">
            暂无历史对话
          </div>
        ) : (
          conversations.map((conv) => (
            <div
              key={conv.id}
              onClick={() => loadConversation(conv.id)}
              className={cn(
                'group flex cursor-pointer items-start justify-between gap-2 rounded-md border px-2.5 py-2 text-xs transition-colors',
                activeConvId === conv.id
                  ? 'border-primary/40 bg-primary/10 text-foreground'
                  : 'border-transparent hover:bg-accent/70 text-muted-foreground hover:text-foreground'
              )}
            >
              <div className="min-w-0 flex-1 space-y-1">
                <div className="truncate font-medium text-foreground">{conv.title}</div>
                <div className="flex items-center gap-1.5 text-[10px] text-muted-foreground">
                  <Badge variant="outline" className="h-4 px-1 text-[9px]">
                    {conv.mode === 'syntax' ? '语法' : '查询'}
                  </Badge>
                  <span>{formatRelativeTime(conv.updated_at)}</span>
                </div>
              </div>
              <button
                type="button"
                onClick={(e) => {
                  e.stopPropagation()
                  deleteConvMutation.mutate(conv.id)
                }}
                title="删除对话"
                className="rounded p-1 text-muted-foreground opacity-70 hover:bg-destructive/10 hover:text-destructive hover:opacity-100 md:opacity-0 md:group-hover:opacity-100 cursor-pointer"
              >
                <Trash2 className="h-3.5 w-3.5" />
              </button>
            </div>
          ))
        )}
      </div>
    </div>
  )

  return (
    <div className="flex h-[calc(100vh-8.5rem)] min-h-[560px] gap-4">
      {/* Desktop Conversation Sidebar */}
      <aside className="hidden w-64 shrink-0 rounded-xl border bg-card p-3 md:flex md:flex-col">
        {sidebarContent}
      </aside>

      {/* Mobile Conversation Drawer */}
      {historyDrawerOpen && (
        <div className="fixed inset-0 z-50 flex md:hidden">
          <div
            className="fixed inset-0 bg-black/50"
            onClick={() => setHistoryDrawerOpen(false)}
          />
          <aside className="relative z-10 flex h-full w-72 max-w-[82vw] flex-col border-r bg-card p-3 shadow-xl">
            {sidebarContent}
          </aside>
        </div>
      )}

      {/* Main Chat Area */}
      <div className="flex min-w-0 flex-1 flex-col overflow-hidden rounded-xl border bg-card">
        {/* Top Control Bar */}
        <div className="flex flex-wrap items-center justify-between gap-2.5 border-b px-3 py-2.5 sm:px-4">
          <div className="flex flex-wrap items-center gap-2">
            <Button
              variant="outline"
              size="icon"
              className="h-8 w-8 md:hidden"
              onClick={() => setHistoryDrawerOpen(true)}
              title="对话历史"
            >
              <PanelLeft className="h-4 w-4" />
            </Button>

            <div className="flex items-center gap-1.5">
              <Bot className="h-4 w-4 text-primary" />
              <select
                value={selectedLLMId ?? ''}
                onChange={(e) => setSelectedLLMId(e.target.value ? Number(e.target.value) : undefined)}
                disabled={enabledLLMs.length === 0}
                className="h-8 max-w-[200px] rounded-md border bg-background px-2 text-xs font-medium"
              >
                {enabledLLMs.length === 0 ? (
                  <option value="">暂无可用模型</option>
                ) : (
                  enabledLLMs.map((m) => (
                    <option key={m.id} value={m.id}>
                      {m.name} ({m.model})
                    </option>
                  ))
                )}
              </select>
            </div>

            {enabledIds.length > 0 && (
              <Badge variant="outline" className="hidden h-6 gap-1 text-[10px] sm:inline-flex">
                <Sparkles className="h-3 w-3 text-primary" />
                引擎：{selectedProviders.length > 0 ? selectedProviders.join(', ') : enabledIds.join(', ')}
              </Badge>
            )}
          </div>

          {/* Mode Toggle (1.A) */}
          <div className="inline-flex rounded-md border bg-muted/40 p-0.5 text-xs">
            <button
              type="button"
              onClick={() => setMode('agent')}
              className={cn(
                'inline-flex items-center gap-1 rounded px-2.5 py-1 font-medium transition-colors cursor-pointer',
                mode === 'agent'
                  ? 'bg-background text-foreground shadow-xs'
                  : 'text-muted-foreground hover:text-foreground'
              )}
              title="自动调用测绘与企业工具（缓存优先，单次最多返回 20 条）"
            >
              <Zap className="h-3.5 w-3.5 text-primary" />
              直接帮我查
            </button>
            <button
              type="button"
              onClick={() => setMode('syntax')}
              className={cn(
                'inline-flex items-center gap-1 rounded px-2.5 py-1 font-medium transition-colors cursor-pointer',
                mode === 'syntax'
                  ? 'bg-background text-foreground shadow-xs'
                  : 'text-muted-foreground hover:text-foreground'
              )}
              title="仅调用语法翻译工具生成三引擎语句，消耗 0 测绘积分"
            >
              <Wand2 className="h-3.5 w-3.5" />
              仅生成语法
              <span className="hidden text-[10px] text-muted-foreground sm:inline">0 积分</span>
            </button>
          </div>
        </div>

        {/* Messages Area */}
        <div className="flex-1 space-y-4 overflow-y-auto px-3 py-4 sm:px-5">
          {enabledLLMs.length === 0 && (
            <Card className="border-amber-500/40 bg-amber-500/10">
              <CardContent className="flex flex-wrap items-center justify-between gap-3 p-3 text-xs">
                <span>
                  尚未配置或启用任何大模型。{isAdmin ? '请先添加并启用至少一个模型厂商。' : '请联系管理员在「大模型配置」中添加模型。'}
                </span>
                {isAdmin && (
                  <Button asChild size="sm" variant="outline" className="h-7 text-xs">
                    <Link to="/llm">前往大模型配置</Link>
                  </Button>
                )}
              </CardContent>
            </Card>
          )}

          {messages.length === 0 && !chatMutation.isPending ? (
            <div className="flex h-full flex-col items-center justify-center gap-5 py-8">
              <div className="space-y-1.5 text-center">
                <div className="mx-auto flex h-12 w-12 items-center justify-center rounded-2xl bg-primary/10 text-primary">
                  <Bot className="h-6 w-6" />
                </div>
                <h2 className="text-lg font-semibold">VesperLens AI 助手</h2>
                <p className="max-w-md text-xs text-muted-foreground">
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
                    onClick={() => handleSend(prompt)}
                    disabled={enabledLLMs.length === 0}
                    className="rounded-lg border bg-muted/25 p-3 text-left text-xs text-foreground transition-colors hover:border-primary/40 hover:bg-primary/5 disabled:cursor-not-allowed disabled:opacity-50 cursor-pointer"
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
                <div
                  key={msg.id}
                  className={cn('flex gap-2.5 sm:gap-3', isUser ? 'justify-end' : 'justify-start')}
                >
                  {!isUser && (
                    <div className="mt-0.5 flex h-7 w-7 shrink-0 items-center justify-center rounded-full bg-primary/10 text-primary">
                      <Bot className="h-4 w-4" />
                    </div>
                  )}

                  <div
                    className={cn(
                      'min-w-0 max-w-[90%] rounded-xl px-3.5 py-2.5 sm:max-w-[82%]',
                      isUser
                        ? 'bg-primary text-primary-foreground'
                        : 'border bg-background text-foreground'
                    )}
                  >
                    {isUser ? (
                      <div className="whitespace-pre-wrap text-sm leading-relaxed break-words">
                        {msg.content}
                      </div>
                    ) : (
                      <div>
                        {msg.tool_calls && msg.tool_calls.length > 0 && (
                          <ToolTraceList traces={msg.tool_calls} />
                        )}

                        <SafeMarkdownContent content={msg.content} />

                        {msg.assets_preview && msg.assets_preview.length > 0 && (
                          <div className="mt-3 overflow-hidden rounded-lg border">
                            <div className="flex items-center justify-between border-b bg-muted/40 px-2.5 py-1.5 text-[11px] font-medium text-muted-foreground">
                              <span>资产预览（共 {msg.assets_preview.length} 条，点击查看详情）</span>
                            </div>
                            <div className="overflow-x-auto">
                              <table className="w-full text-left text-xs">
                                <thead className="border-b bg-muted/20 text-[11px] text-muted-foreground">
                                  <tr>
                                    <th className="px-2.5 py-1.5 font-medium">IP:端口</th>
                                    <th className="px-2.5 py-1.5 font-medium">域名 / 标题</th>
                                    <th className="px-2.5 py-1.5 font-medium">服务 / 组件</th>
                                    <th className="px-2.5 py-1.5 font-medium">来源</th>
                                  </tr>
                                </thead>
                                <tbody className="divide-y">
                                  {msg.assets_preview.map((a, idx) => (
                                    <tr
                                      key={a.id || `${a.ip}:${a.port}-${idx}`}
                                      onClick={() => setDetailAsset(a)}
                                      className="cursor-pointer transition-colors hover:bg-accent/60"
                                    >
                                      <td className="whitespace-nowrap px-2.5 py-1.5 font-mono text-[11px]">
                                        {a.ip}:{a.port}
                                      </td>
                                      <td className="max-w-[220px] truncate px-2.5 py-1.5 text-[11px]">
                                        {a.title || a.domain || a.url || '-'}
                                      </td>
                                      <td className="max-w-[140px] truncate px-2.5 py-1.5 text-[11px] text-muted-foreground">
                                        {[a.service, a.product].filter(Boolean).join(' / ') || '-'}
                                      </td>
                                      <td className="whitespace-nowrap px-2.5 py-1.5">
                                        <div className="flex gap-1">
                                          {(a.sources || []).map((src) => (
                                            <Badge
                                              key={src}
                                              variant={
                                                src === 'quake'
                                                  ? 'quake'
                                                  : src === 'fofa'
                                                  ? 'fofa'
                                                  : 'zoomeye'
                                              }
                                              className="h-4 px-1 text-[9px]"
                                            >
                                              {src}
                                            </Badge>
                                          ))}
                                        </div>
                                      </td>
                                    </tr>
                                  ))}
                                </tbody>
                              </table>
                            </div>
                          </div>
                        )}

                        {msg.structured_query && (
                          <div className="mt-3 flex flex-wrap items-center gap-2 border-t pt-2.5">
                            <Button
                              size="sm"
                              variant="outline"
                              className="h-7 gap-1.5 text-xs"
                              onClick={() => openInSearchPage(msg)}
                            >
                              <ExternalLink className="h-3.5 w-3.5 text-primary" />
                              在资产测绘中打开 / 全量导出
                            </Button>
                          </div>
                        )}

                        {(msg.provider_name || msg.model_used) && (
                          <div className="mt-2 text-[10px] text-muted-foreground">
                            {[msg.provider_name, msg.model_used].filter(Boolean).join(' · ')}
                          </div>
                        )}
                      </div>
                    )}
                  </div>

                  {isUser && (
                    <div className="mt-0.5 flex h-7 w-7 shrink-0 items-center justify-center rounded-full bg-muted text-muted-foreground">
                      <UserIcon className="h-4 w-4" />
                    </div>
                  )}
                </div>
              )
            })
          )}

          {chatMutation.isPending && (
            <div className="flex items-start gap-2.5">
              <div className="mt-0.5 flex h-7 w-7 shrink-0 items-center justify-center rounded-full bg-primary/10 text-primary">
                <Bot className="h-4 w-4" />
              </div>
              <div className="inline-flex items-center gap-2 rounded-xl border bg-background px-3.5 py-2.5 text-xs text-muted-foreground">
                <Loader2 className="h-3.5 w-3.5 animate-spin text-primary" />
                AI 正在思考并调用工具...
              </div>
            </div>
          )}

          <div ref={endRef} />
        </div>

        {/* Bottom Composer */}
        <div className="border-t bg-muted/15 p-3">
          <div className="flex items-end gap-2">
            <textarea
              value={input}
              onChange={(e) => setInput(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter' && !e.shiftKey) {
                  e.preventDefault()
                  handleSend()
                }
              }}
              rows={2}
              maxLength={8000}
              placeholder={
                mode === 'agent'
                  ? '输入测绘需求，例如：查上海 443 端口的 Nginx 服务...（Enter 发送，Shift+Enter 换行）'
                  : '描述你想生成的测绘条件...（仅生成语法，0 积分）'
              }
              className="min-h-[44px] flex-1 resize-none rounded-md border border-input bg-background px-3 py-2 text-xs leading-relaxed outline-none focus-visible:ring-2 focus-visible:ring-ring sm:text-sm"
            />
            <Button
              onClick={() => handleSend()}
              disabled={!input.trim() || chatMutation.isPending || enabledLLMs.length === 0}
              className="h-[44px] shrink-0 gap-1.5 px-4"
            >
              {chatMutation.isPending ? (
                <Loader2 className="h-4 w-4 animate-spin" />
              ) : (
                <Send className="h-4 w-4" />
              )}
              <span className="hidden sm:inline">发送</span>
            </Button>
          </div>
          <div className="mt-1.5 flex items-center justify-between text-[10px] text-muted-foreground">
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
