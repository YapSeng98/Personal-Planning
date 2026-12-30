#!/usr/bin/env python3
"""Add one day's motivation post to this feed (the Planner reads feed.json; see its
frontend/src/lib/motivation.ts). Run it in a checkout of the motivation-feed branch:

  python3 add_post.py --date 2026-12-30 --picture post.png \
      --headline "..." --body "..." --action "..." [--at 2026-12-30T07:44:00+08:00]

Running it again for the same day replaces that day in the feed; a Planner that already
added the day keeps its note. Days older than KEEP_DAYS leave the feed (the notes stay:
each holds its own picture). It changes files only: commit and push are yours.
"""
import argparse, datetime as dt, json, pathlib, sys
from PIL import Image

HERE = pathlib.Path(__file__).resolve().parent
FEED = HERE / 'feed.json'
SIZE = (720, 900)
KEEP_DAYS = 30
MAX_BYTES = 200 * 1024  # the note syncs whole, picture included (the app refuses over 400 KB)
KL = dt.timezone(dt.timedelta(hours=8))

a = argparse.ArgumentParser()
for name in ('date', 'picture', 'headline', 'body', 'action'):
    a.add_argument('--' + name, required=True)
a.add_argument('--at')
a = a.parse_args()

day = dt.date.fromisoformat(a.date)
at = dt.datetime.fromisoformat(a.at) if a.at else dt.datetime.now(KL)
if at.tzinfo is None:
    sys.exit('--at needs a time zone, like +08:00')
if abs((at.astimezone(KL).date() - day).days) > 1:
    sys.exit(f'--date {day} and the publish time {at} are more than a day apart')
if not a.headline.strip() or '*' in a.headline:
    sys.exit('the headline is empty or still has * marks')

im = Image.open(a.picture).convert('RGB')
im.thumbnail(SIZE, Image.LANCZOS)
name = f'{day}.webp'
for q in (75, 60, 45):
    im.save(HERE / name, 'WEBP', quality=q, method=6)
    if (HERE / name).stat().st_size <= MAX_BYTES:
        break
else:
    sys.exit('the picture is still too big')

posts = json.loads(FEED.read_text())['posts'] if FEED.exists() else []
posts = [p for p in posts if p['date'] != str(day)]
posts.append({'date': str(day), 'at': int(at.timestamp() * 1000), 'title': a.headline.strip(),
              'body': a.body.strip(), 'action': a.action.strip(), 'image': name})
newest = max(dt.date.fromisoformat(p['date']) for p in posts)
posts = sorted((p for p in posts if (newest - dt.date.fromisoformat(p['date'])).days < KEEP_DAYS), key=lambda p: p['date'])
kept = {p['image'] for p in posts}
for f in HERE.glob('????-??-??.webp'):
    if f.name not in kept:
        f.unlink()
FEED.write_text(json.dumps({'v': 1, 'posts': posts}, ensure_ascii=False, indent=1) + '\n')
print(f'{name}: {(HERE / name).stat().st_size // 1024} KB, {im.size[0]}x{im.size[1]}; {len(posts)} day(s) in the feed')
