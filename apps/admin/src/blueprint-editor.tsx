import { useState } from 'react'
import { Background, Controls, Handle, Position, ReactFlow, ReactFlowProvider, useReactFlow,
  type Connection, type Edge, type Node, type NodeProps, type OnNodesChange, type XYPosition } from '@xyflow/react'
import '@xyflow/react/dist/style.css'
import { Box, Database, PencilLine, Plug, X } from 'lucide-react'
import type { Application } from '../../../packages/sdk/src/application'
import { blueprintCatalog, blueprintIssues, type Blueprint, type BlueprintEdge, type BlueprintNode, type BlueprintPorts } from '../../../packages/sdk/src/blueprint'
import { releasePath, type BlockRelease, type BlueprintIntegration } from '../../../packages/sdk/src/marketplace'
import './blueprint.css'

const empty: Blueprint = { version: 1, nodes: [], edges: [] }
type Port = BlueprintEdge['from']
type GraphNode = Node<{
  ports?: BlueprintPorts
  kind: BlueprintNode['kind']
  source?: Port
  select: (port: Port) => void
  connect: (port: Port) => void
  remove: () => void
}, 'blueprint'>
const icons = { block: Box, integration: Plug, state: Database, setState: PencilLine }
const kinds = { block: 'UI block', integration: 'Integration', state: 'State', setState: 'Set state' }

function FlowNode({ id, data }: NodeProps<GraphNode>) {
  const { ports, source } = data
  const Icon = icons[data.kind]
  const label = ports?.label ?? 'Unavailable node'
  return <article className="blueprint-node">
    <header className="blueprint-node-header">
      <Icon size={16} aria-hidden="true" />
      <div><small>{kinds[data.kind]}</small><strong title={label}>{label}</strong></div>
      <button type="button" className="nodrag" aria-label={`Remove ${label}`} onClick={data.remove}><X size={15} /></button>
    </header>
    {ports && <div className="blueprint-pins">
      {(['inputs', 'outputs'] as const).map(side => <div key={side} className={side}>
        {ports[side].map(pin => {
          const output = side === 'outputs'
          const port = { node: id, pin: pin.id }
          const name = `${label} ${output ? 'output' : 'input'} ${pin.id}, ${pin.type}`
          return <div key={pin.id} className={`blueprint-pin ${pin.type === 'execution' ? 'execution' : 'data'}`}>
            <Handle id={pin.id} type={output ? 'source' : 'target'} position={output ? Position.Right : Position.Left} title={name} />
            <button className="nodrag" type="button" title={name} aria-label={name}
              aria-pressed={output ? source?.node === id && source.pin === pin.id : undefined}
              onClick={() => output ? data.select(port) : data.connect(port)}>{pin.id}</button>
          </div>
        })}
      </div>)}
    </div>}
  </article>
}
const nodeTypes = { blueprint: FlowNode }

type Props = {
  screen: Application['screens'][number]; state: Application['state']; blocks?: BlockRelease[]
  integrations?: BlueprintIntegration[]; change: (graph: Blueprint) => void
  openState: () => void; openDesign: () => void
}

export function BlueprintEditor(props: Props) {
  return <ReactFlowProvider><BlueprintCanvas {...props} /></ReactFlowProvider>
}

