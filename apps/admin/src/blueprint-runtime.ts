import { useMemo, useRef, useState } from 'react'
import type { Application, Scalar } from '../../../packages/sdk/src/application'
import { blueprintCatalog, matchesPin, parseBlueprintValues, type BlueprintValues } from '../../../packages/sdk/src/blueprint'
import type { BlockRelease, BlueprintIntegration } from '../../../packages/sdk/src/marketplace'
import { appRequest } from './app-request'

export function useBlueprint(screen: Application['screens'][number] | undefined, document: Application,
  blocks: BlockRelease[] | undefined, integrations: BlueprintIntegration[] | undefined,
  state: Record<string, Scalar>, setState: (key: string, value: Scalar) => void, slug: string, preview = false) {
  const catalog = useMemo(() => screen && blueprintCatalog(screen, document.state, blocks, integrations),
    [screen, document.state, blocks, integrations])
  const graph = screen?.blueprint
  const [snapshot, setSnapshot] = useState<{ graph: typeof graph; values: Map<string, BlueprintValues> }>()
  const running = useRef(new Set<string>())
  if (!graph || !catalog || !screen) return
  const activeGraph = graph
  const activeCatalog = catalog
  const screenPath = screen.path
  const results = snapshot?.graph === graph ? snapshot.values : undefined
  const nodes = new Map(graph.nodes.map(node => [node.id, node]))

  function input(nodeId: string, pin: string, outputs: Map<string, BlueprintValues> | undefined,
    localState: Record<string, Scalar>) {
    const edge = activeGraph.edges.find(edge => edge.kind === 'data' && edge.to.node === nodeId && edge.to.pin === pin)
    if (!edge) return
    const origin = nodes.get(edge.from.node)
    const value = origin?.kind === 'state' ? localState[origin.key] : outputs?.get(edge.from.node)?.[edge.from.pin]
    const type = origin && activeCatalog.ports(origin)?.outputs.find(pin => pin.id === edge.from.pin)?.type
    if (!type || type === 'execution') return
    if (matchesPin(value, type)) return value as string | number | boolean
    if (preview) return { string: 'Sample value', number: 0, boolean: true }[type]
  }

  return {
    inputs(blockId: string): BlueprintValues | undefined {
      const node = activeGraph.nodes.find(node => node.kind === 'block' && node.block === blockId)
      if (!node) return
      return Object.fromEntries((activeCatalog.ports(node)?.inputs ?? []).flatMap(pin => {
        const value = input(node.id, pin.id, results, state)
        return value === undefined ? [] : [[pin.id, value]]
      }))
    },
    async emit(blockId: string, event: string, payload: unknown) {
      if (preview) return
      const origin = activeGraph.nodes.find(node => node.kind === 'block' && node.block === blockId)
      const events = activeCatalog.ui.get(blockId)?.blueprint?.events
      if (!origin || !events || !Object.hasOwn(events, event)) return
      const values = parseBlueprintValues(payload, events[event])
      if (!values) return
      const localState = { ...state }
      const outputs = new Map<string, BlueprintValues>()
      function publish(node: string, values: BlueprintValues) {
        outputs.set(node, values)
        setSnapshot(previous => {
          const next = new Map(previous?.graph === activeGraph ? previous?.values : undefined)
          next.set(node, values)
          return { graph: activeGraph, values: next }
        })
      }
      publish(origin.id, Object.fromEntries(Object.entries(values).map(([key, value]) => [`${event}.${key}`, value])))
      let endpoint = { node: origin.id, pin: event }
      for (let index = 0; index < activeGraph.nodes.length; index++) {
        const edge = activeGraph.edges.find(edge => edge.kind === 'execution' &&
          edge.from.node === endpoint.node && edge.from.pin === endpoint.pin)
        const node = edge && nodes.get(edge.to.node)
        if (node?.kind === 'setState') {
          const value = input(node.id, 'value', outputs, localState)
          if (value === undefined) return
          localState[node.key] = value
          setState(node.key, value)
          endpoint = { node: node.id, pin: 'done' }
        } else if (node?.kind === 'integration') {
          if (running.current.has(node.id)) return
          running.current.add(node.id)
          const operation = activeCatalog.operations.get(`${node.release}/${node.operation}`)
          try {
            if (!operation) throw new Error('Integration unavailable.')
            const params = Object.fromEntries(Object.keys(operation.contract.input).map(key =>
              [key, input(node.id, 'input.' + key, outputs, localState)]))
            if (!parseBlueprintValues(params, operation.contract.input)) throw new Error('Integration input unavailable.')
            const response = await appRequest<BlueprintValues>(`/apps/${slug}/blueprint`, 'POST',
              { screen: screenPath, node: node.id, values: params })
            publish(node.id, Object.fromEntries(Object.entries(response).map(([key, value]) => ['output.' + key, value])))
            endpoint = { node: node.id, pin: 'success' }
          } catch (error) {
            publish(node.id, { error: error instanceof Error ? error.message : 'The integration failed.' })
            endpoint = { node: node.id, pin: 'failure' }
          } finally {
            running.current.delete(node.id)
          }
        } else break
      }
    }
  }
}
