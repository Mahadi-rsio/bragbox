import { createRoot } from 'react-dom/client'
import { designBlocks } from './blocks'

const mount = document.getElementById('block')!
const root = createRoot(mount)
window.addEventListener('message', event => {
  if (event.source !== parent || event.data?.type !== 'bragbox:render') return
  const entry = Object.entries(designBlocks).find(([key]) => key.toLowerCase() === event.data.block)
  if (entry) {
    const Component = entry[1].render
    root.render(<Component {...event.data.values} />)
  }
})
new ResizeObserver(() => parent.postMessage({ type: 'bragbox:resize', height: mount.getBoundingClientRect().height }, '*')).observe(mount)
