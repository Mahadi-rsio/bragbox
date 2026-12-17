import { blueprintSchema } from './blueprint'
import { packageName, releaseReference } from './marketplace'
import { z } from 'zod'

const key = z.string().regex(/^[a-z][a-z0-9_-]{0,59}$/)
const scalar = z.union([z.string().max(8000), z.number(), z.boolean(), z.null()])
export type Scalar = z.infer<typeof scalar>
const path = z.string().regex(/^\/(?:[a-z0-9-]+(?:\/[a-z0-9-]+)*)?$/).max(160)
const field = z.object({
  name: key, label: z.string().min(1).max(80),
  type: z.enum(['text', 'number', 'boolean', 'date', 'user', 'select']),
  required: z.boolean().default(false), options: z.array(z.string().max(80)).max(30).default([])
})

export type AppNode = {
  id: string
  type: string
  props: Record<string, Scalar>
  slots?: { children: AppNode[]; secondary?: AppNode[] }
}

const nodeType = z.string().max(100).refine(value => {
  if (!value.startsWith('market:')) return /^[a-z0-9][\w:/-]*$/i.test(value)
  const identity = value.slice('market:'.length)
  const separator = identity.lastIndexOf('/')
  return separator >= 0 && releaseReference.safeParse(identity.slice(0, separator)).success &&
    packageName.safeParse(identity.slice(separator + 1)).success
}, 'Invalid component type.')

const node: z.ZodType<AppNode> = z.object({
  id: z.string().min(1).max(160), type: nodeType,
  props: z.record(z.string().max(80), scalar),
  slots: z.object({ children: z.array(z.lazy(() => node)).max(100), secondary: z.array(z.lazy(() => node)).max(100).optional() }).optional()
})
const action = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('setState'), key, value: scalar }),
  z.object({ kind: z.literal('navigate'), path }),
  z.object({ kind: z.literal('openDialog'), key }),
  z.object({ kind: z.literal('closeDialog'), key }),
  z.object({ kind: z.literal('validateForm') }),
  z.object({ kind: z.literal('showToast'), message: z.string().max(300) }),
  z.object({ kind: z.literal('runQuery'), query: key }),
  z.object({ kind: z.enum(['createRecord', 'updateRecord', 'deleteRecord']), collection: key }),
  z.object({ kind: z.literal('marketplace'), release: releaseReference, operation: packageName, inputs: z.record(packageName, key) }),
  z.object({ kind: z.literal('plugin'), plugin: z.string().regex(/^r2-[a-z0-9-]+$/), operation: key })
])
export type AppAction = z.infer<typeof action>
const unique = (values: string[]) => new Set(values).size === values.length
export const applicationSchema = z.object({
  version: z.literal(1),
  visibility: z.enum(['public', 'members']).optional(),
  screens: z.array(z.object({ path, title: z.string().min(1).max(120), nodes: z.array(node).max(100), blueprint: blueprintSchema.optional() })).min(1).max(50),
  shared: z.array(node).max(100).default([]),
  state: z.array(z.object({ key, scope: z.enum(['screen', 'session', 'url']), initial: scalar })).max(100),
  collections: z.array(z.object({ id: key, label: z.string().min(1).max(80), fields: z.array(field).min(1).max(50) })).max(30),
  queries: z.record(key, z.object({ collection: key, filter: key.optional(), sort: key.optional(), descending: z.boolean().optional() })),
  actions: z.record(key, z.object({ steps: z.array(action).min(1).max(20), onSuccess: key.optional(), onError: key.optional() }))
}).superRefine((doc, ctx) => {
  const issue = (message: string) => ctx.addIssue({ code: 'custom', message })
  if (!unique(doc.screens.map(screen => screen.path)) || !doc.screens.some(screen => screen.path === '/')) issue('Use unique screen paths and include /.')
  if (!unique(doc.state.map(variable => variable.key))) issue('State keys must be unique.')
  if (!unique(doc.collections.map(collection => collection.id))) issue('Collection IDs must be unique.')
  const fields = new Map(doc.collections.map(collection => [collection.id, new Set(collection.fields.map(field => field.name))]))
  for (const collection of doc.collections) {
    if (!unique(collection.fields.map(field => field.name))) issue('Use unique collection fields.')
    if (collection.fields.some(field => field.type === 'select' && !field.options.length)) issue('Select fields need options.')
  }
  for (const query of Object.values(doc.queries)) {
    const collection = fields.get(query.collection)
    if (!collection || (query.filter && !collection.has(query.filter)) || (query.sort && !collection.has(query.sort))) issue('Query references an unknown collection field.')
  }
  for (const flow of Object.values(doc.actions)) {
    for (const next of [flow.onSuccess, flow.onError]) if (next && !Object.hasOwn(doc.actions, next)) issue('Action branch references an unknown action.')
    for (const step of flow.steps) {
      if ('collection' in step && !fields.has(step.collection)) issue('Action references an unknown collection.')
      if (step.kind === 'runQuery' && !Object.hasOwn(doc.queries, step.query)) issue('Action references an unknown query.')
    }
  }
  let count = 0
  const ids = new Set<string>()
  function check(nodes: AppNode[], depth: number) {
    for (const item of nodes) {
      count++
      if (depth > 12 || count > 750 || ids.has(item.id)) {
        issue('Use unique block IDs, no more than 750 blocks, and at most 12 levels of nesting.')
        return
      }
      ids.add(item.id)
      if (item.slots) check([...item.slots.children, ...(item.slots.secondary ?? [])], depth + 1)
    }
  }
  check(doc.shared, 1)
  for (const screen of doc.screens) check(screen.nodes, 1)
})
export type Application = z.infer<typeof applicationSchema>
export type Collection = Application['collections'][number]
export type RecordRow = { id: string; values: Record<string, Scalar>; version: number }

