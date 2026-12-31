import { useCallback, useEffect, useMemo, useRef, useState, type CSSProperties, type ReactNode } from 'react'
import { Button } from '@carbon/react'
import { CenterToFit, Link as LinkIcon, Maximize, Minimize, Upload, ZoomIn, ZoomOut } from '@carbon/icons-react'
import type { EquityGraphEdge, EquityGraphNode, EquityGraphResponse } from '@/types'

// Colours come from Carbon tokens so the graph follows the light/dark theme.
const UPSTREAM = 'var(--cds-support-warning)'
const DOWNSTREAM = 'var(--cds-support-success)'
const CENTER = 'var(--cds-interactive)'
const EDGE_INVESTMENT = 'var(--cds-link-primary)'
const EDGE_BRANCH = 'var(--cds-support-success)'
const EDGE_AFFILIATE = 'var(--cds-text-secondary)'

const NODE_W = 224
const NODE_H = 104
const H_GAP = 42
const V_GAP = 108
const LABEL_COL_W = 148
const PAD_X = 48
const PAD_Y = 48

/** Below this the names on the nodes stop being comfortable to read. */
const READABLE = 0.8
const MIN_SCALE = 0.3
const MAX_SCALE = 2

/** Automatic: readable, around the current enterprise. All: everything. Manual: as the user left it. */
type Framing = 'auto' | 'all' | 'manual'

const clamp = (value: number, low: number, high: number) => Math.min(high, Math.max(low, value))

/** Where the drawing goes along one axis: centred if it fits, else showing `focus` without a gap at either end. */
function place(view: number, drawing: number, focusStart: number, focusSize: number, rootStart: number, rootSize: number) {
  if (drawing <= view) return (view - drawing) / 2
  const [start, size] = focusSize <= view ? [focusStart, focusSize] : [rootStart, rootSize]
  return clamp(view / 2 - (start + size / 2), view - drawing, 0)
}

export function ExpandButton({ expanded, onClick }: { expanded: boolean; onClick: () => void }) {
  return (
    <Button
      className="vl-graph-expand"
      kind="ghost"
      size="sm"
      hasIconOnly
      renderIcon={expanded ? Minimize : Maximize}
      iconDescription={expanded ? '退出全屏 (Esc)' : '全屏查看图谱'}
      tooltipAlignment="end"
      onClick={onClick}
    />
  )
}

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

