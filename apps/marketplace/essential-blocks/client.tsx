import { createRoot } from 'react-dom/client'
import { contentPanel, registry, visualPlugins } from './blocks'
import './blocks.css'

const elements = [...registry, ...visualPlugins.map(entry => entry.block), contentPanel]
const mount = document.getElementById('block')!
const root = createRoot(mount)
window.addEventListener('message', event => {
  if (event.source !== parent || event.data?.type !== 'bragbox:render') return
  const block = elements.find(entry => entry.name.replace('/', '-') === event.data.block)
  if (block) root.render(block.render(event.data.values))
})
new ResizeObserver(() => parent.postMessage({ type: 'bragbox:resize', height: mount.getBoundingClientRect().height }, '*')).observe(mount)
