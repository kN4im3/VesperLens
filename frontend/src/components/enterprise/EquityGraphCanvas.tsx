import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { ZoomIn, ZoomOut, Maximize2, Radar, Link2, Upload } from 'lucide-react'
import type { EquityGraphEdge, EquityGraphNode, EquityGraphResponse } from '@/types'
import { Button } from '@/components/ui/button'

const NODE_W = 224
const NODE_H = 104
const H_GAP = 42
const V_GAP = 108
const LABEL_COL_W = 148
const PAD_X = 48
const PAD_Y = 48

const REL_LABELS: Record<string, string> = {
  investment: '对外投资',
  branch: '分支机构',
  affiliate: '关联企业',
}

function truncateText(text: string, maxUnits: number): string {
  let units = 0
  let out = ''
  for (const ch of text) {
    units += ch.charCodeAt(0) > 127 ? 1.85 : 1
    if (units > maxUnits) {
      return out + '…'
    }
    out += ch
  }
  return text
}

interface PositionedNode {
  node: EquityGraphNode
  x: number
  y: number
}

interface LayoutResult {
  nodes: PositionedNode[]
  nodeMap: Map<number, PositionedNode>
  layers: { depth: number; y: number; count: number }[]
  width: number
  height: number
}

function computeLayout(graph: EquityGraphResponse): LayoutResult {
  const allNodes = graph.nodes ?? []
  const allEdges = graph.edges ?? []
  if (allNodes.length === 0) {
    return {
      nodes: [],
      nodeMap: new Map(),
      layers: [],
      width: 800,
      height: 360,
    }
  }

  const byDepth = new Map<number, EquityGraphNode[]>()
  for (const n of allNodes) {
    const arr = byDepth.get(n.depth) ?? []
    arr.push(n)
    byDepth.set(n.depth, arr)
  }
  const depths = Array.from(byDepth.keys()).sort((a, b) => a - b)

  // Initial deterministic sort
  for (const d of depths) {
    const arr = byDepth.get(d)!
    arr.sort((a, b) => {
      if (a.id === graph.root_id) return -1
      if (b.id === graph.root_id) return 1
      return a.id - b.id
    })
  }

  // Adjacency for barycenter ordering
  const neighbors = new Map<number, number[]>()
  for (const e of allEdges) {
    const pList = neighbors.get(e.parent_id) ?? []
    pList.push(e.child_id)
    neighbors.set(e.parent_id, pList)

    const cList = neighbors.get(e.child_id) ?? []
    cList.push(e.parent_id)
    neighbors.set(e.child_id, cList)
  }

  // Place root layer first as anchor, then sort outward using barycenter
  const rootDepthIdx = depths.indexOf(0)
  const orderIndex = new Map<number, number>()
  const assignOrderIndices = (depth: number) => {
    const arr = byDepth.get(depth) ?? []
    arr.forEach((n, idx) => orderIndex.set(n.id, idx))
  }
  for (const d of depths) assignOrderIndices(d)

  const sortByBarycenter = (depth: number, refDepth: number) => {
    const refNodes = byDepth.get(refDepth) ?? []
    const refSet = new Set(refNodes.map((n) => n.id))
    const arr = byDepth.get(depth) ?? []
    const scores = new Map<number, number>()
    arr.forEach((n, idx) => {
      const nb = (neighbors.get(n.id) ?? []).filter((id) => refSet.has(id))
      if (nb.length === 0) {
        scores.set(n.id, idx)
      } else {
        const sum = nb.reduce((acc, id) => acc + (orderIndex.get(id) ?? 0), 0)
        scores.set(n.id, sum / nb.length)
      }
    })
    arr.sort((a, b) => {
      const sa = scores.get(a.id) ?? 0
      const sb = scores.get(b.id) ?? 0
      if (sa !== sb) return sa - sb
      return a.id - b.id
    })
    assignOrderIndices(depth)
  }

  if (rootDepthIdx >= 0) {
    for (let i = rootDepthIdx + 1; i < depths.length; i++) {
      sortByBarycenter(depths[i], depths[i - 1])
    }
    for (let i = rootDepthIdx - 1; i >= 0; i--) {
      sortByBarycenter(depths[i], depths[i + 1])
    }
  }

  let maxCols = 1
  for (const d of depths) {
    maxCols = Math.max(maxCols, (byDepth.get(d) ?? []).length)
  }
  const contentW = maxCols * NODE_W + Math.max(0, maxCols - 1) * H_GAP
  const totalW = LABEL_COL_W + PAD_X * 2 + contentW
  const totalH = PAD_Y * 2 + depths.length * NODE_H + Math.max(0, depths.length - 1) * V_GAP

  const nodes: PositionedNode[] = []
  const nodeMap = new Map<number, PositionedNode>()
  const layers: { depth: number; y: number; count: number }[] = []

  depths.forEach((d, layerIdx) => {
    const arr = byDepth.get(d) ?? []
    const y = PAD_Y + layerIdx * (NODE_H + V_GAP)
    const rowW = arr.length * NODE_W + Math.max(0, arr.length - 1) * H_GAP
    const startX = LABEL_COL_W + PAD_X + (contentW - rowW) / 2
    layers.push({ depth: d, y, count: arr.length })
    arr.forEach((node, idx) => {
      const x = startX + idx * (NODE_W + H_GAP)
      const pn: PositionedNode = { node, x, y }
      nodes.push(pn)
      nodeMap.set(node.id, pn)
    })
  })

  return { nodes, nodeMap, layers, width: totalW, height: totalH }
}

