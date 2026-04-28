import fs from 'node:fs'
import path from 'node:path'
import { homedir } from 'node:os'

const dir = path.join(homedir(), '.claude', 'projects')
const projects = fs.readdirSync(dir).filter((p) => fs.statSync(path.join(dir, p)).isDirectory())

const MAX = 300
let total = { raw: 0, prompts: 0, samples: 0, wall: 0, active: 0 }
const rows = []

for (const proj of projects) {
  const files = fs.readdirSync(path.join(dir, proj)).filter((f) => f.endsWith('.jsonl'))
  for (const f of files) {
    const full = path.join(dir, proj, f)
    const lines = fs.readFileSync(full, 'utf8').split(/\r?\n/).filter(Boolean)
    let raw = 0, prompts = 0, samples = 0, prevTs = null, active = 0, first = null, last = null
    for (const l of lines) {
      let r
      try { r = JSON.parse(l) } catch { continue }
      const ts = r.timestamp
      if (r.type === 'user') {
        raw++
        if (r.isMeta === true || r.isSidechain === true) continue
        const c = r.message && r.message.content
        if (Array.isArray(c) && c.some((x) => x && x.type === 'tool_result')) continue
        prompts++
      }
      if (ts && (r.type === 'user' || r.type === 'assistant')) {
        if (r.type === 'assistant') samples++
        if (prevTs) {
          const gap = (Date.parse(ts) - Date.parse(prevTs)) / 1000
          if (gap > 0 && gap <= MAX) active += gap
        }
        if (!prevTs || ts > prevTs) prevTs = ts
        if (!first) first = ts
        last = ts
      }
    }
    if (!first || !last) continue
    const wall = (Date.parse(last) - Date.parse(first)) / 1000
    if (wall <= 0) continue
    rows.push({ session: f.slice(0, 8), raw, prompts, samples, wall: Math.floor(wall), active: Math.floor(active), share: wall > 0 ? +(active / wall).toFixed(3) : 0 })
    total.raw += raw
    total.prompts += prompts
    total.samples += samples
    total.wall += wall
    total.active += active
  }
}

rows.sort((a, b) => b.wall - a.wall)
console.log('Top 8 sessions by wall duration:')
console.table(rows.slice(0, 8))
console.log('TOTAL across', rows.length, 'sessions:')
console.log({
  raw_user_records: total.raw,
  user_prompts: total.prompts,
  filter_ratio: +(total.raw / total.prompts).toFixed(2),
  assistant_samples: total.samples,
  wall_hours: +(total.wall / 3600).toFixed(1),
  active_hours: +(total.active / 3600).toFixed(1),
  active_share_of_wall: +(total.active / total.wall).toFixed(3)
})