export function taskTemplate(): Application {
  const create = (type: string, props: AppNode['props']): AppNode => ({ id: crypto.randomUUID(), type, props })
  return {
    version: 1,
    shared: [create('Navigation', {})],
    screens: [
      { path: '/', title: 'Tasks', nodes: [
        create('Heading', { text: 'Tasks' }),
        create('Filter', { label: 'Status', stateKey: 'status', query: 'tasks' }),
        create('CollectionList', { query: 'tasks', detailPath: '/task' }),
        create('Button', { label: 'New task', action: 'new-task', visibility: '{{role.manager}}' })
      ] },
      { path: '/task', title: 'Task details', nodes: [
        create('Heading', { text: 'Task details' }),
        create('Form', { collection: 'tasks', action: 'edit-task', removeAction: 'remove-task', record: true, submitLabel: 'Save task', removeLabel: 'Delete task' })
      ] },
      { path: '/new', title: 'New task', nodes: [
        create('Heading', { text: 'New task' }),
        create('Form', { collection: 'tasks', action: 'create-task', record: false, submitLabel: 'Save task' })
      ] }
    ],
    state: [{ key: 'status', initial: '', scope: 'url' }],
    collections: [{ id: 'tasks', label: 'Tasks', fields: [
      { name: 'title', label: 'Title', type: 'text', required: true, options: [] },
      { name: 'description', label: 'Description', type: 'text', required: false, options: [] },
      { name: 'status', label: 'Status', type: 'select', required: true, options: ['Open', 'In progress', 'Done'] },
      { name: 'priority', label: 'Priority', type: 'select', required: true, options: ['Normal', 'High', 'Urgent'] },
      { name: 'assignee', label: 'Assignee', type: 'user', required: false, options: [] },
      { name: 'due-date', label: 'Due date', type: 'date', required: false, options: [] }
    ] }],
    queries: { tasks: { collection: 'tasks', filter: 'status' } },
    actions: {
      'new-task': { steps: [{ kind: 'navigate', path: '/new' }] },
      'create-task': { steps: [{ kind: 'validateForm' }, { kind: 'createRecord', collection: 'tasks' }, { kind: 'navigate', path: '/' }] },
      'edit-task': { steps: [{ kind: 'validateForm' }, { kind: 'updateRecord', collection: 'tasks' }, { kind: 'navigate', path: '/' }] },
      'remove-task': { steps: [{ kind: 'deleteRecord', collection: 'tasks' }, { kind: 'navigate', path: '/' }] }
    }
  }
}
