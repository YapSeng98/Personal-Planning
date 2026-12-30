#!/bin/sh
# Build the PWA and publish it to GitHub Pages.
# Pages serves the ROOT of main — index.html at root wins over README.md,
# so deploying = copying the fresh build to the repo root and pushing.
set -e
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
SITE="https://yapseng98.github.io/Personal-Planning/"
RUNS="https://api.github.com/repos/YapSeng98/Personal-Planning/actions/runs?per_page=1"

cd "$ROOT"

# Deploy only what's committed. The build takes whatever is in frontend/, so
# uncommitted work there (another tab's, in the shared folder) would go live.
# extension/ too: the build zips it into the site (CR 2026-12-30 S1)
if [ -n "$(git status --porcelain -- frontend extension)" ] && [ -z "$ALLOW_DIRTY" ]; then
  echo "frontend/ or extension/ has uncommitted changes, and they would be deployed:"
  git status --short -- frontend extension
  echo "Commit them first, or deploy what's committed from a clean copy:"
  echo "  git worktree add --detach /tmp/planner-ship main && /tmp/planner-ship/deploy/publish.sh"
  echo "  (then: git worktree remove /tmp/planner-ship && git merge --ff-only origin/main)"
  exit 1
fi
branch=$(git symbolic-ref --short -q HEAD || true)
if [ -n "$branch" ] && [ "$branch" != main ]; then
  echo "On branch $branch: deploy from main (or a clean copy of it)."
  exit 1
fi

# A clean copy (git worktree) has no .env.local or node_modules (both
# ignored): use the main checkout's.
MAIN="$(dirname "$(git rev-parse --path-format=absolute --git-common-dir)")"
# Not .env.local: the site is built with the committed frontend/.env.production, the values QA built with (CR S2).
for f in node_modules; do
  [ -e "frontend/$f" ] || [ ! -e "$MAIN/frontend/$f" ] || ln -s "$MAIN/frontend/$f" "frontend/$f"
done
# tsc -b keeps its cache in node_modules/.tmp. Shared with the main checkout,
# a clean copy's cache would make the main checkout's next build skip files
# edited there earlier, and pass with a type error. Start and end without one.
if [ "$MAIN" != "$ROOT" ]; then
  clear_ts_cache() { rm -f "$MAIN/frontend/node_modules/.tmp/"*.tsbuildinfo; }
  clear_ts_cache
  trap clear_ts_cache EXIT
fi

# Without the Supabase settings the app stops at startup: a blank site for
# every device (2026-12-06, a build from a copy with no .env.local).
# Vite reads them from the environment, frontend/.env.local, or the committed frontend/.env.production (public values), in
# that order; vite.config.ts refuses a build without them too.
setting() {
  v=$(printenv "$1" || true)
  [ -n "$v" ] || v=$(sed -n "s/^$1=//p" frontend/.env.local 2>/dev/null | tail -1 | tr -d "\"'")
  [ -n "$v" ] || v=$(sed -n "s/^$1=//p" frontend/.env.production 2>/dev/null | tail -1 | tr -d "\"'")
  printf %s "$v"
}
# Anything that would override the committed values (the environment, or a local .env.local) must hold the same ones, or the
# site would ship settings QA never built with (CR S2). Values are compared, never printed.
committed() { sed -n "s/^$1=//p" frontend/.env.production 2>/dev/null | tail -1 | tr -d "\"'"; }
for k in VITE_SUPABASE_URL VITE_SUPABASE_ANON_KEY; do
  c=$(committed "$k")
  e=$(printenv "$k" || true)
  l=$(sed -n "s/^$k=//p" frontend/.env.local 2>/dev/null | tail -1 | tr -d "\"'")
  if [ -n "$c" ] && { { [ -n "$e" ] && [ "$e" != "$c" ]; } || { [ -n "$l" ] && [ "$l" != "$c" ]; }; }; then
    echo "$k from the environment or frontend/.env.local differs from the committed frontend/.env.production: the site would ship settings QA never built with. Make them the same, or remove the override. Not deploying."
    exit 1
  fi
done
URL=$(setting VITE_SUPABASE_URL)
if [ -z "$URL" ] || [ -z "$(setting VITE_SUPABASE_ANON_KEY)" ]; then
  echo "No VITE_SUPABASE_URL / VITE_SUPABASE_ANON_KEY (environment, frontend/.env.local or frontend/.env.production): the site would be blank. Not deploying."
  exit 1
fi

cd "$ROOT/frontend"
GH_PAGES=1 npm run build
# and again now, not only on exit: the wait for Pages below takes minutes
[ "$MAIN" = "$ROOT" ] || clear_ts_cache
if ! grep -qF "$URL" dist/assets/index-*.js; then
  echo "The build doesn't contain the Supabase address: the site would be blank. Not deploying."
  exit 1
fi

cd "$ROOT"
rm -rf assets            # drop old hashed bundles
cp -R frontend/dist/. .
touch .nojekyll          # tell Pages not to run Jekyll
# Only the site's own files: other work in this folder stays out of the commit.
SITE_FILES="$(cd frontend/dist && ls -A) assets .nojekyll"
git add -A -- $SITE_FILES
git commit -m "deploy site $(date +%F-%H%M)" -- $SITE_FILES || echo "nothing new to deploy"
git push origin HEAD:main  # HEAD: also works from a clean copy (detached)

# A push isn't a deploy: GitHub's "pages build and deployment" run can fail on
# its side (2026-11-12: "startup_failure" — the site kept the old version while
# this script said "Published"). Wait until the live page serves this build.
want=$(grep -o 'assets/index-[A-Za-z0-9_-]*\.js' index.html | head -1)
echo "Waiting for GitHub Pages to serve $want …"
i=0
while [ $i -lt 30 ]; do
  got=$(curl -s "$SITE?v=$(date +%s)$i" -H 'Cache-Control: no-cache' | grep -o 'assets/index-[A-Za-z0-9_-]*\.js' | head -1 || true)
  if [ "$got" = "$want" ]; then
    echo "Published → $SITE (live after ~$((i * 10))s)"
    exit 0
  fi
  i=$((i + 1))
  sleep 10
done
echo "NOT LIVE after 5 minutes — the site still serves ${got:-nothing}."
echo "GitHub's last Pages run: $(curl -s "$RUNS" | grep -o '"conclusion": *"[a-z_]*"' | head -1)"
echo "If it failed (e.g. startup_failure), push any commit to run it again, or re-run it on GitHub → Actions."
exit 1
