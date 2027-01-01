import type { GraphView } from '@shared/graphView'
import { useLiveLoad, type LiveLoad } from './useLiveLoad'

export function useGraph(): LiveLoad<GraphView> {
  return useLiveLoad('graph', () => window.api.loadGraph(), {
    what: 'o grafo',
    on: { tasks: true },
    firstError: 'state'
  })
}
