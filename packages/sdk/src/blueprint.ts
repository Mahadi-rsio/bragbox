import { z } from 'zod'
import type { Application, AppNode, Scalar } from './application'
import { packageName, releasePath, releaseReference, type BlockRelease, type BlueprintIntegration, type PinType } from './marketplace'

const identifier = z.string().min(1).max(160)
const position = { id: identifier, x: z.number().min(-8000).max(8000), y: z.number().min(-8000).max(8000) }
const endpoint = z.object({ node: identifier, pin: identifier })
export const blueprintSchema = z.object({
  version: z.literal(1),
  nodes: z.array(z.discriminatedUnion('kind', [
    z.object({ ...position, kind: z.literal('block'), block: identifier }),
    z.object({ ...position, kind: z.literal('integration'), release: releaseReference, operation: packageName }),
    z.object({ ...position, kind: z.literal('state'), key: identifier }),
    z.object({ ...position, kind: z.literal('setState'), key: identifier })
  ])).max(40),
  edges: z.array(z.object({ kind: z.enum(['data', 'execution']), from: endpoint, to: endpoint })).max(80)
})
export type Blueprint = z.infer<typeof blueprintSchema>
export type BlueprintNode = Blueprint['nodes'][number]
export type BlueprintEdge = Blueprint['edges'][number]
export type BlueprintScalar = Exclude<Scalar, null>
export type BlueprintValues = Record<string, BlueprintScalar>
type Pin = { id: string; type: PinType | 'execution' }
export type BlueprintPorts = { label: string; inputs: Pin[]; outputs: Pin[] }
const execution = (id: string): Pin => ({ id, type: 'execution' })
const data = (fields: Record<string, PinType>, prefix = ''): Pin[] =>
  Object.entries(fields).map(([key, type]) => ({ id: prefix + key, type }))

export function matchesPin(value: unknown, type: PinType) {
  return typeof value === type && (typeof value !== 'number' || Number.isFinite(value)) &&
    (typeof value !== 'string' || value.length <= 4000)
}

export function parseBlueprintValues(value: unknown, fields: Record<string, PinType>): BlueprintValues | undefined {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return
  const entries = Object.entries(value)
  if (entries.length !== Object.keys(fields).length ||
    entries.some(([key, item]) => !Object.hasOwn(fields, key) || !matchesPin(item, fields[key]))) return
  return Object.fromEntries(entries)
}

function* allBlocks(nodes: AppNode[]): Iterable<AppNode> {
  for (const node of nodes) {
    yield node
    if (node.slots) yield* allBlocks([...node.slots.children, ...(node.slots.secondary ?? [])])
  }
}

export function blueprintCatalog(screen: Application['screens'][number], state: Application['state'],
  blocks: BlockRelease[] = [], integrations: BlueprintIntegration[] = []) {
  const ui = new Map([...allBlocks(screen.nodes)].flatMap(node => blocks.flatMap(release => release.blocks
    .filter(block => block.blueprint && node.type === `market:${releasePath(release)}/${block.id}`)
    .map(block => [node.id, block] as const))))
  const operations = new Map(integrations.flatMap(release => Object.entries(release.actions)
    .map(([name, contract]) => [`${releasePath(release)}/${name}`, { release, name, contract }] as const)))
  function ports(node: BlueprintNode): BlueprintPorts | undefined {
    if (node.kind === 'block') {
      const block = ui.get(node.block)
      if (!block?.blueprint) return
      return { label: block.label, inputs: data(block.blueprint.inputs),
        outputs: Object.entries(block.blueprint.events).flatMap(([name, fields]) =>
          [execution(name), ...data(fields, name + '.')]) }
    }
    if (node.kind === 'integration') {
      const operation = operations.get(`${node.release}/${node.operation}`)
      if (!operation) return
      return { label: `${operation.release.name} · ${operation.name}`,
        inputs: [execution('run'), ...data(operation.contract.input, 'input.')],
        outputs: [execution('success'), execution('failure'), { id: 'error', type: 'string' },
          ...data(operation.contract.output, 'output.')] }
    }
    const value = state.find(item => item.key === node.key)?.initial
    const type = typeof value
    if (type !== 'string' && type !== 'number' && type !== 'boolean') return
    return node.kind === 'state' ? { label: node.key, inputs: [], outputs: [{ id: 'value', type }] }
      : { label: `Set ${node.key}`, inputs: [execution('run'), { id: 'value', type }], outputs: [execution('done')] }
  }
  return { ui, operations, ports }
}

export function blueprintIssues(graph: Blueprint, catalog: ReturnType<typeof blueprintCatalog>, complete = true) {
  const issues = new Set<string>()
  const nodes = new Map(graph.nodes.map(node => [node.id, catalog.ports(node)]))
  if (nodes.size !== graph.nodes.length) issues.add('Blueprint node IDs must be unique.')
  const blocks = graph.nodes.flatMap(node => node.kind === 'block' ? [node.block] : [])
  if (new Set(blocks).size !== blocks.length) issues.add('Add each block instance only once.')
  for (const [id, ports] of nodes) if (!ports) issues.add(`Node ${id} references an unavailable block, state variable or integration.`)
  const sources = new Set<string>()
  const targets = new Set<string>()
  for (const edge of graph.edges) {
    const from = nodes.get(edge.from.node)?.outputs.find(pin => pin.id === edge.from.pin)
    const to = nodes.get(edge.to.node)?.inputs.find(pin => pin.id === edge.to.pin)
    if (!from || !to || from.type !== to.type || (from.type === 'execution') !== (edge.kind === 'execution')) {
      issues.add(`Invalid connection from ${edge.from.pin} to ${edge.to.pin}.`)
    }
    const target = JSON.stringify([edge.to.node, edge.to.pin])
    const source = JSON.stringify([edge.from.node, edge.from.pin])
    if (edge.kind === 'data' && targets.has(target)) issues.add('A data input accepts one connection.')
    if (edge.kind === 'execution' && sources.has(source)) issues.add('An execution output accepts one connection.')
    targets.add(target)
    sources.add(source)
  }
  if (complete) for (const node of graph.nodes) {
    if (node.kind === 'block') continue
    for (const pin of nodes.get(node.id)?.inputs ?? []) {
      if (!targets.has(JSON.stringify([node.id, pin.id]))) {
        issues.add(`Connect ${pin.id} on ${nodes.get(node.id)?.label}.`)
      }
    }
  }
  for (const kind of ['data', 'execution']) {
    const visiting = new Set<string>()
    const visited = new Set<string>()
    function cyclic(id: string): boolean {
      if (visiting.has(id)) return true
      if (visited.has(id)) return false
      visiting.add(id)
      const found = graph.edges.some(edge => edge.kind === kind && edge.from.node === id && cyclic(edge.to.node))
      visiting.delete(id)
      visited.add(id)
      return found
    }
    if (graph.nodes.some(node => cyclic(node.id))) issues.add(`Remove the ${kind} cycle.`)
  }
  return [...issues]
}
