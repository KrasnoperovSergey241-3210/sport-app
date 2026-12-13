#!/usr/bin/env bash
set -euo pipefail

mode=$1
dev_project=$2
test_project=$3
include_playwright=$4
if [[ "$mode" != preview && "$mode" != apply ]]; then
  printf 'Укажите режим preview или apply.\n' >&2
  exit 2
fi

container_list=$(docker container ls --all --quiet)
used_images=''
if [[ -n "$container_list" ]]; then
  mapfile -t containers <<< "$container_list"
  used_images=$(docker container inspect --format '{{.Image}}' "${containers[@]}")
fi

declare -A candidates=()

add_candidate() {
  local ref=$1 id=$2
  if [[ $'\n'${used_images}$'\n' != *$'\n'"${id}"$'\n'* ]]; then
    candidates["$ref"]=$id
  fi
}

# Include verification projects used before the dedicated test project was added.
for project in "$dev_project" "$test_project" sport-make-smoke sport-dev-session-smoke sport-prod-make-smoke; do
  image_list=(docker image ls --no-trunc --filter "label=com.docker.compose.project=$project"
    --format '{{.ID}} {{.Repository}}:{{.Tag}}')
  tagged=$("${image_list[@]}")
  dangling=$("${image_list[@]}" --filter dangling=true)
  while read -r id ref; do
    case "$ref" in
      '<none>:<none>') ref=$id ;;
      "$project"-backend:latest|"$project"-web:latest|"$project"-browser-tests:latest) ;;
      sport-backend-dev:latest|sport-backend:make-smoke|sport-web:make-smoke) ;;
      *) continue ;;
    esac
    add_candidate "$ref" "$id"
  done <<< "$tagged"$'\n'"$dangling"
done

if [[ "$include_playwright" == 1 ]]; then
  playwright=$(awk '$1 == "FROM" && $4 == "browser-tests" {print $2}' frontend/Dockerfile)
  if [[ -z "$playwright" ]]; then
    printf 'Базовый образ Playwright не найден в frontend/Dockerfile.\n' >&2
    exit 2
  fi
  images=$(docker image ls --no-trunc --format '{{.ID}}' "$playwright")
  if [[ -n "$images" ]]; then
    add_candidate "$playwright" "$images"
  fi
fi

if (( ${#candidates[@]} == 0 )); then
  printf 'Подходящих образов для очистки нет.\n'
  exit 0
fi

mapfile -t refs < <(printf '%s\n' "${!candidates[@]}" | sort)
failed=0
for ref in "${refs[@]}"; do
  if [[ "$mode" == preview ]]; then
    printf '%s\n' "$ref"
  elif current_id=$(docker image inspect --format '{{.Id}}' "$ref") &&
    [[ "$current_id" == "${candidates[$ref]}" ]]; then
    docker image rm --no-prune "$ref" || failed=1
  fi
done
exit "$failed"
