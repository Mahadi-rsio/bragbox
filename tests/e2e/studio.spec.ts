import { expect, test } from '@playwright/test'
import { availableBlocks, makeBlock } from '../../packages/sdk/src/index'

test('set up Studio, verify retired routes, and publish apps', async ({ page }) => {
  await page.goto('/admin')
  await expect(page.getByRole('heading', { name: 'Set up your website' })).toBeVisible()
  await page.getByLabel('Setup key').fill('playwright-local-setup-key')
  await page.getByLabel('Website name').fill('Studio Website')
  await page.getByLabel('Email').fill('admin@example.test')
  await page.getByLabel('Password').fill('browser-test-password')
  await page.getByRole('button', { name: 'Create website' }).click()
  await expect(page.getByRole('heading', { name: 'Sign in to Studio' })).toBeVisible()
  await page.getByLabel('Email').fill('admin@example.test')
  await page.getByLabel('Password').fill('browser-test-password')
  await page.getByRole('button', { name: 'Sign in' }).click()
  await expect(page.getByRole('heading', { name: 'Overview' })).toBeVisible()
  await expect(page.getByRole('button', { name: 'Pages', exact: true })).toHaveCount(0)
  await expect(page.getByRole('button', { name: 'Posts', exact: true })).toHaveCount(0)
  await page.getByRole('button', { name: 'Plugin Store', exact: true }).click()
  const announcement = page.getByRole('article').filter({ hasText: 'Announcement Bar' })
  await announcement.getByRole('button', { name: 'Install', exact: true }).click()
  await expect(announcement.getByText('Active', { exact: true })).toBeVisible()
  if (process.env.PLUGIN_REGISTRY_URL) {
    await expect(announcement.getByText(/R2/)).toBeVisible()
    const dashboard = await (await page.request.get('/api/admin/dashboard')).json()
    expect(dashboard.remotePackages.map((pkg: { id: string }) => pkg.id)).toEqual(expect.arrayContaining(['nova-core', 'announcement']))
    const panel = page.getByRole('article').filter({ hasText: 'Content Panel' })
    await panel.getByRole('button', { name: 'Install', exact: true }).click()
    await expect(panel.getByText('Active', { exact: true })).toBeVisible()
  }
  await page.getByRole('button', { name: 'Database', exact: true }).click()
  const url = page.getByLabel('PostgreSQL connection URL')
  await url.fill('mysql://user@localhost/test')
  await page.getByRole('button', { name: 'Test connection' }).click()
  await expect(page.getByRole('alert')).toContainText('Enter a PostgreSQL URL')
  const postgres = process.env.PLAYWRIGHT_PLUGIN_DATABASE_URL
  const signed = !!(postgres && process.env.PLUGIN_REGISTRY_URL && process.env.PLUGIN_SIGNING_PUBLIC_KEYS)
  if (postgres) test.setTimeout(90_000)
  if (postgres) {
    await url.fill(postgres)
    await page.getByRole('button', { name: 'Test connection' }).click()
    await expect(page.getByRole('status')).toContainText('connection verified')
    await page.getByRole('button', { name: 'Save connection' }).click()
    await expect(page.getByRole('status')).toContainText('connection saved')
    await expect(url).toHaveCount(0)
    await page.getByRole('button', { name: 'Plugin Store', exact: true }).click()
    const contact = page.getByRole('article').filter({ hasText: 'Contact Form' })
    await contact.getByRole('button', { name: 'Install', exact: true }).click()
    await expect(contact.getByText('Active', { exact: true })).toBeVisible()
    for (const name of ['Newsletter Signup', 'Feedback Collection']) {
      const plugin = page.getByRole('article').filter({ hasText: name })
      await plugin.getByRole('button', { name: 'Install', exact: true }).click()
      await expect(plugin.getByText('Active', { exact: true })).toBeVisible()
    }
    if (signed) {
      const waitlist = page.getByRole('article').filter({ hasText: 'Launch Waitlist' })
      await waitlist.getByRole('button', { name: 'Install', exact: true }).click()
      await expect(waitlist.getByText('Active', { exact: true })).toBeVisible()
      const dashboard = await (await page.request.get('/api/admin/dashboard')).json()
      const pkg = dashboard.remotePackages.find((item: { id: string }) => item.id === 'r2-launch-waitlist')
      expect(pkg.format).toBe(3)
      expect(pkg.version).toBe('1.0.1')
      expect(pkg).not.toHaveProperty('module')
    }
  }
  await page.getByRole('button', { name: 'Dashboard' }).click()
  const origin = new URL(page.url()).origin
  const headers = { Origin: origin }
  const createLegacy = await page.request.post('/api/admin/content', { headers, data: { title: 'About our work', kind: 'page' } })
  expect(createLegacy.ok()).toBeTruthy()
  const legacy = await createLegacy.json()
  const dashboard = await (await page.request.get('/api/admin/dashboard')).json()
  const definitions = availableBlocks(dashboard.activePlugins, dashboard.remotePackages)
  const block = (label: string, props: Record<string, string> = {}) => {
    const definition = definitions.find(item => item.label === label)!
    const instance = makeBlock(definition.name, definitions)
    return { ...instance, props: { ...instance.props, ...props } }
  }
  const upload = await page.request.post('/api/admin/media?name=Banner.png', {
    headers: { ...headers, 'Content-Type': 'application/octet-stream' }, data: await page.screenshot()
  })
  expect(upload.ok()).toBeTruthy()
  const blocks = [block('Paragraph', { text: 'Made with good intentions.' }),
    block('Announcement Bar', { message: 'New work is available.' }), block('Image', { src: '/media/' + await upload.json() })]
  if (postgres) blocks.push(...['Contact Form', 'Newsletter Signup', 'Feedback Collection'].map(name => block(name)))
  if (signed) blocks.push(block('Launch Waitlist'))
  if (process.env.PLUGIN_REGISTRY_URL) blocks.push(block('Content Panel', { heading: 'Installed from R2' }))
  const published = await page.request.put(`/api/admin/content/${legacy.id}`, { headers, data: {
    title: legacy.title, slug: 'about', action: 'publish', version: legacy.version,
    document: { schemaVersion: 1, blocks, layout: { columns: 2, gap: 24 } }
  } })
  expect(published.ok()).toBeTruthy()
  expect((await page.request.get('/about')).status()).toBe(404)
  expect((await page.request.get('/blog')).status()).toBe(404)
  const extensionApp = await page.request.post('/api/admin/apps', { headers, data: {
    title: 'Extension test', slug: 'extensions-test', template: 'blank'
  } })
  expect(extensionApp.ok()).toBeTruthy()
  const extensionId = (await extensionApp.json()).id
  const fixture = await (await page.request.get(`/api/admin/apps/${extensionId}`)).json()
  const extensionDocument = JSON.parse(fixture.draft)
  extensionDocument.screens[0].nodes = blocks.map(block => ({
    id: block.id, type: `cms:${block.version}:${block.type}`, props: block.props
  }))
  expect((await page.request.put(`/api/admin/apps/${extensionId}`, { headers, data: {
    version: fixture.version, document: extensionDocument, publish: true
  } })).ok()).toBeTruthy()
  await page.goto('/apps/extensions-test/')
  await expect.poll(() => page.locator('.site-image').evaluate(img => (img as HTMLImageElement).naturalWidth)).toBeGreaterThan(0)
  await expect(page.getByText('Made with good intentions.')).toBeVisible()
  await expect(page.getByText('New work is available.')).toBeVisible()
  if (process.env.PLUGIN_REGISTRY_URL) {
    await expect(page.getByRole('heading', { name: 'Installed from R2' })).toBeVisible()
  }
  if (postgres) {
    await page.getByLabel('Name', { exact: true }).fill('A site visitor')
    await page.locator('form[action="/api/contact-form/submit"]').getByLabel('Email', { exact: true }).fill('visitor@example.test')
    await page.getByLabel('Message', { exact: true }).fill('A message saved in PostgreSQL.')
    await page.getByRole('button', { name: 'Send message' }).click()
    await expect(page.getByRole('heading', { name: 'Message sent' })).toBeVisible()
    await page.goto('/admin')
    await page.getByRole('button', { name: 'Plugin Store', exact: true }).click()
    await page.getByRole('article').filter({ hasText: 'Contact Form' }).getByRole('button', { name: 'Open inbox' }).click()
    await expect(page.getByText('A message saved in PostgreSQL.')).toBeVisible()
    for (const email of ['subscriber@example.test', 'SUBSCRIBER@example.test']) {
      await page.goto('/apps/extensions-test/')
      const signup = page.locator('form[action="/api/newsletter-signup/submit"]')
      await signup.getByLabel('Email').fill(email)
      await signup.getByRole('checkbox').check()
      await signup.getByRole('button', { name: 'Subscribe' }).click()
      await expect(page.getByRole('heading', { name: 'Thanks for signing up' })).toBeVisible()
    }
    await page.goto('/apps/extensions-test/')
    const feedback = page.locator('form[action="/api/feedback-collection/submit"]')
    await feedback.getByRole('combobox').selectOption('4')
    await feedback.getByLabel('Comment (optional)', { exact: true }).fill('The site was easy to use.')
    await feedback.getByRole('button', { name: 'Send feedback' }).click()
    await expect(page.getByRole('heading', { name: 'Thanks for your feedback' })).toBeVisible()
    await page.goto('/admin')
    await page.getByRole('button', { name: 'Plugin Store', exact: true }).click()
    await page.getByRole('button', { name: 'View subscribers' }).click()
    await expect(page.getByRole('heading', { name: 'subscriber@example.test', exact: true })).toHaveCount(1)
    await page.getByRole('article').filter({ hasText: 'Feedback Collection' }).getByRole('button', { name: 'Open inbox' }).click()
    await expect(page.getByRole('heading', { name: 'Rating 4 of 5' })).toBeVisible()
    await expect(page.getByText('The site was easy to use.')).toBeVisible()
  }
  if (signed) {
    await page.goto('/apps/extensions-test/')
    const waitlist = page.locator('form[action="/api/extensions/r2-launch-waitlist/submit"]')
    await waitlist.getByLabel('Email').fill('launch@example.test')
    await waitlist.getByRole('button', { name: 'Join the waitlist' }).click()
    await expect(page.getByRole('heading', { name: 'You’re on the waitlist' })).toBeVisible()
    const visitor = await page.context().browser()!.newContext()
    try {
      const protectedResponse = await visitor.request.get(new URL('/api/admin/extensions/r2-launch-waitlist/inbox', page.url()).href)
      expect(protectedResponse.status()).toBe(401)
    } finally { await visitor.close() }
    await page.goto('/admin')
    await page.getByRole('button', { name: 'Plugin Store', exact: true }).click()
    await page.getByRole('article').filter({ hasText: 'Launch Waitlist' }).getByRole('button', { name: 'Open inbox' }).click()
    await expect(page.getByRole('heading', { name: 'launch@example.test', exact: true })).toBeVisible()
  }
  await page.setViewportSize({ width: 360, height: 740 })
  await page.goto('/admin')
  const mobileNavigation = page.getByRole('navigation', { name: 'Studio navigation' })
  await expect(mobileNavigation.getByRole('button', { name: 'Dashboard' })).toHaveAttribute('aria-current', 'page')
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(360)
  const mobileNavBounds = await mobileNavigation.boundingBox()
  expect(mobileNavBounds!.y + mobileNavBounds!.height).toBeGreaterThan(720)
  await mobileNavigation.getByRole('button', { name: 'Apps', exact: true }).click()
  await expect(mobileNavigation.getByRole('button', { name: 'Apps' })).toHaveAttribute('aria-current', 'page')
  await expect(page.getByRole('heading', { name: 'Create an app' })).toBeVisible()
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(360)
  const appResponse = await page.request.post('/api/admin/apps', { headers, data: {
    title: 'Mobile studio', slug: 'mobile-studio', template: 'blank'
  } })
  expect(appResponse.ok()).toBeTruthy()
  const { id } = await appResponse.json()
  const draft = await (await page.request.get(`/api/admin/apps/${id}`)).json()
  const document = JSON.parse(draft.draft)
  document.shared = [
    { id: 'shared-header', type: 'Header', props: { brand: 'Mobile brand', tagline: 'Anywhere', navigation: 'show' } },
    { id: 'shared-call-to-action', type: 'DesignCallToAction', props: {
      title: 'Explore the project', description: 'Read the project notes.',
      linkLabel: 'Project notes', linkUrl: 'https://example.com/notes'
    } },
    { id: 'shared-footer', type: 'Footer', props: { brand: 'Mobile brand', note: 'See you soon', linkLabel: 'Contact', linkUrl: 'mailto:hello@example.test' } }
  ]
  const saved = await page.request.put(`/api/admin/apps/${id}`, { headers, data: { version: draft.version, document, publish: false } })
  expect(saved.ok()).toBeTruthy()
  await page.getByRole('button', { name: 'Dashboard' }).click()
  await page.getByRole('button', { name: 'Apps', exact: true }).click()
  await page.locator('[data-slot=card]').filter({ has: page.getByRole('heading', { name: 'Mobile studio', exact: true }) }).getByRole('button', { name: 'Edit app', exact: true }).click()
  const editorNavigation = page.getByRole('navigation', { name: 'App editor' })
  await expect(page.getByLabel('Invite email')).toBeHidden()
  await expect(page.getByLabel('Variable key')).toBeHidden()
  await editorNavigation.getByRole('button', { name: 'Logic' }).click()
  await expect(page.locator('.app-builder-canvas')).toBeHidden()
  await page.getByRole('navigation', { name: 'Logic tools' }).getByRole('button', { name: 'State' }).click()
  await expect(page.getByLabel('Variable key')).toBeVisible()
  await editorNavigation.getByRole('button', { name: 'Members' }).click()
  await expect(page.getByLabel('Invite email')).toBeVisible()
  await expect(page.getByLabel('Variable key')).toBeHidden()
  await editorNavigation.getByRole('button', { name: 'Design' }).click()
  await page.getByLabel('Active screen').selectOption('@shared')
  const canvas = page.frameLocator('.app-builder-canvas iframe')
  await expect(canvas.getByText('Anywhere', { exact: true })).toBeVisible()
  await expect(canvas.locator('.design-block-cta')).toHaveCSS('background-color', 'rgb(32, 62, 51)')
  await canvas.getByText('Anywhere', { exact: true }).click()
  await page.getByText('Fields', { exact: true }).click()
  await page.getByRole('textbox', { name: 'Tagline' }).fill('Built on mobile')
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(360)
  await page.getByRole('button', { name: 'Publish app', exact: true }).click()
  await expect(page.getByRole('status').filter({ hasText: 'App published' })).toBeVisible()
  await editorNavigation.getByRole('button', { name: 'Releases' }).click()
  await expect(page.getByRole('link', { name: 'Open live app' })).toHaveAttribute('href', '/apps/mobile-studio/')
  await expect(page.getByRole('button', { name: /Restore version / })).toBeVisible()
  await page.goto('/apps/mobile-studio/')
  await expect(page.locator('.app-header-block')).toContainText('Built on mobile')
  await expect(page.locator('.design-block-cta')).toHaveCSS('background-color', 'rgb(32, 62, 51)')
  await expect(page.getByRole('link', { name: 'Project notes' })).toHaveAttribute('href', 'https://example.com/notes')
  await expect(page.locator('.app-footer-block').getByRole('link', { name: 'Contact' })).toHaveAttribute('href', 'mailto:hello@example.test')
  await page.setViewportSize({ width: 1280, height: 800 })
  if (postgres) {
    await page.goto('/admin')
    await page.getByRole('button', { name: 'Apps', exact: true }).click()
    await page.getByLabel('App name').fill('Team tasks')
    await page.getByLabel('App slug').fill('team-tasks')
    await page.getByRole('button', { name: 'Create app' }).click()
    await expect(page.getByLabel('Active screen')).toBeVisible()
    await page.getByRole('button', { name: 'Publish app', exact: true }).click()
    await expect(page.getByRole('status').filter({ hasText: 'App published' })).toBeVisible()
    await page.getByRole('navigation', { name: 'App editor' }).getByRole('button', { name: 'Members' }).click()
    await page.getByLabel('Invite email').fill('task-member@example.test')
    await page.getByRole('button', { name: 'Create invite link' }).click()
    const invitation = page.getByLabel('Invitation link')
    await expect(invitation).toHaveValue(/invite=/)
    const browser = page.context().browser()!
    const memberContext = await browser.newContext()
    try {
      const member = await memberContext.newPage()
      const appErrors: string[] = []
      member.on('console', message => { if (message.type() === 'error') appErrors.push(message.text()) })
      member.on('pageerror', error => appErrors.push(error.message))
      await member.goto(await invitation.inputValue())
      await expect(member.getByRole('heading', { name: 'Accept your invitation' })).toBeVisible()
      await member.getByLabel('Name', { exact: true }).fill('Task Member')
      await member.getByLabel('Password', { exact: true }).fill('test-member-password-123')
      await member.getByRole('button', { name: 'Create account' }).click()
      await expect.poll(async () => {
        if (await member.getByRole('heading', { name: 'Tasks', exact: true }).isVisible()) return 'Tasks'
        return appErrors.join('\n')
      }).toBe('Tasks')
      await expect(member.getByRole('link', { name: 'New task' })).toHaveCount(0)

      await page.goto('/apps/team-tasks/')
      await page.getByRole('button', { name: 'New task', exact: true }).click()
      await page.getByLabel('Title', { exact: true }).fill('Verify task permissions')
      await page.getByLabel('Assignee').selectOption({ label: 'Task Member' })
      await page.getByRole('button', { name: 'Save task' }).click()
      await expect(page.getByRole('link', { name: 'Verify task permissions' })).toBeVisible()

      await member.reload()
      await member.getByRole('link', { name: 'Verify task permissions' }).click()
      await expect(member.getByLabel('Title', { exact: true })).toBeDisabled()
      await member.getByLabel('Status', { exact: true }).selectOption('Done')
      await member.getByRole('button', { name: 'Save task' }).click()
      await expect(member.getByRole('cell', { name: 'Done', exact: true })).toBeVisible()
      await member.getByRole('combobox', { name: 'Status' }).selectOption('Open')
      await expect(member.getByText('No records match this view.')).toBeVisible()
      await expect(member).toHaveURL(/status=Open/)
      await member.getByRole('combobox', { name: 'Status' }).selectOption('Done')
      await expect(member.getByRole('link', { name: 'Verify task permissions' })).toBeVisible()
      const forbidden = await member.request.post(new URL('/api/apps/team-tasks/actions/create-task/1', member.url()).href, {
        headers: { Origin: new URL(member.url()).origin }, data: { values: {} }
      })
      expect(forbidden.status()).toBe(403)
    } finally { await memberContext.close() }
  }

})
