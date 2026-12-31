import { useState } from 'react'

export type GraphView = 'canvas' | 'list'

/**
 * How the equity relations are shown. Phones start with the list, wider screens with the graph, and
 * each remembers its own choice so picking the list on a phone does not change the desktop. Decided
 * once per visit: turning or resizing the screen does not switch views.
 */
export function useGraphView(): [GraphView, (view: GraphView) => void] {
  const [narrow] = useState(() => window.matchMedia('(max-width: 41.98rem)').matches)
  const key = narrow ? 'vesperlens_graph_view_phone' : 'vesperlens_graph_view'
  const [view, setView] = useState<GraphView>(() => {
    const saved = localStorage.getItem(key)
    return saved === 'canvas' || saved === 'list' ? saved : narrow ? 'list' : 'canvas'
  })
  return [
    view,
    (next) => {
      localStorage.setItem(key, next)
      setView(next)
    },
  ]
}
