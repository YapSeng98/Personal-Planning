// npm run test:motivation — the daily motivation feed's rules (src/lib/motivationFeed.ts): which posts
// are taken, and that nothing in the public feed can reach a note as markup. Needs Node 22.18+ (runs the .ts as is).
import { parseFeed, noteHtmlOf, noteTitle, FEED_DAYS } from '../src/lib/motivationFeed.ts'

let fails = 0
const check = (name, ok, extra = '') => { if (!ok) fails++; console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${!ok && extra ? ` — ${extra}` : ''}`) }
const at = (d) => Date.parse(`${d}T00:00:00Z`)
const post = (date, o = {}) => ({ date, at: at(date), title: 'T ' + date, body: 'B', action: 'A', image: `${date}.webp`, ...o })
const feed = (...posts) => ({ v: 1, posts })
const days = (j, today = '2026-12-30') => parseFeed(j, today).map((p) => p.date).join(',')

check('oldest first, whatever the order in the file', days(feed(post('2026-12-30'), post('2026-12-28'), post('2026-12-29'))) === '2026-12-28,2026-12-29,2026-12-30')
check('a day after today waits', days(feed(post('2026-12-30'), post('2026-12-31'))) === '2026-12-30')
check(`${FEED_DAYS} days back, no more`, days(feed(post('2026-12-17'), post('2026-12-16'))) === '2026-12-17')
check('the window is shorter than the 30 days a deletion is remembered', FEED_DAYS < 30)
check('across a new year', days(feed(post('2026-12-31')), '2027-01-02') === '2026-12-31')
check('one post per day', parseFeed(feed(post('2026-12-30'), post('2026-12-30', { title: 'second' })), '2026-12-30').length === 1)
check('a wrong shape is empty, not an error', [null, [], {}, 'x', { v: 2, posts: [post('2026-12-30')] }, { v: 1, posts: 'x' }, feed(null, 5, 'x')].every((j) => parseFeed(j, '2026-12-30').length === 0))
check('bad days, no title and a time far from the day are left out', days(feed(post('2026-02-31'), post('30-12-2026'), post('2026-12-30', { title: ' ' }), post('2026-12-29', { at: 5 }), post('2026-12-28', { at: 'x' }))) === '')
check("a picture must be a plain file name next to the feed", parseFeed(feed(post('2026-12-30', { image: '../x.webp' }), post('2026-12-29', { image: 'https://e.vil/x.png' }), post('2026-12-28', { image: 'a.svg' })), '2026-12-30').every((p) => p.image === undefined))
const evil = parseFeed(feed(post('2026-12-30', { title: '<img src=x onerror=alert(1)>', body: 'a <b>b</b>\n\n"q" & c', action: '</p><script>1</script>' })), '2026-12-30')[0]
const html = noteHtmlOf(evil, 'data:image/webp;base64,AAAA')
check('words are escaped', !/<script|<img src=x/.test(html) && html.includes('&lt;script&gt;') && html.includes('a &lt;b&gt;b&lt;/b&gt;'), html)
check('body lines become paragraphs', html.includes('</p><p>&quot;q&quot; &amp; c</p>'))
check('only a base64 picture is embedded', html.startsWith('<p><img src="data:image/webp;base64,AAAA"') && !noteHtmlOf(evil, 'https://x/y.png').includes('<img') && !noteHtmlOf(evil, 'data:image/svg+xml;base64,AAAA').includes('<img'))
check('the page is named by its day', noteTitle(evil) === '2026-12-30')
console.log(fails ? `\n${fails} failed` : '\nall passed')
process.exit(fails ? 1 : 0)
