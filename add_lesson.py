#!/usr/bin/env python3
"""Add one day's trading lesson to this feed (the Planner reads it; see its
frontend/src/lib/lessons.ts). Run it in a checkout of the lessons-feed branch:

  python3 add_lesson.py --date 2026-12-30 --number 8 --title "Break of structure" \\
      --body body.txt --svg diagram.svg --ask "..." [--at 2026-12-30T07:40:00+08:00]

body.txt: plain text; a line starting "- " is a bullet, **words** are bold. No links.
diagram.svg: the drawing as it was made for the chat; its classes and colours are given a
light sheet here, so it reads the same in every look. Leave --svg out only if there is none.
Running it again for the same day replaces that day in the feed; a Planner that already has
the day keeps its note. It changes files only: commit and push are yours. Python 3 alone.
"""
import argparse, datetime as dt, json, pathlib, re, sys
import xml.etree.ElementTree as ET

HERE = pathlib.Path(__file__).resolve().parent
KL = dt.timezone(dt.timedelta(hours=8))
NS = 'http://www.w3.org/2000/svg'
TAGS = {'svg', 'g', 'defs', 'marker', 'title', 'desc', 'line', 'polyline', 'polygon', 'path', 'rect', 'circle', 'ellipse', 'text', 'tspan'}
ATTRS = set('''class id x y x1 y1 x2 y2 dx dy cx cy r rx ry width height points d transform viewBox role
  fill fill-opacity fill-rule stroke stroke-width stroke-dasharray stroke-linecap stroke-linejoin stroke-opacity opacity
  text-anchor dominant-baseline font-size font-weight font-style letter-spacing
  marker-start marker-mid marker-end markerWidth markerHeight refX refY orient markerUnits'''.split())
VARS = {'text-primary': '#1B1B1F', 'text-secondary': '#55565E', 'text-muted': '#7A7B84', 'surface-1': '#FFFFFF', 'surface-2': '#EEF0F4',
        'border': '#D5D8DF', 'text-success': '#3B6D11', 'text-warning': '#854F0B', 'text-danger': '#A32D2D', 'text-accent': '#185FA5'}
RAMPS = {'purple': ('#EEEDFE', '#534AB7', '#3C3489'), 'teal': ('#D5F2E8', '#0F6E56', '#085041'), 'coral': ('#FAE0D6', '#993C1D', '#712B13'),
         'pink': ('#FBEAF0', '#993556', '#72243E'), 'gray': ('#F1EFE8', '#5F5E5A', '#444441'), 'blue': ('#E6F1FB', '#185FA5', '#0C447C'),
         'green': ('#DDEDC8', '#3B6D11', '#27500A'), 'amber': ('#FAEEDA', '#854F0B', '#633806'), 'red': ('#FBDCDC', '#A32D2D', '#791F1F')}
SHAPES = ('rect', 'circle', 'ellipse', 'polygon', 'path')
CSS = ('text{font-family:Inter,-apple-system,system-ui,"Segoe UI",Roboto,Arial,sans-serif;fill:#1B1B1F}'
       '.t{font-size:14px}.ts{font-size:12px;fill:#55565E}.th{font-size:14px;font-weight:500}'
       '.arr{stroke:#7A7B84;stroke-width:1.5;fill:none}.leader{stroke:#9A9BA3;stroke-width:1;stroke-dasharray:4 4;fill:none}')
PAD = 14
MAX = 60_000


