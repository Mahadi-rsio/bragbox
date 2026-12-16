import { createRoot } from 'react-dom/client'

const mount = document.getElementById('block')!
const root = createRoot(mount)
window.addEventListener('message', event => {
  if (event.source !== parent || event.data?.type !== 'bragbox:render' || event.data.block !== 'hero') return
  const { title, description } = event.data.values
  root.render(<section style={{ padding: '2rem', color: '#202447', background: '#e9eaff', borderRadius: '1rem', fontFamily: 'system-ui' }}>
    <h2>{title}</h2><p>{description}</p>
  </section>)
})
new ResizeObserver(() => parent.postMessage({ type: 'bragbox:resize', height: mount.getBoundingClientRect().height }, '*')).observe(mount)
