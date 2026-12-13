#!/usr/bin/env bash
set -euo pipefail
umask 077

if (( $# != 4 )); then
  printf 'Usage: %s <environment-file> <compose-project> <gpg-recipient> <output.gpg>\n' "$0" >&2
  exit 2
fi
project_root=$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")/.." && pwd)
cd "$project_root"
export SPORT_RUNTIME_ENV="$(realpath -- "$1")"
compose=(docker compose --env-file "$SPORT_RUNTIME_ENV" --project-name "$2" -f compose.prod.yml)
output=$4
if [[ -e "$output" ]]; then
  printf 'Backup output already exists.\n' >&2
  exit 2
fi
temporary_output=$(mktemp -- "${output}.XXXXXXXX")
restart_services=()
cleanup() {
  local backup_status=$?
  if (( ${#restart_services[@]} )); then
    "${compose[@]}" start --wait --wait-timeout 60 "${restart_services[@]}" || backup_status=1
  fi
  rm -- "$temporary_output" 2>/dev/null || true
  exit "$backup_status"
}
trap cleanup EXIT
for service in api worker beat; do
  if "${compose[@]}" ps --status running --services | rg -Fx "$service" >/dev/null; then
    restart_services+=("$service")
  fi
done
# Pause writers to obtain a consistent pair of logical dumps.
if (( ${#restart_services[@]} )); then
  "${compose[@]}" stop "${restart_services[@]}"
fi
# The in-container tmpfs is PostgreSQL's /dev/shm. Plain dumps exist only in RAM.
"${compose[@]}" exec -T db sh -ec '
  umask 077
  backup_dir=$(mktemp -d /dev/shm/sport-backup.XXXXXXXX)
  trap '\''rm -- "$backup_dir"/main.dump "$backup_dir"/pii.dump 2>/dev/null || true; rmdir -- "$backup_dir" 2>/dev/null || true'\'' EXIT
  pg_dump --username postgres --format custom --no-owner --file "$backup_dir/main.dump" sport_main
  pg_dump --username postgres --format custom --no-owner --file "$backup_dir/pii.dump" sport_pii
  tar -C "$backup_dir" -cf - main.dump pii.dump
' | gpg --batch --yes --recipient "$3" --output "$temporary_output" --encrypt
mv -T --no-clobber -- "$temporary_output" "$output"
printf 'Encrypted backup written to %s\n' "$output"
