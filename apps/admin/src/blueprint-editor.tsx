import { useState, type PointerEvent } from 'react'
import type { Application } from '../../../packages/sdk/src/application'
import { blueprintCatalog, blueprintIssues, type Blueprint, type BlueprintEdge, type BlueprintNode } from '../../../packages/sdk/src/blueprint'
import { releasePath, type BlockRelease, type BlueprintIntegration } from '../../../packages/sdk/src/marketplace'
import './blueprint.css'

const empty: Blueprint = { version: 1, nodes: [], edges: [] }
const nodeWidth = 232
const headerHeight = 40
const pinHeight = 30
type Port = BlueprintEdge['from']
type Move = { node: string; startX: number; startY: number; x: number; y: number }

export function BlueprintEditor({ screen, state, blocks, integrations, change, openState, openDesign }: {
  screen: Application['screens'][number]; state: Application['state']; blocks?: BlockRelease[]
  integrations?: BlueprintIntegration[]; change: (graph: Blueprint) => void
  openState: () => void; openDesign: () => void
}) {
  const graph = screen.blueprint ?? empty
  const catalog = blueprintCatalog(screen, state, blocks, integrations)
  const [choice, choose] = useState('')
  const [source, selectSource] = useState<Port>()
  const [message, setMessage] = useState('')
  const [move, setMove] = useState<Move>()
  const [wire, setWire] = useState<{ x: number; y: number }>()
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
  const width = Math.max(720, ...graph.nodes.map(node => (move?.node === node.id ? move.x : node.x) + nodeWidth + 32))
  const height = Math.max(400, ...graph.nodes.map(node => {
    const ports = catalog.ports(node)
    return (move?.node === node.id ? move.y : node.y) + headerHeight +
      pinHeight * Math.max(1, ports?.inputs.length ?? 0, ports?.outputs.length ?? 0) + 40
  }))

  function point(port: Port, output: boolean) {
    const node = byId.get(port.node)
    if (!node) return
    const pins = catalog.ports(node)?.[output ? 'outputs' : 'inputs']
    const index = pins?.findIndex(pin => pin.id === port.pin) ?? -1
    if (index < 0) return
    const position = move?.node === node.id ? move : node
    return { x: position.x + (output ? nodeWidth : 0), y: position.y + headerHeight + pinHeight * (index + 0.5) }
  }

  function connect(to: Port) {
    if (!source) return
    const node = byId.get(source.node)
    const target = byId.get(to.node)
    const output = node && catalog.ports(node)?.outputs.find(pin => pin.id === source.pin)
    const input = target && catalog.ports(target)?.inputs.find(pin => pin.id === to.pin)
    if (!output || output.type !== input?.type) {
      setMessage('Choose an input with the same pin type.')
      return
    }
    const edge: BlueprintEdge = { kind: output.type === 'execution' ? 'execution' : 'data', from: source, to }
    const edges = graph.edges.filter(previous => edge.kind === 'execution'
      ? !(previous.from.node === source.node && previous.from.pin === source.pin)
      : !(previous.to.node === to.node && previous.to.pin === to.pin))
    if (edges.length >= 80) { setMessage('This screen has reached the connection limit.'); return }
    const next = { ...graph, edges: [...edges, edge] }
    const introduced = blueprintIssues(next, catalog, false).find(issue => !blueprintIssues(graph, catalog, false).includes(issue))
    if (introduced) { setMessage(introduced); return }
    change(next)
    selectSource(undefined)
    setMessage('')
  }

  function startMove(event: PointerEvent<HTMLButtonElement>, node: BlueprintNode) {
    if (event.button !== 0) return
    event.currentTarget.setPointerCapture(event.pointerId)
    setMove({ node: node.id, startX: event.clientX - node.x, startY: event.clientY - node.y, x: node.x, y: node.y })
  }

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
      }}>Add</button>
      <span>Execution · blue</span><span>Data · green</span>
    </div>
    {source && <p role="status">Connect {source.pin} to an input. <button type="button" onClick={() => selectSource(undefined)}>Cancel</button></p>}
    {message && <p role="alert">{message}</p>}
    <div className="blueprint-scroll">
      <div className="blueprint-canvas" style={{ width, height }} onPointerMove={event => {
        if (!source || !event.buttons) return
        const bounds = event.currentTarget.getBoundingClientRect()
        setWire({ x: event.clientX - bounds.left, y: event.clientY - bounds.top })
      }} onPointerUp={() => setWire(undefined)} onPointerLeave={() => setWire(undefined)}>
        <svg width={width} height={height} aria-hidden="true">
          {graph.edges.map((edge, index) => {
            const from = point(edge.from, true)
            const to = point(edge.to, false)
            if (!from || !to) return null
            return <path key={index} className={edge.kind} d={`M ${from.x},${from.y} C ${from.x + 60},${from.y} ${to.x - 60},${to.y} ${to.x},${to.y}`} />
          })}
          {source && wire && (() => {
            const from = point(source, true)
            return from && <path className="execution" d={`M ${from.x},${from.y} L ${wire.x},${wire.y}`} />
          })()}
        </svg>
        {graph.nodes.map(node => {
          const ports = catalog.ports(node)
          const position = move?.node === node.id ? move : node
          return <article key={node.id} className="blueprint-node" style={{ left: position.x, top: position.y, width: nodeWidth }}>
            <header>
              <button type="button" className="blueprint-title" title={ports?.label} onPointerDown={event => startMove(event, node)}
                onPointerMove={event => {
                  if (move?.node !== node.id || !event.currentTarget.hasPointerCapture(event.pointerId)) return
                  setMove({ ...move, x: Math.max(0, Math.min(8000, event.clientX - move.startX)),
                    y: Math.max(0, Math.min(8000, event.clientY - move.startY)) })
                }}
                onPointerUp={() => {
                  if (move?.node === node.id) change({ ...graph, nodes: graph.nodes.map(item =>
                    item.id === node.id ? { ...item, x: move.x, y: move.y } : item) })
                  setMove(undefined)
                }} onPointerCancel={() => setMove(undefined)}>{ports?.label ?? 'Unavailable node'}</button>
              <button type="button" aria-label={`Remove ${ports?.label ?? 'unavailable node'}`} onClick={() => {
                change({ ...graph, nodes: graph.nodes.filter(item => item.id !== node.id),
                  edges: graph.edges.filter(edge => edge.from.node !== node.id && edge.to.node !== node.id) })
                if (source?.node === node.id) selectSource(undefined)
              }}>×</button>
            </header>
            <div className="blueprint-pins">
              <div>{ports?.inputs.map(pin => <button type="button" className={pin.type === 'execution' ? 'execution' : 'data'}
                key={pin.id} title={pin.type} aria-label={`${ports.label} input ${pin.id}, ${pin.type}`}
                onPointerUp={() => { if (wire) connect({ node: node.id, pin: pin.id }) }}
                onClick={() => connect({ node: node.id, pin: pin.id })}>{pin.id}</button>)}</div>
              <div>{ports?.outputs.map(pin => <button type="button" className={pin.type === 'execution' ? 'execution' : 'data'}
                key={pin.id} title={pin.type} aria-label={`${ports.label} output ${pin.id}, ${pin.type}`}
                aria-pressed={source?.node === node.id && source.pin === pin.id}
                onPointerDown={event => {
                  if (event.button === 0) {
                    if (event.currentTarget.hasPointerCapture(event.pointerId)) event.currentTarget.releasePointerCapture(event.pointerId)
                    selectSource({ node: node.id, pin: pin.id })
                  }
                }}
                onClick={() => selectSource({ node: node.id, pin: pin.id })}>{pin.id}</button>)}</div>
            </div>
          </article>
        })}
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
