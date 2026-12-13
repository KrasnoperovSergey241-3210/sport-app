#!/usr/bin/env bash
set -euo pipefail
umask 077

if (( $# != 3 )); then
  printf 'Usage: %s <environment-file> <new-restore-project> <backup.gpg>\n' "$0" >&2
  exit 2
fi
project_root=$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")/.." && pwd)
cd "$project_root"
export SPORT_RUNTIME_ENV="$(realpath -- "$1")"
compose=(docker compose --env-file "$SPORT_RUNTIME_ENV" --project-name "$2" -f compose.prod.yml)
if [[ -n "$("${compose[@]}" ps --status running --services api worker beat web)" ]]; then
  printf 'Restore requires a separate project with only the database running.\n' >&2
  exit 2
fi
restore_dir=$(mktemp -d)
safe_archive="$restore_dir/archive.gpg"
trap 'rm -- "$safe_archive" 2>/dev/null || true; rmdir -- "$restore_dir" 2>/dev/null || true' EXIT
cp -- "$3" "$safe_archive"
# Validate the complete encrypted archive before any database write.
gpg --batch --decrypt "$safe_archive" | tar -tf - | diff -u <(printf 'main.dump\npii.dump\n') -
for database in sport_main sport_pii; do
  tables=$("${compose[@]}" exec -T db psql -U postgres "$database" -Atc "SELECT count(*) FROM pg_tables WHERE schemaname = 'public'")
  if [[ "$tables" != 0 ]]; then
    printf 'Refusing restore into non-empty database %s.\n' "$database" >&2
    exit 2
  fi
done
gpg --batch --decrypt "$safe_archive" | tar -xOf - main.dump |
  "${compose[@]}" exec -T db pg_restore -U postgres -d sport_main --role=sport_app --single-transaction --no-owner --no-acl
gpg --batch --decrypt "$safe_archive" | tar -xOf - pii.dump |
  "${compose[@]}" exec -T db pg_restore -U postgres -d sport_pii --role=sport_pii --single-transaction --no-owner --no-acl
printf 'Both databases restored. Check integrity before starting the application.\n'
