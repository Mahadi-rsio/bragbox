import { expect, test } from '@playwright/test'
import { randomUUID } from 'node:crypto'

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
  await expect(page.getByRole('alert')).toHaveText('Marketplace is not configured on this Studio.')
  expect((await page.request.get('/api/admin/plugins')).status()).toBe(404)
  await page.getByRole('button', { name: 'Database', exact: true }).click()
  const url = page.getByLabel('PostgreSQL connection URL')
  await url.fill('mysql://user@localhost/test')
  await page.getByRole('button', { name: 'Test connection' }).click()
  await expect(page.getByRole('alert')).toContainText('Enter a PostgreSQL URL')
  const postgres = process.env.PLAYWRIGHT_PLUGIN_DATABASE_URL
  if (postgres) test.setTimeout(90_000)
  if (postgres) {
    await url.fill(postgres)
    await page.getByRole('button', { name: 'Test connection' }).click()
    await expect(page.getByRole('status')).toContainText('connection verified')
    await page.getByRole('button', { name: 'Save connection' }).click()
    await expect(page.getByRole('status')).toContainText('connection saved')
    await expect(url).toHaveCount(0)
  }
  await page.getByRole('button', { name: 'Dashboard' }).click()
  const origin = new URL(page.url()).origin
  const headers = { Origin: origin }
  const createLegacy = await page.request.post('/api/admin/content', { headers, data: { title: 'About our work', kind: 'page' } })
  expect(createLegacy.ok()).toBeTruthy()
  const legacy = await createLegacy.json()
  const upload = await page.request.post('/api/admin/media?name=Banner.png', {
    headers: { ...headers, 'Content-Type': 'application/octet-stream' }, data: await page.screenshot()
  })
  expect(upload.ok()).toBeTruthy()
  const blocks = [{ id: randomUUID(), type: 'core/image', version: 1, props: { src: '/media/' + await upload.json() } }]
  expect((await page.request.get(blocks[0].props.src)).ok()).toBeTruthy()
  const published = await page.request.put(`/api/admin/content/${legacy.id}`, { headers, data: {
    title: legacy.title, slug: 'about', action: 'publish', version: legacy.version,
    document: { schemaVersion: 1, blocks, layout: { columns: 2, gap: 24 } }
  } })
  expect(published.ok()).toBeTruthy()
  expect((await page.request.get('/about')).status()).toBe(404)
  expect((await page.request.get('/blog')).status()).toBe(404)
  const marketplacePack = {
    format: 1, publisher: 'demo', package: 'design', version: '1.0.0', name: 'Design pack',
    description: '', sha256: '0'.repeat(64), blocks: [
      { id: 'cta', label: 'Call to Action', fields: { title: { label: 'Heading', type: 'text', default: 'Explore the project' } } }
    ]
  }
  for (const path of ['**/api/admin/dashboard', '**/api/apps/mobile-studio']) {
    await page.route(path, async route => {
      const response = await route.fetch()
      await route.fulfill({ response, json: { ...await response.json(), marketplaceBlocks: [marketplacePack] } })
    })
  }
  await page.route('**/marketplace-frame/demo/design/1.0.0', route => route.fulfill({
    contentType: 'text/html', headers: { 'Content-Security-Policy': "sandbox allow-scripts; default-src 'none'; script-src 'unsafe-inline'" },
    body: '<h2></h2><script>addEventListener("message", event => { if (event.source !== parent || event.data.type !== "bragbox:render") return; document.querySelector("h2").textContent = event.data.values.title; parent.postMessage({type:"bragbox:resize",height:84},"*"); });</script>'
  }))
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
    { id: 'shared-call-to-action', type: 'market:demo/design/1.0.0/cta', props: {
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
  const canvas = page.frameLocator('.app-builder-canvas iframe').first()
  await expect(canvas.getByText('Anywhere', { exact: true })).toBeVisible()
  const blockFrame = canvas.frameLocator('iframe[title="Call to Action"]')
  await expect(blockFrame.getByRole('heading', { name: 'Explore the project' })).toBeVisible()
  await page.getByRole('button', { name: 'Preview', exact: true }).click()
  await expect(page.frameLocator('iframe[title="Call to Action"]').getByRole('heading', { name: 'Explore the project' })).toBeVisible()
  await page.getByRole('button', { name: 'Edit', exact: true }).click()
  await expect(blockFrame.getByRole('heading', { name: 'Explore the project' })).toBeVisible()
  expect((await page.locator('.app-builder-canvas').boundingBox())!.y).toBeLessThan(205)
  await page.getByText('Blocks', { exact: true }).click()
  const addBlock = page.getByRole('button', { name: 'Add Call to Action', exact: true })
  await addBlock.click()
  await addBlock.click()
  const blockElements = canvas.locator('iframe[title="Call to Action"]')
  await expect(blockElements).toHaveCount(3)
  const drawerBlock = page.getByRole('region', { name: 'Design' }).getByTestId('drawer-item:puck-safe-market_cdemo/design/1.0.0/cta').getByText('Call to Action', { exact: true })
  const targetBlock = blockElements.nth(1)
  await drawerBlock.scrollIntoViewIfNeeded()
  const source = (await drawerBlock.boundingBox())!
  const target = (await targetBlock.boundingBox())!
  await page.mouse.move(source.x + source.width / 2, source.y + source.height / 2)
  await page.mouse.down()
  await page.mouse.move(target.x + target.width / 2, target.y + target.height * 0.8, { steps: 25 })
  await page.mouse.up()
  await expect(blockElements).toHaveCount(4)
  const touch = await page.context().newCDPSession(page)
  await touch.send('Emulation.setTouchEmulationEnabled', { enabled: true })
  const touchSource = (await drawerBlock.boundingBox())!
  const touchTarget = (await blockElements.nth(1).boundingBox())!
  const start = { x: touchSource.x + touchSource.width / 2, y: touchSource.y + touchSource.height / 2 }
  const end = { x: touchTarget.x + touchTarget.width / 2, y: touchTarget.y + touchTarget.height * 0.8 }
  await touch.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [start] })
  await expect(canvas.locator('[data-puck-dragging]')).toHaveCount(1)
  for (let step = 1; step <= 18; step++) {
    await touch.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [{
      x: start.x + (end.x - start.x) * step / 18, y: start.y + (end.y - start.y) * step / 18
    }] })
  }
  await touch.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] })
  await touch.send('Emulation.setTouchEmulationEnabled', { enabled: false })
  await touch.detach()
  await expect(blockElements).toHaveCount(5)
  await page.getByText('Blocks', { exact: true }).click()
  await canvas.getByText('Anywhere', { exact: true }).click()
  await page.getByText('Fields', { exact: true }).click()
  await page.getByRole('textbox', { name: 'Tagline' }).fill('Built on mobile')
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(360)
  await page.getByRole('button', { name: 'Publish app', exact: true }).click()
  await expect(page.getByRole('status').filter({ hasText: 'App published' })).toBeVisible()
  const publishedApp = await (await page.request.get(`/api/admin/apps/${id}`)).json()
  const addedBlocks = JSON.parse(publishedApp.live).shared.filter((node: { type: string }) => node.type === 'market:demo/design/1.0.0/cta')
  expect(addedBlocks).toHaveLength(5)
  expect(new Set(addedBlocks.map((node: { id: string }) => node.id)).size).toBe(5)
  await editorNavigation.getByRole('button', { name: 'Releases' }).click()
  await expect(page.getByRole('link', { name: 'Open live app' })).toHaveAttribute('href', '/apps/mobile-studio/')
  await expect(page.getByRole('button', { name: /Restore version / })).toBeVisible()
  await page.goto('/apps/mobile-studio/')
  await expect(page.locator('.app-header-block')).toContainText('Built on mobile')
  const publishedBlocks = page.locator('iframe[title="Call to Action"]')
  await expect(publishedBlocks).toHaveCount(5)
  for (let index = 0; index < 5; index++) {
    await expect(publishedBlocks.nth(index).contentFrame().getByRole('heading', { name: 'Explore the project' })).toBeVisible()
  }
  await expect(page.locator('.app-footer-block').getByRole('link', { name: 'Contact' })).toHaveAttribute('href', 'mailto:hello@example.test')
  await page.setViewportSize({ width: 1280, height: 800 })
  await page.goto('/admin')
  await page.getByRole('button', { name: 'Apps', exact: true }).click()
  const mobileApp = page.locator('[data-slot=card]').filter({ has: page.getByRole('heading', { name: 'Mobile studio', exact: true }) })
  page.once('dialog', dialog => dialog.accept())
  await mobileApp.getByRole('button', { name: 'Delete app', exact: true }).click()
  await expect(mobileApp).toHaveCount(0)
  expect((await page.request.get(`/api/admin/apps/${id}`)).status()).toBe(404)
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

      await page.goto('/apps/team-tasks/?signin=1')
      await page.getByLabel('Email', { exact: true }).fill('admin@example.test')
      await page.getByLabel('Password', { exact: true }).fill('browser-test-password')
      await page.getByRole('button', { name: 'Sign in', exact: true }).click()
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
