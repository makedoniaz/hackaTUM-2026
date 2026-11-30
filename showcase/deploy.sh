#!/usr/bin/env bash
# Deploy the showcase to Cloudflare Pages (https://<project>.pages.dev).
# Publishes only the git-tracked files index.html and graph.html use (allowlist below), so untracked photos, tools/,
# animation.html and the uncredited per-person call photos never go online.
# One-time: `wrangler login`. Usage: bash showcase/deploy.sh [project-name]   (default: cme-showcase)
set -euo pipefail

PROJECT="${1:-${CME_SHOWCASE_PROJECT:-cme-showcase}}"
cd "$(dirname "$0")"

command -v wrangler >/dev/null || { echo "wrangler not found: npm i -g wrangler" >&2; exit 1; }
wrangler whoami 2>&1 | grep -q "You are logged in" || { echo "Not logged in to Cloudflare: run 'wrangler login' first." >&2; exit 1; }

OUT="$(mktemp -d)"
trap 'rm -rf "$OUT"' EXIT
git ls-files -- index.html app.js content.js styles.css graph.html graph/ pitch.html QR.jpeg \
    assets/call-demo.jpg assets/imc-office.jpg assets/logos/ assets/members/ assets/fonts/ assets/widgets/ | while read -r f; do
  mkdir -p "$OUT/$(dirname "$f")"
  cp "$f" "$OUT/$f"
done

# Include gitignored pitch videos when present locally and under Cloudflare Pages' 25 MiB limit.
if [ -d assets/videos ]; then
  for v in assets/videos/*.mp4; do
    [ -f "$v" ] || continue
    size=$(wc -c < "$v")
    if [ "$size" -le 26214400 ]; then
      mkdir -p "$OUT/assets/videos"
      cp "$v" "$OUT/$v"
    else
      echo "Skipping $v ($size bytes > 25 MiB Cloudflare Pages limit)" >&2
    fi
  done
fi
echo "Deploying $(find "$OUT" -type f | wc -l) files to project '$PROJECT'"

# wrangler is a Windows Node binary under Git Bash, so it needs a Windows path.
DIR="$(cygpath -w "$OUT" 2>/dev/null || echo "$OUT")"
# Creating the project is idempotent enough: it fails harmlessly if it already exists.
wrangler pages project create "$PROJECT" --production-branch main >/dev/null 2>&1 || true
wrangler pages deploy "$DIR" --project-name "$PROJECT" --branch main --commit-dirty=true
echo "Live at https://$PROJECT.pages.dev"
