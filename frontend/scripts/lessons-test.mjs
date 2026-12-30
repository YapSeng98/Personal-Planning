// npm run test:lessons — the daily trading lessons' feed rules (src/lib/lessonFeed.ts): which days are
// looked for, and that nothing in the public feed can reach a note as markup. Needs Node 22.18+ (runs the .ts as is).
import { wantedDays, parseLesson, lessonHtml, lessonTitle, LATE_DAYS } from '../src/lib/lessonFeed.ts'

let fails = 0
const check = (name, ok, extra = '') => { if (!ok) fails++; console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${!ok && extra ? ` — ${extra}` : ''}`) }
const idx = (...days) => ({ v: 1, days })
const want = (...a) => wantedDays(...a).join(',')
const les = (o = {}) => ({ v: 1, date: '2026-12-30', at: Date.parse('2026-12-30T07:40:00+08:00'), n: 8, title: 'T', body: 'B', ask: 'Q?', svg: '<svg xmlns="http://www.w3.org/2000/svg"/>', ...o })
const parse = (o) => parseLesson(les(o), '2026-12-30')

check('first time: every past lesson, oldest first', want(idx('2026-12-30', '2026-12-23', '2026-12-24'), '2027-06-01') === '2026-12-23,2026-12-24,2026-12-30')
check('a day after today waits', want(idx('2026-12-30', '2026-12-31'), '2026-12-30') === '2026-12-30')
check('days the account has passed: only the late window', want(idx('2026-12-23', '2027-01-10', '2027-01-20'), '2027-01-20', '2027-01-19') === '2027-01-10,2027-01-20')
check('after two months away nothing is missed', want(idx('2026-12-23', '2027-01-01', '2027-03-01'), '2027-03-01', '2026-12-31') === '2027-01-01,2027-03-01')
check('the late window is shorter than the 30 days a deletion is remembered', LATE_DAYS < 30)
check('a day listed twice counts once', want(idx('2026-12-30', '2026-12-30'), '2026-12-30') === '2026-12-30')
check('a wrong index is empty, not an error', [null, [], {}, 'x', { v: 2, days: ['2026-12-30'] }, { v: 1, days: 'x' }, idx(null, 5, '30-12-2026', '2026-02-31', '../x')].every((j) => wantedDays(j, '2026-12-30').length === 0))
check('a good lesson is taken', parse()?.n === 8)
check('a wrong lesson is left out', [{ v: 2 }, { date: '2026-12-29' }, { title: ' ' }, { body: '' }, { n: 'x' }, { at: 5 }, { at: 'x' }].every((o) => parse(o) === null) && [null, 'x', []].every((j) => parseLesson(j, '2026-12-30') === null))
check('something else than a drawing is left off', parse({ svg: '<script>1</script>' }).svg === undefined && parse({ svg: '<svg>' + 'x'.repeat(60_000) }).svg === undefined && !lessonHtml(parse({ svg: 5 })).includes('<img'))
const evil = lessonHtml(parse({ title: '"><script>1</script>', body: 'a **<b onclick=x>** & c\n\n- **One:** x\n- two', ask: '<img src=x onerror=alert(1)>', svg: '<svg onload="alert(1)">\u00e9</svg>' }))
check('words are escaped, the drawing stays inside its picture', !/<script|<img src=x|onload|<b onclick/.test(evil) && evil.includes('<b>&lt;b onclick=x&gt;</b> &amp; c'), evil)
check('bullets become one list', evil.includes('<ul><li><b>One:</b> x</li><li>two</li></ul>'), evil)
check('the drawing survives whole', Buffer.from(/base64,([^"]+)/.exec(evil)[1], 'base64').toString() === '<svg onload="alert(1)">\u00e9</svg>')
check('the page is named by its day, then the lesson', lessonTitle(parse({ title: 'Trend lines' })) === '2026-12-30 Lesson 8: Trend lines')
console.log(fails ? `\n${fails} failed` : '\nall passed')
process.exit(fails ? 1 : 0)
