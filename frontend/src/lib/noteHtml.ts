/** Notes went from plain-text to rich HTML (bold/italic/lists/inline images).
    Old records hold plain text — `isHtml` (DrawingNote.format === 'html')
    says which one `raw` is; guessing from content is unreliable since plain
    text can itself contain '<word>'-shaped substrings (placeholders like
    <guid>, comparisons like a < b) that a heuristic would mistake for markup
    and silently swallow. */
export function toEditorHtml(raw: string, isHtml: boolean): string {
  if (isHtml) return cleanNoteHtml(raw)
  return raw
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/\n/g, '<br>')
}

/** A note's words alone — no markup, no pictures (a pasted picture is a long
    run of encoded text inside the note that searches would otherwise match),
    entities decoded, whitespace collapsed. */
export function noteText(raw: string, isHtml: boolean): string {
  const text = isHtml
    ? raw.replace(/<img\b[^>]*>/gi, ' ').replace(/<(br|\/p|\/div|\/li|\/h\d)\b[^>]*>/gi, ' ').replace(/<[^>]*>/g, '')
    : raw
  return text
    .replace(/&nbsp;/g, ' ').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/&amp;/g, '&')
    .replace(/\s+/g, ' ').trim()
}

/* ---- Cleaning a note's HTML before it goes on screen --------------------
   A note's HTML reaches innerHTML (the editor) and the Notes list's
   thumbnails. Only the owner's own typing writes it today, but a note can
   also come from a backup file, the AI, or (later) another app, and a
   crafted one (`<img src=x onerror=…>`) would run as the Planner, with the
   sign-in it shares with Daily Brief. So every note is cleaned on the way
   to the screen: the tags the editor and an ordinary paste make stay (bold,
   lists, headings, links, pictures, tables), anything that can run code or
   load a page goes (scripts, on… handlers, javascript: links, frames,
   forms, SVG), unknown tags give way to their text. The parse is inert
   (DOMParser: nothing runs, no picture loads). Cleaning clean HTML gives the
   same HTML back, so the editor's change check stays quiet. */

/** Gone with everything inside. */
const DROP = new Set([
  'script', 'style', 'template', 'noscript', 'noembed', 'noframes', 'iframe', 'frame', 'frameset',
  'object', 'embed', 'applet', 'param', 'xmp', 'plaintext', 'textarea', 'title', 'select', 'option',
  'button', 'input', 'form', 'link', 'meta', 'base', 'head', 'svg', 'math', 'video', 'audio',
  'canvas', 'source', 'track', 'picture', 'portal', 'dialog', 'slot',
])
/** Kept, with only their attributes listed here (plus a cleaned style). */
const KEEP: Record<string, string[]> = {
  a: ['href', 'title'], img: ['src', 'alt', 'title', 'width', 'height'],
  ol: ['start', 'reversed', 'type'], li: ['value'], td: ['colspan', 'rowspan'], th: ['colspan', 'rowspan'],
}
for (const tag of [
  'p', 'div', 'span', 'br', 'hr', 'b', 'strong', 'i', 'em', 'u', 's', 'strike', 'del', 'ins', 'sub', 'sup',
  'mark', 'small', 'code', 'pre', 'kbd', 'blockquote', 'q', 'cite', 'ul', 'dl', 'dt', 'dd',
  'h1', 'h2', 'h3', 'h4', 'h5', 'h6', 'table', 'thead', 'tbody', 'tfoot', 'tr', 'caption',
  'colgroup', 'col', 'figure', 'figcaption',
]) KEEP[tag] ??= []
/** Inline style: only looks, never placement (a pasted `position: fixed`
    could cover the app). A picture keeps its size (the editor's resize). */
const STYLE_OK = /^(color|background-color|font-weight|font-style|text-decoration(-\w+)*|text-align|vertical-align)$/
const IMG_STYLE_OK = /^(width|height|max-width)$/

/** Recent results, most recently used last, kept under a total size: a note
    with pictures is hundreds of KB, and a count alone would keep tens of MB
    alive after leaving Notes. */
const cleaned = new Map<string, string>()
const CACHE_CHARS = 2_000_000
let cachedChars = 0

/** A note's HTML with only safe markup left. Remembers recent results: the
    Notes list cleans every thumbnail on each draw. */
export function cleanNoteHtml(raw: string): string {
  const hit = cleaned.get(raw)
  if (hit !== undefined) {
    cleaned.delete(raw)
    cleaned.set(raw, hit)
    return hit
  }
  const body = new DOMParser().parseFromString(raw, 'text/html').body
  cleanChildren(body)
  const out = body.innerHTML
  const size = raw.length + out.length
  if (size <= CACHE_CHARS / 4) {
    cleaned.set(raw, out)
    cachedChars += size
    for (const [k, v] of cleaned) {
      if (cachedChars <= CACHE_CHARS) break
      cleaned.delete(k)
      cachedChars -= k.length + v.length
    }
  }
  return out
}

function cleanChildren(parent: Node) {
  for (const node of Array.from(parent.childNodes)) {
    if (node.nodeType === Node.TEXT_NODE) continue
    if (node.nodeType !== Node.ELEMENT_NODE) { node.remove(); continue } // comments and the like
    const el = node as Element
    const tag = el.localName
    if (el.namespaceURI !== 'http://www.w3.org/1999/xhtml' || DROP.has(tag)) { el.remove(); continue }
    const keep = KEEP[tag]
    if (!keep) { // unknown: its contents stay, cleaned
      cleanChildren(el)
      el.replaceWith(...Array.from(el.childNodes))
      continue
    }
    for (const { name } of Array.from(el.attributes)) {
      if (name !== 'style' && !keep.includes(name)) el.removeAttribute(name)
    }
    if (tag === 'a' && !safeUrl(el.getAttribute('href'), /^(https?|mailto|tel)$/)) el.removeAttribute('href')
    if (tag === 'img' && !safeUrl(el.getAttribute('src'), /^(https|data)$/, true)) { el.remove(); continue }
    cleanStyle(el as HTMLElement, tag === 'img')
    cleanChildren(el)
  }
}

/** Whether a link / picture address uses an allowed scheme. Browsers ignore
    spaces and control characters inside a scheme (`java\tscript:`), so they
    are dropped before looking. A picture must have an address; a `data:`
    one must be an image. */
function safeUrl(url: string | null, schemes: RegExp, isImg = false): boolean {
  if (url === null) return !isImg
  // oxlint-disable-next-line no-control-regex -- control characters are what it removes
  const bare = url.replace(/[\u0000- \u007f-\u009f]/g, '')
  const scheme = /^([a-z][a-z0-9+.-]*):/i.exec(bare)?.[1].toLowerCase()
  if (!scheme) return !isImg && !bare.startsWith('//') // relative link: stays on this site
  if (!schemes.test(scheme)) return false
  return scheme !== 'data' || /^data:image\//i.test(bare)
}

function cleanStyle(el: HTMLElement, isImg: boolean) {
  if (!el.hasAttribute('style')) return
  const st = el.style
  for (let i = st.length - 1; i >= 0; i--) {
    const prop = st[i]
    const ok = STYLE_OK.test(prop) || (isImg && IMG_STYLE_OK.test(prop))
    if (!ok || /url\(|expression|javascript:/i.test(st.getPropertyValue(prop))) st.removeProperty(prop)
  }
  if (!st.length) el.removeAttribute('style')
}