function edgeColor(relType: string): { stroke: string; dashed?: boolean } {
  switch (relType) {
    case 'branch':
      return { stroke: EDGE_BRANCH }
    case 'affiliate':
      return { stroke: EDGE_AFFILIATE, dashed: true }
    default:
      return { stroke: EDGE_INVESTMENT }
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
  /** The key to the colours, shown beside the zoom controls so that it never covers a node. */
  legend?: ReactNode
  expanded: boolean
  onToggleExpanded: () => void
  onSelectNode: (nodeId: number) => void
  onSetRoot: (nodeId: number) => void
  onAddRelation?: () => void
  onImport?: () => void
}

export function EquityGraphCanvas({
  graph,
  canWrite,
  legend,
  expanded,
  onToggleExpanded,
  onSelectNode,
  onSetRoot,
  onAddRelation,
  onImport,
}: EquityGraphCanvasProps) {
  const containerRef = useRef<HTMLDivElement | null>(null)
  const [view, setViewState] = useState({ scale: 1, x: 0, y: 0 })
  const viewRef = useRef(view)
  const framing = useRef<Framing>('auto')
  // the size of the box the last time it was looked at, kept across entering and leaving full screen
  const boxSize = useRef({ w: 0, h: 0 })
  const [dragging, setDragging] = useState(false)
  // fingers (or the mouse button) down on the graph
  const pointers = useRef(new Map<number, { x: number; y: number }>())
  const didMoveRef = useRef(false)
  const clickTimerRef = useRef<number | null>(null)

  const setView = (next: { scale: number; x: number; y: number }) => {
    viewRef.current = next
    setViewState(next)
  }

  useEffect(() => {
    return () => {
      if (clickTimerRef.current !== null) {
        window.clearTimeout(clickTimerRef.current)
        clickTimerRef.current = null
      }
    }
  }, [])

  const layout = useMemo(() => computeLayout(graph), [graph])

  const frame = useCallback(
    (how: Exclude<Framing, 'manual'>) => {
      const el = containerRef.current
      if (!el) return
      const rect = el.getBoundingClientRect()
      if (rect.width <= 0 || rect.height <= 0) return
      framing.current = how
      // on first sight only what is above the fold counts, so the current enterprise lands there
      const onScreen = window.innerHeight - (rect.top + window.scrollY)
      const height = how === 'auto' && !expanded ? clamp(onScreen, Math.min(240, rect.height), rect.height) : rect.height
      const whole = Math.min((rect.width - 24) / layout.width, (height - 24) / layout.height)

      const root = layout.nodeMap.get(graph.root_id)
      if (how === 'all' || whole >= READABLE || !root) {
        const scale = Number(clamp(whole, MIN_SCALE, 1.1).toFixed(2))
        setView({ scale, x: (rect.width - layout.width * scale) / 2, y: (height - layout.height * scale) / 2 })
        return
      }

      // too big to show whole: keep it readable around the current enterprise and what touches it
      const near = [root]
      for (const e of graph.edges) {
        const other = e.parent_id === graph.root_id ? e.child_id : e.child_id === graph.root_id ? e.parent_id : null
        const found = other === null ? undefined : layout.nodeMap.get(other)
        if (found) near.push(found)
      }
      const left = Math.min(...near.map((n) => n.x))
      const top = Math.min(...near.map((n) => n.y))
      const right = Math.max(...near.map((n) => n.x + NODE_W))
      const bottom = Math.max(...near.map((n) => n.y + NODE_H))
      const s = READABLE
      setView({
        scale: s,
        x: place(rect.width, layout.width * s, left * s - 8, (right - left) * s + 16, root.x * s, NODE_W * s),
        y: place(height, layout.height * s, top * s - 8, (bottom - top) * s + 16, root.y * s, NODE_H * s),
      })
    },
    [layout, graph, expanded]
  )

  // Fit once per graph, and again when the box changes size unless the user has taken over.
  useEffect(() => {
    framing.current = 'auto'
  }, [layout])

  useEffect(() => {
    const el = containerRef.current
    if (!el) return
    // how much room is left under whatever sits above the graph; the stylesheet does the rest
    const measure = () => {
      if (expanded) return
      const top = el.getBoundingClientRect().top + window.scrollY
      el.style.setProperty('--vl-graph-space', `${Math.round(window.innerHeight - top - 16)}px`)
    }
    const refit = () => {
      measure()
      const { width: w, height: h } = el.getBoundingClientRect()
      if (framing.current !== 'manual') frame(framing.current)
      else if (boxSize.current.w) {
        // hold the middle of what the user was looking at
        const v = viewRef.current
        setView({ scale: v.scale, x: v.x + (w - boxSize.current.w) / 2, y: v.y + (h - boxSize.current.h) / 2 })
      }
      boxSize.current = { w, h }
    }
    refit()

    const sizes = new ResizeObserver(refit)
    sizes.observe(el)
    // the scope panel, the figures and the like push the graph down without resizing it
    const above = new ResizeObserver(measure)
    const page = el.closest('.vl-content')
    if (page) above.observe(page)
    window.addEventListener('resize', refit)
    return () => {
      sizes.disconnect()
      above.disconnect()
      window.removeEventListener('resize', refit)
    }
  }, [frame, expanded])

  /** Zoom by `factor`, keeping the point (cx, cy) of the box where it is. */
  const zoomBy = (factor: number, cx?: number, cy?: number) => {
    const rect = containerRef.current?.getBoundingClientRect()
    if (!rect) return
    const v = viewRef.current
    const scale = clamp(v.scale * factor, MIN_SCALE, MAX_SCALE)
    const [px, py] = [cx ?? rect.width / 2, cy ?? rect.height / 2]
    framing.current = 'manual'
    setView({ scale, x: px - ((px - v.x) / v.scale) * scale, y: py - ((py - v.y) / v.scale) * scale })
  }

  const handlePointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    if (e.button !== 0) return
    if (pointers.current.size === 0) didMoveRef.current = false
    pointers.current.set(e.pointerId, { x: e.clientX, y: e.clientY })
  }

  const handlePointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    const last = pointers.current.get(e.pointerId)
    if (!last) return
    const here = { x: e.clientX, y: e.clientY }
    // a few pixels of wobble is still a click, so only then take the pointer from the node under it
    if (!didMoveRef.current) {
      if (Math.abs(here.x - last.x) <= 3 && Math.abs(here.y - last.y) <= 3) return
      didMoveRef.current = true
      setDragging(true)
      e.currentTarget.setPointerCapture(e.pointerId)
    }
    const other = [...pointers.current].find(([id]) => id !== e.pointerId)?.[1]
    pointers.current.set(e.pointerId, here)
    if (other) {
      const rect = e.currentTarget.getBoundingClientRect()
      const before = Math.hypot(last.x - other.x, last.y - other.y)
      if (before > 0) {
        zoomBy(
          Math.hypot(here.x - other.x, here.y - other.y) / before,
          (here.x + other.x) / 2 - rect.left,
          (here.y + other.y) / 2 - rect.top
        )
      }
      return
    }
    framing.current = 'manual'
    const v = viewRef.current
    setView({ scale: v.scale, x: v.x + here.x - last.x, y: v.y + here.y - last.y })
  }

  const handlePointerUp = (e: React.PointerEvent<HTMLDivElement>) => {
    pointers.current.delete(e.pointerId)
    if (pointers.current.size === 0) setDragging(false)
  }

  const onlyRoot = graph.nodes.length <= 1 && graph.edges.length === 0

  return (
    <>
      <div className="vl-graph-legendbar">
        {legend}
        <span className="vl-support vl-graph-hint">单击节点看详情 · 双击设为中心 · 拖拽平移</span>
        <div className="vl-graph-zoom">
          <Button kind="ghost" size="sm" hasIconOnly renderIcon={ZoomOut} iconDescription="缩小" onClick={() => zoomBy(0.85)} />
          <span className="vl-support w-11 text-center">{Math.round(view.scale * 100)}%</span>
          <Button kind="ghost" size="sm" hasIconOnly renderIcon={ZoomIn} iconDescription="放大" onClick={() => zoomBy(1.18)} />
          <Button kind="ghost" size="sm" hasIconOnly renderIcon={CenterToFit} iconDescription="自适应居中" onClick={() => frame('all')} />
          <ExpandButton expanded={expanded} onClick={onToggleExpanded} />
        </div>
      </div>

      {/* Interactive SVG viewport */}
      <div
        ref={containerRef}
        onPointerDown={handlePointerDown}
        onPointerMove={handlePointerMove}
        onPointerUp={handlePointerUp}
        onPointerCancel={handlePointerUp}
        onPointerLeave={(e) => !dragging && pointers.current.delete(e.pointerId)}
        style={{ '--vl-graph-content': `${layout.height}px` } as CSSProperties}
        className={`vl-graph-viewport w-full select-none overflow-hidden ${
          dragging ? 'cursor-grabbing' : 'cursor-grab'
        }`}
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
              <path d="M0,1 L7,4 L0,7 Z" style={{ fill: EDGE_INVESTMENT }} />
            </marker>
            <marker
              id="arrow-branch"
              markerWidth="8"
              markerHeight="8"
              refX="7"
              refY="4"
              orient="auto"
            >
              <path d="M0,1 L7,4 L0,7 Z" style={{ fill: EDGE_BRANCH }} />
            </marker>
            <marker
              id="arrow-affiliate"
              markerWidth="8"
              markerHeight="8"
              refX="7"
              refY="4"
              orient="auto"
            >
              <path d="M0,1 L7,4 L0,7 Z" style={{ fill: EDGE_AFFILIATE }} />
            </marker>
          </defs>

          <g transform={`translate(${view.x}, ${view.y}) scale(${view.scale})`}>
            {/* Horizontal layer bands & left depth labels */}
            {layout.layers.map((layer) => {
              const label =
                layer.depth === 0
                  ? '当前中心企业'
                  : layer.depth < 0
                  ? `上游控股 (上 ${Math.abs(layer.depth)} 层)`
                  : `下游子公司 (第 ${layer.depth} 层)`
              const accent = layer.depth === 0 ? CENTER : 'var(--cds-text-secondary)'
              return (
                <g key={`layer-${layer.depth}`}>
                  <line
                    x1={16}
                    y1={layer.y + NODE_H / 2}
                    x2={layout.width - 16}
                    y2={layer.y + NODE_H / 2}
                    stroke="var(--cds-border-subtle-01)"
                    strokeDasharray="4 6"
                    strokeWidth={1}
                    opacity={0.45}
                  />
                  <rect
                    x={12}
                    y={layer.y + NODE_H / 2 - 14}
                    width={LABEL_COL_W - 12}
                    height={28}
                    fill="var(--cds-background)"
                    stroke="var(--cds-border-subtle-01)"
                    strokeWidth={1}
                  />
                  <text
                    x={12 + (LABEL_COL_W - 12) / 2}
                    y={layer.y + NODE_H / 2 + 4}
                    textAnchor="middle"
                    fontSize={12}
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
                    fill="var(--cds-background)"
                    stroke={style.stroke}
                    strokeWidth={1}
                    opacity={0.96}
                  />
                  <text
                    x={geom.labelX}
                    y={geom.labelY + 3.5}
                    textAnchor="middle"
                    fontSize={11}
                    fontWeight={500}
                    fill="var(--cds-text-primary)"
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
              const topBar = isRoot ? CENTER : isUpstream ? UPSTREAM : DOWNSTREAM
              const borderColor = isRoot ? CENTER : 'var(--cds-border-subtle-01)'
              const metaLine = node.credit_code || node.region || node.legal_person || '暂未录入信用代码'
              return (
                <g
                  key={`node-${node.id}`}
                  data-graph-node="true"
                  transform={`translate(${x}, ${y})`}
                  className="vl-graph-node cursor-pointer"
                  tabIndex={0}
                  role="button"
                  aria-label={`${node.name}，查看详情`}
                  onKeyDown={(e) => {
                    if (e.key !== 'Enter' && e.key !== ' ') return
                    // the drawer takes the focus at once; the same key press must not then close it
                    e.preventDefault()
                    onSelectNode(node.id)
                  }}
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
                    className="vl-graph-box"
                    width={NODE_W}
                    height={NODE_H}
                    fill="var(--cds-layer-01)"
                    stroke={borderColor}
                    strokeWidth={isRoot ? 2 : 1.2}
                  />
                  <rect width={NODE_W} height={4} fill={topBar} />
                  <text
                    x={12}
                    y={28}
                    fontSize={14}
                    fontWeight={600}
                    fill="var(--cds-text-primary)"
                  >
                    {truncateText(node.name, 20)}
                  </text>
                  {/* Status pill */}
                  <rect
                    x={NODE_W - 50}
                    y={16}
                    width={38}
                    height={16}
                    fill="var(--cds-layer-accent-01)"
                  />
                  <text
                    x={NODE_W - 31}
                    y={27.5}
                    textAnchor="middle"
                    fontSize={11}
                    fill="var(--cds-text-secondary)"
                  >
                    {truncateText(node.status || '存续', 4)}
                  </text>
                  <text
                    x={12}
                    y={50}
                    fontSize={12}
                    fill="var(--cds-text-secondary)"
                    className="font-mono"
                  >
                    {truncateText(metaLine, 24)}
                  </text>
                  <line
                    x1={12}
                    y1={66}
                    x2={NODE_W - 12}
                    y2={66}
                    stroke="var(--cds-border-subtle-01)"
                    strokeWidth={1}
                  />
                  <text
                    x={12}
                    y={86}
                    fontSize={12}
                    fill="var(--cds-text-secondary)"
                  >
                    {`控股 ${node.parent_count ?? 0} · 子 ${node.subsidiary_count ?? 0} · ICP ${node.icp_count} · 资产 ${node.asset_count}`}
                  </text>
                </g>
              )
            })}
          </g>
        </svg>
      </div>

      {onlyRoot && (
        <div className="vl-graph-note">
          <p className="vl-support">当前企业暂未建立上下游关联关系。可导入 ENScan 股权表，或手工添加上级控股/下级子公司。</p>
          {canWrite && (
            <div className="vl-actions">
              {onImport && (
                <Button kind="ghost" size="sm" renderIcon={Upload} onClick={onImport}>
                  导入 ENScan / Excel
                </Button>
              )}
              {onAddRelation && (
                <Button kind="tertiary" size="sm" renderIcon={LinkIcon} onClick={onAddRelation}>
                  添加关联关系
                </Button>
              )}
            </div>
          )}
        </div>
      )}
    </>
  )
}
