import type { MarketplaceRelease } from '../../packages/sdk/src/marketplace'
import { releasePath } from '../../packages/sdk/src/marketplace'

const escape = (value: string) => value.replace(/[&<>"]/g, char => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[char]!)

export function catalogPage(releases: MarketplaceRelease[], filter: string, studio: string) {
  const categories = [['', 'All extensions'], ['blocks', 'UI blocks'], ['plugins', 'Plugins']]
  const shown = releases.filter(item => filter === '' || (item.format === 1 ? filter === 'blocks' : filter === 'plugins'))
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>Bragbox Marketplace</title><style>
:root{color-scheme:light;--ink:#142721;--muted:#4a6259;--line:#cedad0;--light:#f4f7ef;--green:#204738;font-family:system-ui,sans-serif;color:var(--ink);background:#fff}
*{box-sizing:border-box}body{margin:0}a{color:inherit}header{border-bottom:1px solid var(--line)}.wrap{width:min(1100px,100% - 2rem);margin-inline:auto}.bar{min-height:64px;display:flex;align-items:center;justify-content:space-between;gap:12px}
.brand{font-weight:800;letter-spacing:-.035em;text-decoration:none;font-size:1.2rem}.studio,.install,.filter{display:inline-flex;align-items:center;min-height:44px;text-decoration:none}.studio{font-weight:650;color:var(--green);font-size:.92rem}
main{padding-block:1.25rem 3rem}.hero{border-radius:1.25rem;background:#e7efd9;padding:clamp(1.25rem,6vw,4rem);margin-bottom:1.4rem}.hero h1{font-size:clamp(2rem,6vw,4rem);line-height:1.025;letter-spacing:-.065em;margin:0 0 .7rem}.hero p{max-width:52ch;line-height:1.55;color:var(--muted);margin:0}
.filters{display:flex;gap:.4rem;flex-wrap:wrap;margin:0 0 1rem}.filter{padding:.45rem .8rem;border:1px solid var(--line);border-radius:6px;font-weight:650;font-size:.88rem}.filter[aria-current]{background:var(--green);color:white;border-color:var(--green)}
.grid{display:grid;grid-template-columns:repeat(auto-fit,minmax(min(100%,270px),1fr));gap:1rem}.card{display:flex;flex-direction:column;gap:.85rem;border:1px solid var(--line);border-radius:1rem;padding:1rem;min-width:0}.card h2,.card p{margin:0}.card h2{font-size:1.25rem;letter-spacing:-.025em}.card p,.meta{color:var(--muted);line-height:1.5}.meta{font-size:.83rem}.contents{display:flex;flex-wrap:wrap;gap:.35rem;list-style:none;margin:0;padding:0}.contents li{background:var(--light);border-radius:5px;padding:.28rem .5rem;font-size:.78rem;overflow-wrap:anywhere}.install{align-self:flex-start;margin-top:auto;padding:.55rem .8rem;border-radius:6px;background:var(--green);color:white;font-size:.9rem;font-weight:700}.install:hover,.filter[aria-current]:hover{background:#2c604b}a:focus-visible{outline:2px solid var(--green);outline-offset:4px}
</style></head><body><header><div class="wrap bar"><a class="brand" href="/">Bragbox Marketplace</a><a class="studio" href="${escape(studio)}">Open Studio</a></div></header>
<main class="wrap"><section class="hero"><h1>Blocks and plugins</h1><p>Find layouts for your app and integrations you can install in Bragbox Studio.</p></section>
<nav class="filters" aria-label="Extension types">${categories.map(([value, label]) => `<a class="filter" href="${value ? '?type=' + value : '/'}"${value === filter ? ' aria-current="page"' : ''}>${label}</a>`).join('')}</nav>
<div class="grid">${shown.map(item => {
  const contents = item.format === 2 ? Object.keys(item.actions) : item.blocks.map(block => block.label)
  const link = new URL(studio)
  link.searchParams.set('extension', releasePath(item))
  return `<article class="card"><small class="meta">${item.format === 1 ? 'UI block pack' : item.format === 2 ? 'Integration' : 'Docker plugin'} · ${escape(item.publisher)} · v${escape(item.version)}</small>
<h2>${escape(item.name)}</h2><p>${escape(item.description)}</p>
<ul class="contents">${contents.map(label => `<li>${escape(label)}</li>`).join('')}</ul><a class="install" href="${escape(link.href)}">View in Studio <span aria-hidden="true"> ↗</span></a></article>`
}).join('') || '<p>No extensions in this category yet.</p>'}</div></main></body></html>`
}
