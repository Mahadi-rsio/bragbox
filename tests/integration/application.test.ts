import { expect, test } from 'vitest'
import { appConfig, fromPuck, toPuck } from '../../apps/admin/src/app-config'
import { applicationSchema, taskTemplate, type AppNode } from '../../packages/sdk/src/application'

test('round-trips nested slots, unavailable blocks and stable IDs through Puck', () => {
  const blocks: AppNode[] = [{
    id: 'layout', type: 'Tabs', props: { firstLabel: 'Tasks', secondLabel: 'Other', hidden: false },
    slots: {
      children: [{ id: 'existing', type: 'cms:1:core/heading', props: { text: 'Tasks' } }],
      secondary: [{ id: 'unavailable', type: 'cms:2:r2-example/signup', props: { title: 'Keep my data', count: 2 } }]
    }
  }]
  expect(fromPuck(toPuck(blocks))).toEqual(blocks)
  const config = appConfig([blocks])
  expect(config.components['puck-safe-cms_c2_cr2-example/signup'].label).toBe('Unavailable component')
})

test('rejects invalid query, action and duplicate block references', () => {
  const template = taskTemplate()
  expect(applicationSchema.safeParse(template).success).toBe(true)
  template.queries.tasks.filter = 'unknown-field'
  template.actions['create-task'].onError = 'missing-action'
  template.screens[0].nodes.push(template.screens[0].nodes[0])
  const invalid = applicationSchema.safeParse(template)
  expect(invalid.success).toBe(false)
  if (!invalid.success) expect(invalid.error.issues.map(issue => issue.message)).toEqual([
    'Query references an unknown collection field.',
    'Action branch references an unknown action.',
    'Use unique block IDs, no more than 750 blocks, and at most 12 levels of nesting.'
  ])
})