function BlueprintCanvas({ screen, state, blocks, integrations, change, openState, openDesign }: Props) {
  const { fitView } = useReactFlow<GraphNode>()
  const graph = screen.blueprint ?? empty
  const catalog = blueprintCatalog(screen, state, blocks, integrations)
  const [choice, choose] = useState('')
  const [source, selectSource] = useState<Port>()
  const [message, setMessage] = useState('')
  const [dragPositions, setDragPositions] = useState<Record<string, XYPosition>>({})
  const byId = new Map(graph.nodes.map(node => [node.id, node]))
  const options: BlueprintNode[] = [
    ...[...catalog.ui.keys()].filter(block => !graph.nodes.some(node => node.kind === 'block' && node.block === block))
      .map(block => ({ kind: 'block' as const, block, id: '', x: 0, y: 0 })),
    ...[...catalog.operations.values()].map(({ release, name }) =>
      ({ kind: 'integration' as const, release: releasePath(release), operation: name, id: '', x: 0, y: 0 })),
    ...state.flatMap(({ key, initial }) => initial === null ? [] : [
      { kind: 'state' as const, key, id: '', x: 0, y: 0 },
      { kind: 'setState' as const, key, id: '', x: 0, y: 0 }
    ])
  ]
  const issues = blueprintIssues(graph, catalog)
  function connect(from: Port | undefined, to: Port) {
    if (!from) return
    const node = byId.get(from.node)
    const target = byId.get(to.node)
    const output = node && catalog.ports(node)?.outputs.find(pin => pin.id === from.pin)
    const input = target && catalog.ports(target)?.inputs.find(pin => pin.id === to.pin)
    if (!output || output.type !== input?.type) {
      setMessage('Choose an input with the same pin type.')
      return
    }
    const edge: BlueprintEdge = { kind: output.type === 'execution' ? 'execution' : 'data', from, to }
    const edges = graph.edges.filter(previous => edge.kind === 'execution'
      ? !(previous.from.node === from.node && previous.from.pin === from.pin)
      : !(previous.to.node === to.node && previous.to.pin === to.pin))
    if (edges.length >= 80) { setMessage('This screen has reached the connection limit.'); return }
    const next = { ...graph, edges: [...edges, edge] }
    const introduced = blueprintIssues(next, catalog, false).find(issue => !blueprintIssues(graph, catalog, false).includes(issue))
    if (introduced) { setMessage(introduced); return }
    change(next)
    selectSource(undefined)
    setMessage('')
  }

  const moveNodes: OnNodesChange<GraphNode> = updates => {
    const moving: Record<string, XYPosition> = {}
    const settled = new Map<string, XYPosition>()
    for (const update of updates) {
      if (update.type !== 'position' || !update.position) continue
      if (update.dragging) moving[update.id] = update.position
      else settled.set(update.id, update.position)
    }
    if (Object.keys(moving).length || settled.size) setDragPositions(previous => {
      const next = { ...previous, ...moving }
      for (const id of settled.keys()) delete next[id]
      return next
    })
    if (settled.size) change({ ...graph, nodes: graph.nodes.map(node =>
      settled.has(node.id) ? { ...node, ...settled.get(node.id)! } : node) })
  }

  function removeNode(id: string) {
    change({ ...graph, nodes: graph.nodes.filter(node => node.id !== id),
      edges: graph.edges.filter(edge => edge.from.node !== id && edge.to.node !== id) })
    if (source?.node === id) selectSource(undefined)
  }

  function connectHandles(connection: Connection) {
    if (connection.sourceHandle && connection.targetHandle) {
      connect({ node: connection.source, pin: connection.sourceHandle }, { node: connection.target, pin: connection.targetHandle })
    }
  }

  const nodes: GraphNode[] = graph.nodes.map(node => ({
    id: node.id, type: 'blueprint', position: dragPositions[node.id] ?? { x: node.x, y: node.y },
    dragHandle: '.blueprint-node-header',
    data: { kind: node.kind, ports: catalog.ports(node), source, select: selectSource,
      connect: port => connect(source, port), remove: () => removeNode(node.id) }
  }))
  const edges: Edge[] = graph.edges.flatMap((edge, index) =>
    byId.has(edge.from.node) && byId.has(edge.to.node) ? [{
      id: String(index), source: edge.from.node, sourceHandle: edge.from.pin,
      target: edge.to.node, targetHandle: edge.to.pin, className: edge.kind
    }] : [])

  return <section aria-label="Blueprint" className="blueprint">
    {!graph.nodes.length && !options.length && <div className="blueprint-empty">
      <h3>No Blueprint nodes available</h3>
      <p>Create a state variable or add a Marketplace block with Blueprint pins to this screen. Active Marketplace integrations also appear in the node picker.</p>
      <div className="blueprint-toolbar">
        <button type="button" onClick={openState}>Create state variable</button>
        <button type="button" onClick={openDesign}>Open Design</button>
      </div>
    </div>}
    <div className="blueprint-toolbar">
      <label>Add node <select disabled={!options.length} value={choice} onChange={event => choose(event.target.value)}>
        <option value="">Choose a block, integration or state</option>
        {options.map((node, index) => <option key={index} value={index}>
          {catalog.ports(node)?.label}{node.kind === 'block' ? ` · ${node.block}` : ''}
        </option>)}
      </select></label>
      <button type="button" disabled={choice === '' || !options[Number(choice)] || graph.nodes.length >= 40} onClick={() => {
        const node = options[Number(choice)]
        const index = graph.nodes.length
        change({ ...graph, nodes: [...graph.nodes, { ...node, id: crypto.randomUUID(),
          x: 24 + (index % 3) * 270, y: 24 + Math.floor(index / 3) * 180 }] })
        choose('')
        void fitView({ padding: 0.18, maxZoom: 1 })
      }}>Add</button>
    </div>
    {source && <p role="status">Connect {source.pin} to an input. <button type="button" onClick={() => selectSource(undefined)}>Cancel</button></p>}
    {message && <p role="alert">{message}</p>}
    <div className="blueprint-canvas">
      <ReactFlow nodes={nodes} edges={edges} nodeTypes={nodeTypes} onNodesChange={moveNodes}
        onConnect={connectHandles} onPaneClick={() => selectSource(undefined)}
        fitView fitViewOptions={{ padding: 0.18, maxZoom: 1 }}
        minZoom={0.1} maxZoom={2} nodeExtent={[[-8000, -8000], [8000, 8000]]}
        connectionRadius={28} deleteKeyCode={null} nodesConnectable edgesReconnectable={false}
        zoomOnScroll={false} preventScrolling={false}
        aria-label="Blueprint canvas">
        <Background gap={18} size={1.2} />
        <Controls showInteractive={false} fitViewOptions={{ padding: 0.18, maxZoom: 1 }} />
      </ReactFlow>
      <div className="blueprint-legend" aria-label="Connection types">
        <span className="execution">Execution</span><span className="data">Data</span>
      </div>
    </div>
    {!!graph.edges.length && <ul className="blueprint-connections" aria-label="Connections">{graph.edges.map((edge, index) => {
      const label = (port: Port) => {
        const node = byId.get(port.node)
        return `${node && catalog.ports(node)?.label || 'Unavailable'}.${port.pin}`
      }
      return <li key={index}>{label(edge.from)} → {label(edge.to)} <button type="button"
        aria-label={`Remove connection ${label(edge.from)} to ${label(edge.to)}`}
        onClick={() => change({ ...graph, edges: graph.edges.filter((_, current) => index !== current) })}>Remove</button></li>
    })}</ul>}
    {!!issues.length && <ul aria-label="Blueprint validation">{issues.map(issue => <li key={issue}>{issue}</li>)}</ul>}
  </section>
}
