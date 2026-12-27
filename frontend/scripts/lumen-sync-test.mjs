// npm run test:lumen — the shared Lumen files are the same bytes in the
// Planner (frontend/src/styles/lumen/) and the Knowledge app (assets/lumen/),
// and as the design's own copy (the mock's shared/ folder) when those are on
// this computer (README §5.1: one token file). KMS_LUMEN / MOCK_LUMEN point
// elsewhere. A missing other copy is reported, not failed; a different one fails.
import { createHash } from 'node:crypto'
import { existsSync, readFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const here = dirname(fileURLToPath(import.meta.url))
const repo = resolve(here, '../..')
const mine = join(repo, 'frontend/src/styles/lumen')
const others = [
  ['Knowledge app', process.env.KMS_LUMEN || resolve(repo, '../Knowledge Management System/assets/lumen')],
  ['design mock', process.env.MOCK_LUMEN || join(repo, '.claude/team/review/mock/hightech/shared')],
]
const FILES = ['tokens.css', 'lumen.css', 'shell.css', 'fonts/sora.woff2', 'fonts/inter.woff2', 'fonts/LICENSE-Sora-OFL.txt', 'fonts/LICENSE-Inter-OFL.txt']
const sha1 = (f) => createHash('sha1').update(readFileSync(f)).digest('hex')

let fails = 0, checked = 0, missing = 0
for (const f of FILES) {
  const p = join(mine, f)
  if (!existsSync(p)) { console.log(`FAIL  ${f}: missing in the Planner`); missing++; continue }
  const h = sha1(p)
  for (const [name, dir] of others) {
    const q = join(dir, f)
    if (!existsSync(dir)) continue
    if (!existsSync(q)) { console.log(`note  ${f}: not in the ${name} copy (${dir})`); continue }
    checked++
    const ok = sha1(q) === h
    if (!ok) fails++
    console.log(`${ok ? 'PASS' : 'FAIL'}  ${f} ${h.slice(0, 10)} = ${name}${ok ? '' : ` (${sha1(q).slice(0, 10)})`}`)
  }
}
for (const [name, dir] of others) if (!existsSync(dir)) console.log(`note  the ${name} copy isn't on this computer (${dir})`)
console.log(`\n${checked - fails}/${checked} identical${fails ? `, ${fails} different` : ''}${missing ? `, ${missing} missing in the Planner` : ''}`)
process.exit(fails || missing ? 1 : 0)
