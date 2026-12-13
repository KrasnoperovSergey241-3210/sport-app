#!/usr/bin/env bash
set -euo pipefail

if (( $# != 4 )); then
  printf 'Usage: %s <environment-file> <compose-project> <site-url> <latest-backup.gpg>\n' "$0" >&2
  exit 2
fi
project_root=$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")/.." && pwd)
cd "$project_root"
export SPORT_RUNTIME_ENV="$(realpath -- "$1")"
compose=(docker compose --env-file "$SPORT_RUNTIME_ENV" --project-name "$2" -f compose.prod.yml)
site=${3%/}

curl --fail --silent --show-error --max-time 10 "$site/readyz" >/dev/null
test "$("${compose[@]}" ps --status running --services beat)" = beat
"${compose[@]}" exec -T worker celery -A config inspect ping --timeout=5 >/dev/null
"${compose[@]}" exec -T redis redis-cli llen celery | awk '$1 >= 100 { print "Celery queue has at least 100 items"; exit 1 }'
if [[ -z "$(find "$4" -maxdepth 0 -type f -size +0 -mmin -1560 -print 2>/dev/null)" ]]; then
  printf 'Daily backup is missing or older than 26 hours.\n' >&2
  exit 1
fi
df -P "$4" | awk 'NR == 2 { sub(/%/, "", $5); if ($5 >= 85) { print "Backup disk is at least 85% full"; exit 1 } }'
