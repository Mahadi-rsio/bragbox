import { expect, test } from 'vitest'
import { applicationSchema, taskTemplate } from '../../packages/sdk/src/application'
import { blueprintCatalog, blueprintIssues, parseBlueprintValues, type Blueprint } from '../../packages/sdk/src/blueprint'

test('Blueprint drafts round trip, while publishing requires current typed and acyclic connections', () => {
  const document = taskTemplate()
  const screen = document.screens[0]
  document.state.push({ key: 'stock', initial: 0, scope: 'screen' })
  const graph: Blueprint = {
    version: 1,
    nodes: [
      { id: 'value', kind: 'state', key: 'stock', x: 0, y: 0 },
      { id: 'set', kind: 'setState', key: 'stock', x: 190, y: 0 },
      { id: 'lookup', kind: 'integration', release: 'demo/inventory/1.0.0', operation: 'lookup', x: 380, y: 0 }
    ],
    edges: [
      { kind: 'data', from: { node: 'value', pin: 'value' }, to: { node: 'set', pin: 'value' } },
      { kind: 'execution', from: { node: 'set', pin: 'done' }, to: { node: 'lookup', pin: 'run' } },
      { kind: 'execution', from: { node: 'lookup', pin: 'success' }, to: { node: 'set', pin: 'run' } },
      { kind: 'data', from: { node: 'value', pin: 'value' }, to: { node: 'lookup', pin: 'input.sku' } }
    ]
  }
  screen.blueprint = graph
  expect(applicationSchema.parse(JSON.parse(JSON.stringify(document))).screens[0].blueprint).toEqual(graph)
  const integration = { name: 'Inventory', publisher: 'demo', package: 'inventory', version: '1.0.0',
    actions: { lookup: { input: { sku: 'string' as const }, output: { stock: 'number' as const } } } }
  const catalog = blueprintCatalog(screen, document.state, [], [integration])
  expect(blueprintIssues(graph, catalog)).toEqual([
    'Invalid connection from value to input.sku.', 'Remove the execution cycle.'
  ])
  expect(blueprintIssues(graph, blueprintCatalog(screen, document.state)))
    .toContain('Node lookup references an unavailable block, state variable or integration.')
})

test('Blueprint payloads require all and only declared fields with finite scalar values', () => {
  const fields = { sku: 'string' as const, stock: 'number' as const, listed: 'boolean' as const }
  expect(parseBlueprintValues({ sku: 'SKU-200', stock: 0, listed: false }, fields))
    .toEqual({ sku: 'SKU-200', stock: 0, listed: false })
  expect(parseBlueprintValues({ sku: 'SKU-200', stock: Infinity, listed: true }, fields)).toBeUndefined()
  expect(parseBlueprintValues({ sku: 'SKU-200', stock: 0, extra: false }, fields)).toBeUndefined()
})