def sheet(source: str) -> str:
    """The chat's drawing on its own light sheet, with nothing in it but plain shapes and words."""
    source = re.sub(r'var\(--([a-z0-9-]+)[^)]*\)', lambda m: VARS.get(m[1], '#1B1B1F'), source.strip())
    if '<!' in source or '<?' in source:
        sys.exit('the diagram has a doctype or comment: give the bare <svg>')
    root = ET.fromstring(source)
    used = set()
    for el in root.iter():
        tag = el.tag.replace('{%s}' % NS, '')
        if tag not in TAGS:
            sys.exit(f'the diagram has a <{tag}>: only plain SVG shapes and words can be used')
        el.tag = tag
        for k, v in list(el.attrib.items()):
            bad_url = 'url(' in v and not re.fullmatch(r'url\(#[\w-]+\)', v)
            if k not in ATTRS or bad_url or 'context-' in v:
                print(f'left out: {tag} {k}="{v[:40]}"', file=sys.stderr)
                del el.attrib[k]
        used |= {c[2:] for c in el.get('class', '').split() if c.startswith('c-')}
    if root.tag != 'svg' or not root.get('viewBox'):
        sys.exit('the diagram needs <svg viewBox="…">')
    x, y, w, h = map(float, root.get('viewBox').split())
    css = CSS + ''.join(f'{",".join(f"{s}.c-{c},.c-{c}>{s}" for s in SHAPES)}{{fill:{f};stroke:{s_}}}.c-{c}>text{{fill:{t}}}'
                        for c, (f, s_, t) in RAMPS.items() if c in used)
    n = lambda v: f'{v:g}'
    root.attrib = {'xmlns': NS, 'viewBox': ' '.join(map(n, (x - PAD, y - PAD, w + 2 * PAD, h + 2 * PAD))),
                   'width': n(round((w + 2 * PAD) * 1.3)), 'height': n(round((h + 2 * PAD) * 1.3)), 'role': 'img'}
    extra = [ET.Element('style'), ET.Element('rect', {'x': n(x - PAD), 'y': n(y - PAD), 'width': n(w + 2 * PAD), 'height': n(h + 2 * PAD), 'fill': '#F6F7F9'})]
    extra[0].text = css
    if 'url(#arrow)' in source and not any(e.get('id') == 'arrow' for e in root.iter()):
        defs = ET.Element('defs')
        m = ET.SubElement(defs, 'marker', {'id': 'arrow', 'viewBox': '0 0 10 10', 'refX': '8', 'refY': '5', 'markerWidth': '6', 'markerHeight': '6', 'orient': 'auto-start-reverse'})
        ET.SubElement(m, 'path', {'d': 'M2 1L8 5L2 9', 'fill': 'none', 'stroke': '#7A7B84', 'stroke-width': '1.5', 'stroke-linecap': 'round', 'stroke-linejoin': 'round'})
        extra.append(defs)
    for i, e in enumerate(extra):
        root.insert(i, e)
    out = ET.tostring(root, encoding='unicode')
    if len(out) > MAX:
        sys.exit('the diagram is too big')
    return out


a = argparse.ArgumentParser()
for name in ('date', 'title', 'body', 'ask'):
    a.add_argument('--' + name, required=True)
a.add_argument('--number', type=int, required=True)
a.add_argument('--svg')
a.add_argument('--at')
a = a.parse_args()

day = dt.date.fromisoformat(a.date)
at = dt.datetime.fromisoformat(a.at) if a.at else dt.datetime.now(KL)
if at.tzinfo is None:
    sys.exit('--at needs a time zone, like +08:00')
if abs((at.astimezone(KL).date() - day).days) > 1:
    sys.exit(f'--date {day} and the time it was sent {at} are more than a day apart (give --at)')
body = pathlib.Path(a.body).read_text().strip()
for words in (a.title, body, a.ask):
    if not words.strip():
        sys.exit('the title, the body or the quick check is empty')
    if re.search(r'https?:|www\.|\]\(|claude\.ai', words, re.I):
        sys.exit('there is a link in the words: this file is public, take it out')
if len(a.title) > 200 or len(body) > 6000 or len(a.ask) > 400:
    sys.exit('too long: the Planner takes 200 / 6000 / 400 characters')

lesson = {'v': 1, 'date': str(day), 'at': int(at.timestamp() * 1000), 'n': a.number, 'title': a.title.strip(), 'body': body, 'ask': a.ask.strip()}
if a.svg:
    lesson['svg'] = sheet(pathlib.Path(a.svg).read_text())
index = HERE / 'lessons.json'
days = json.loads(index.read_text())['days'] if index.exists() else []
for d in days:
    if d != str(day) and json.loads((HERE / f'{d}.json').read_text())['n'] == a.number:
        sys.exit(f'lesson {a.number} is already there, on {d}')
(HERE / f'{day}.json').write_text(json.dumps(lesson, ensure_ascii=False, indent=1) + '\n')
days = sorted({*days, str(day)})
index.write_text(json.dumps({'v': 1, 'days': days}, indent=1) + '\n')
print(f'{day}: lesson {a.number}, {(HERE / f"{day}.json").stat().st_size / 1024:.1f} KB; {len(days)} lesson(s) in the feed')