function edgeColor(relType: string): { stroke: string; pillBg: string; pillText: string; dashed?: boolean } {
  switch (relType) {
    case 'branch':
      return {
        stroke: '#0ea5e9',
        pillBg: 'var(--color-card, #111827)',
        pillText: '#0ea5e9',
      }
    case 'affiliate':
      return {
        stroke: '#f59e0b',
        pillBg: 'var(--color-card, #111827)',
        pillText: '#d97706',
        dashed: true,
      }
    default:
      return {
        stroke: '#3b82f6',
        pillBg: 'var(--color-card, #111827)',
        pillText: '#2563eb',
      }
  }
}

function computeEdgeGeometry(
  edge: EquityGraphEdge,
  p: PositionedNode,
  c: PositionedNode
): { path: string; labelX: number; labelY: number } {
  const pxCenter = p.x + NODE_W / 2
  const cxCenter = c.x + NODE_W / 2

  // Same layer horizontal arc
  if (p.node.depth === c.node.depth) {
    const goRight = c.x >= p.x
    const x1 = goRight ? p.x + NODE_W : p.x
    const y1 = p.y + NODE_H / 2
    const x2 = goRight ? c.x : c.x + NODE_W
    const y2 = c.y + NODE_H / 2
    const arcLift = -42
    const midX = (x1 + x2) / 2
    const midY = y1 + arcLift
    return {
      path: `M ${x1} ${y1} Q ${midX} ${midY} ${x2} ${y2}`,
      labelX: midX,
      labelY: (y1 + y2) / 2 + arcLift * 0.55,
    }
  }

  // Normal downward edge (parent above child)
  if (p.y < c.y) {
    const x1 = pxCenter
    const y1 = p.y + NODE_H
    const x2 = cxCenter
    const y2 = c.y
    const dy = Math.max(36, (y2 - y1) * 0.5)
    return {
      path: `M ${x1} ${y1} C ${x1} ${y1 + dy}, ${x2} ${y2 - dy}, ${x2} ${y2}`,
      labelX: (x1 + x2) / 2,
      labelY: (y1 + y2) / 2,
    }
  }

  // Upward back-edge (parent visually below child)
  const x1 = pxCenter
  const y1 = p.y
  const x2 = cxCenter
  const y2 = c.y + NODE_H
  const dy = Math.max(36, (y1 - y2) * 0.5)
  return {
    path: `M ${x1} ${y1} C ${x1} ${y1 - dy}, ${x2} ${y2 + dy}, ${x2} ${y2}`,
    labelX: (x1 + x2) / 2,
    labelY: (y1 + y2) / 2,
  }
}

export interface EquityGraphCanvasProps {
  graph: EquityGraphResponse
  canWrite?: boolean
  onSelectNode: (nodeId: number) => void
  onSetRoot: (nodeId: number) => void
  onDiscover?: () => void
  onAddRelation?: () => void
  onImport?: () => void
}

export function EquityGraphCanvas({
  graph,
  canWrite,
  onSelectNode,
  onSetRoot,
  onDiscover,
  onAddRelation,
  onImport,
}: EquityGraphCanvasProps) {
  const containerRef = useRef<HTMLDivElement | null>(null)
  const [scale, setScale] = useState(1)
  const [pan, setPan] = useState({ x: 0, y: 0 })
  const [dragging, setDragging] = useState(false)
  const dragStartRef = useRef<{ x: number; y: number; panX: number; panY: number } | null>(null)
  const didMoveRef = useRef(false)
  const clickTimerRef = useRef<number | null>(null)

  useEffect(() => {
    return () => {
      if (clickTimerRef.current !== null) {
        window.clearTimeout(clickTimerRef.current)
        clickTimerRef.current = null
      }
    }
  }, [])

  const layout = useMemo(() => computeLayout(graph), [graph])

  const fitToView = useCallback(() => {
    const el = containerRef.current
    if (!el) return
    const rect = el.getBoundingClientRect()
    if (rect.width <= 0 || rect.height <= 0) return
    const nextScale = Math.min(
      1.1,
      Math.max(0.35, Math.min((rect.width - 24) / layout.width, (rect.height - 24) / layout.height))
    )
    const panX = (rect.width - layout.width * nextScale) / 2
    const panY = (rect.height - layout.height * nextScale) / 2
    setScale(Number(nextScale.toFixed(2)))
    setPan({ x: panX, y: panY })
  }, [layout.width, layout.height])

  useEffect(() => {
    fitToView()
  }, [fitToView, graph.root_id])

  const zoomBy = (factor: number) => {
    const el = containerRef.current
    const rect = el?.getBoundingClientRect()
    setScale((prev) => {
      const next = Math.min(2, Math.max(0.3, Number((prev * factor).toFixed(2))))
      if (rect && prev > 0) {
        const cx = rect.width / 2
        const cy = rect.height / 2
        setPan((p) => ({
          x: cx - ((cx - p.x) / prev) * next,
          y: cy - ((cy - p.y) / prev) * next,
        }))
      }
      return next
    })
  }

  const handlePointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    if (e.button !== 0) return
    didMoveRef.current = false
    const target = e.target as HTMLElement
    if (target.closest('[data-graph-node="true"]')) return
    setDragging(true)
    dragStartRef.current = {
      x: e.clientX,
      y: e.clientY,
      panX: pan.x,
      panY: pan.y,
    }
    e.currentTarget.setPointerCapture(e.pointerId)
  }

  const handlePointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    if (!dragging || !dragStartRef.current) return
    const dx = e.clientX - dragStartRef.current.x
    const dy = e.clientY - dragStartRef.current.y
    if (Math.abs(dx) > 3 || Math.abs(dy) > 3) {
      didMoveRef.current = true
    }
    setPan({
      x: dragStartRef.current.panX + dx,
      y: dragStartRef.current.panY + dy,
    })
  }

  const handlePointerUp = (e: React.PointerEvent<HTMLDivElement>) => {
    if (dragging) {
      setDragging(false)
      dragStartRef.current = null
      try {
        e.currentTarget.releasePointerCapture(e.pointerId)
      } catch {
        // ignore if already released
      }
    }
  }

  const onlyRoot = graph.nodes.length <= 1 && graph.edges.length === 0

  return (
    <div className="space-y-3">
      <div className="relative overflow-hidden rounded-xl border bg-card">
        {/* Top-left legend */}
        <div className="pointer-events-none absolute left-3 top-3 z-10 flex flex-wrap items-center gap-2 rounded-lg border bg-background/85 px-2.5 py-1.5 text-[11px] text-muted-foreground backdrop-blur-xs">
          <span className="inline-flex items-center gap-1">
            <span className="h-2 w-2 rounded-full bg-amber-500" /> 上游控股/股东
          </span>
          <span className="inline-flex items-center gap-1">
            <span className="h-2 w-2 rounded-full bg-primary" /> 当前中心
          </span>
          <span className="inline-flex items-center gap-1">
            <span className="h-2 w-2 rounded-full bg-sky-500" /> 下游子公司/关联
          </span>
          <span className="hidden text-muted-foreground/75 sm:inline">
            · 单击节点看详情 · 双击设为中心 · 拖拽平移
          </span>
        </div>

        {/* Top-right zoom controls */}
        <div className="absolute right-3 top-3 z-10 flex items-center gap-1 rounded-lg border bg-background/85 p-1 backdrop-blur-xs">
          <Button
            type="button"
            variant="ghost"
            size="icon"
            className="h-7 w-7"
            title="缩小"
            onClick={() => zoomBy(0.85)}
          >
            <ZoomOut className="h-3.5 w-3.5" />
          </Button>
          <span className="w-11 text-center font-mono text-[11px] tabular-nums text-muted-foreground">
            {Math.round(scale * 100)}%
          </span>
          <Button
            type="button"
            variant="ghost"
            size="icon"
            className="h-7 w-7"
            title="放大"
            onClick={() => zoomBy(1.18)}
          >
            <ZoomIn className="h-3.5 w-3.5" />
          </Button>
          <Button
            type="button"
            variant="ghost"
            size="icon"
            className="h-7 w-7"
            title="自适应居中"
            onClick={fitToView}
          >
            <Maximize2 className="h-3.5 w-3.5" />
          </Button>
        </div>

        {/* Interactive SVG viewport */}
        <div
          ref={containerRef}
          onPointerDown={handlePointerDown}
          onPointerMove={handlePointerMove}
          onPointerUp={handlePointerUp}
          onPointerCancel={handlePointerUp}
          className={`h-[480px] w-full select-none overflow-hidden sm:h-[540px] ${
            dragging ? 'cursor-grabbing' : 'cursor-grab'
          }`}
          style={{
            backgroundImage:
              'radial-gradient(circle, color-mix(in srgb, var(--border) 85%, transparent) 1px, transparent 1px)',
            backgroundSize: '20px 20px',
          }}
        >
          <svg
            width="100%"
            height="100%"
            className="block"
          >
            <defs>
              <marker
                id="arrow-investment"
                markerWidth="8"
                markerHeight="8"
                refX="7"
                refY="4"
                orient="auto"
              >
                <path d="M0,1 L7,4 L0,7 Z" fill="#3b82f6" />
              </marker>
              <marker
                id="arrow-branch"
                markerWidth="8"
                markerHeight="8"
                refX="7"
                refY="4"
                orient="auto"
              >
                <path d="M0,1 L7,4 L0,7 Z" fill="#0ea5e9" />
              </marker>
              <marker
                id="arrow-affiliate"
                markerWidth="8"
                markerHeight="8"
                refX="7"
                refY="4"
                orient="auto"
              >
                <path d="M0,1 L7,4 L0,7 Z" fill="#f59e0b" />
              </marker>
            </defs>

            <g transform={`translate(${pan.x}, ${pan.y}) scale(${scale})`}>
              {/* Horizontal layer bands & left depth labels */}
              {layout.layers.map((layer) => {
                const label =
                  layer.depth === 0
                    ? '当前中心企业'
                    : layer.depth < 0
                    ? `上游控股 (上 ${Math.abs(layer.depth)} 层)`
                    : `下游子公司 (第 ${layer.depth} 层)`
                const accent =
                  layer.depth === 0
                    ? 'var(--primary)'
                    : layer.depth < 0
                    ? '#d97706'
                    : '#0284c7'
                return (
                  <g key={`layer-${layer.depth}`}>
                    <line
                      x1={16}
                      y1={layer.y + NODE_H / 2}
                      x2={layout.width - 16}
                      y2={layer.y + NODE_H / 2}
                      stroke="var(--border)"
                      strokeDasharray="4 6"
                      strokeWidth={1}
                      opacity={0.45}
                    />
                    <rect
                      x={12}
                      y={layer.y + NODE_H / 2 - 14}
                      width={LABEL_COL_W - 12}
                      height={28}
                      rx={8}
                      fill="var(--background)"
                      stroke="var(--border)"
                      strokeWidth={1}
                    />
                    <text
                      x={12 + (LABEL_COL_W - 12) / 2}
                      y={layer.y + NODE_H / 2 + 4}
                      textAnchor="middle"
                      fontSize={11}
                      fontWeight={600}
                      fill={accent}
                    >
                      {label}
                    </text>
                  </g>
                )
              })}

              {/* Edges */}
              {graph.edges.map((edge) => {
                const p = layout.nodeMap.get(edge.parent_id)
                const c = layout.nodeMap.get(edge.child_id)
                if (!p || !c) return null
                const geom = computeEdgeGeometry(edge, p, c)
                const style = edgeColor(edge.relation_type)
                const markerId =
                  edge.relation_type === 'branch'
                    ? 'url(#arrow-branch)'
                    : edge.relation_type === 'affiliate'
                    ? 'url(#arrow-affiliate)'
                    : 'url(#arrow-investment)'
                const label = `${REL_LABELS[edge.relation_type] || edge.relation_type}${
                  edge.holding_ratio > 0 ? ` ${edge.holding_ratio}%` : ''
                }`
                const pillW = Math.max(66, label.length * 8.5 + 16)
                return (
                  <g key={`edge-${edge.id}`}>
                    <path
                      d={geom.path}
                      fill="none"
                      stroke={style.stroke}
                      strokeWidth={1.8}
                      strokeDasharray={style.dashed ? '5 4' : undefined}
                      markerEnd={markerId}
                      opacity={0.85}
                    />
                    <rect
                      x={geom.labelX - pillW / 2}
                      y={geom.labelY - 10}
                      width={pillW}
                      height={20}
                      rx={10}
                      fill="var(--background)"
                      stroke={style.stroke}
                      strokeWidth={1}
                      opacity={0.96}
                    />
                    <text
                      x={geom.labelX}
                      y={geom.labelY + 3.5}
                      textAnchor="middle"
                      fontSize={10}
                      fontWeight={500}
                      fill={style.stroke}
                    >
                      {label}
                    </text>
                  </g>
                )
              })}

              {/* Nodes */}
              {layout.nodes.map(({ node, x, y }) => {
                const isRoot = node.id === graph.root_id
                const isUpstream = node.depth < 0
                const topBar = isRoot
                  ? 'var(--primary)'
                  : isUpstream
                  ? '#f59e0b'
                  : '#0ea5e9'
                const borderColor = isRoot ? 'var(--primary)' : 'var(--border)'
                const metaLine = node.credit_code || node.region || node.legal_person || '暂未录入信用代码'
                return (
                  <g
                    key={`node-${node.id}`}
                    data-graph-node="true"
                    transform={`translate(${x}, ${y})`}
                    className="cursor-pointer"
                    onClick={() => {
                      if (didMoveRef.current) return
                      if (clickTimerRef.current !== null) {
                        window.clearTimeout(clickTimerRef.current)
                      }
                      const nodeId = node.id
                      clickTimerRef.current = window.setTimeout(() => {
                        clickTimerRef.current = null
                        onSelectNode(nodeId)
                      }, 220)
                    }}
                    onDoubleClick={(e) => {
                      e.stopPropagation()
                      if (clickTimerRef.current !== null) {
                        window.clearTimeout(clickTimerRef.current)
                        clickTimerRef.current = null
                      }
                      onSetRoot(node.id)
                    }}
                  >
                    <title>
                      {node.name}（点击查看详情，双击设为中心）
                    </title>
                    <rect
                      width={NODE_W}
                      height={NODE_H}
                      rx={10}
                      fill="var(--card)"
                      stroke={borderColor}
                      strokeWidth={isRoot ? 2 : 1.2}
                    />
                    <path
                      d={`M0,10 Q0,0 10,0 L${NODE_W - 10},0 Q${NODE_W},0 ${NODE_W},10 L${NODE_W},5 L0,5 Z`}
                      fill={topBar}
                    />
                    <text
                      x={12}
                      y={28}
                      fontSize={13}
                      fontWeight={600}
                      fill="var(--foreground)"
                    >
                      {truncateText(node.name, 20)}
                    </text>
                    {/* Status pill */}
                    <rect
                      x={NODE_W - 50}
                      y={16}
                      width={38}
                      height={16}
                      rx={4}
                      fill="var(--muted)"
                    />
                    <text
                      x={NODE_W - 31}
                      y={27.5}
                      textAnchor="middle"
                      fontSize={9.5}
                      fill="var(--muted-foreground)"
                    >
                      {truncateText(node.status || '存续', 4)}
                    </text>
                    <text
                      x={12}
                      y={50}
                      fontSize={10.5}
                      fill="var(--muted-foreground)"
                      fontFamily="ui-monospace, SFMono-Regular, Menlo, monospace"
                    >
                      {truncateText(metaLine, 24)}
                    </text>
                    <line
                      x1={12}
                      y1={66}
                      x2={NODE_W - 12}
                      y2={66}
                      stroke="var(--border)"
                      strokeWidth={1}
                    />
                    <text
                      x={12}
                      y={86}
                      fontSize={10.5}
                      fill="var(--muted-foreground)"
                    >
                      {`控股 ${node.parent_count ?? 0} · 子 ${node.subsidiary_count ?? 0} · ICP ${node.icp_count} · 资产 ${node.asset_count}`}
                    </text>
                  </g>
                )
              })}
            </g>
          </svg>
        </div>
      </div>

      {onlyRoot && (
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-dashed bg-muted/20 px-4 py-3 text-xs text-muted-foreground">
          <div>
            当前企业暂未建立上下游关联关系。可使用右侧入口导入 ENScan 股权表、通过测绘发现同主体备案企业，或手工添加上级控股/下级子公司。
          </div>
          {canWrite && (
            <div className="flex flex-wrap items-center gap-2">
              {onDiscover && (
                <Button variant="outline" size="sm" className="h-7 text-xs" onClick={onDiscover}>
                  <Radar className="h-3.5 w-3.5" /> 测绘发现线索
                </Button>
              )}
              {onImport && (
                <Button variant="outline" size="sm" className="h-7 text-xs" onClick={onImport}>
                  <Upload className="h-3.5 w-3.5" /> 导入 ENScan / Excel
                </Button>
              )}
              {onAddRelation && (
                <Button size="sm" className="h-7 text-xs" onClick={onAddRelation}>
                  <Link2 className="h-3.5 w-3.5" /> 添加关联关系
                </Button>
              )}
            </div>
          )}
        </div>
      )}
    </div>
  )
}
