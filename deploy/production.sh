#!/usr/bin/env bash
set -euo pipefail

server_dir=${1:?Pass the server checkout path}
project=${2:?Pass the existing Docker Compose project name}
sha=${3:?Pass the Git commit SHA}
[[ $sha =~ ^[0-9a-f]{40}$ && $project =~ ^[a-z0-9][a-z0-9_-]*$ ]] || exit 2

cd -- "$server_dir"
server_dir=$PWD
[[ -f .env ]] || { echo "Missing $server_dir/.env" >&2; exit 1; }
mkdir -p "$server_dir/.deploy"
exec 9>"$server_dir/.deploy/lock"
flock 9

# Keep the server checkout and .env unchanged. Build from the committed tree.
git fetch --no-tags origin +refs/heads/master:refs/remotes/origin/master
if [[ $(git rev-parse refs/remotes/origin/master) != "$sha" ]]; then
    echo "Skipped $sha: it is no longer the tip of master."
    exit 0
fi

release=$(mktemp -d)
trap 'rm -rf -- "$release"' EXIT
git archive "$sha" | tar -x -C "$release"

compose=(docker compose --project-name "$project" --env-file "$server_dir/.env")
last_config="$server_dir/.deploy/compose.last-good.yaml"
if [[ -f "$last_config" ]]; then
    rollback_config=$last_config
else
    rollback_config="$server_dir/compose.yaml"
fi

previous=$(docker ps --quiet --filter "label=com.docker.compose.project=$project" \
    --filter 'label=com.docker.compose.service=game')
previous_image=""
if [[ -n "$previous" ]]; then
    [[ "$previous" != *$'\n'* ]] || { echo "Expected one running game container." >&2; exit 1; }
    previous_image="$project-game:rollback"
    docker image tag "$(docker inspect --format '{{.Image}}' "$previous")" "$previous_image"
fi

image="$project-game:$sha"
override="$release/compose.image.yaml"
make_override() {
    printf 'services:\n  game:\n    image: %s\n' "$1" > "$override"
}

make_override "$image"
next=("${compose[@]}" -f "$release/compose.yaml" -f "$override")
"${next[@]}" build game

# Do not replace the container if a newer push arrived during the build.
git fetch --no-tags origin +refs/heads/master:refs/remotes/origin/master
if [[ $(git rev-parse refs/remotes/origin/master) != "$sha" ]]; then
    echo "Skipped $sha: a newer commit arrived during the build."
    exit 0
fi

if "${next[@]}" up -d --no-build --pull never --wait --wait-timeout 70 game; then
    cp -- "$release/compose.yaml" "$last_config.tmp"
    mv -- "$last_config.tmp" "$last_config"
    echo "Deployed $sha."
else
    "${next[@]}" ps game || true
    if [[ -n "$previous_image" ]]; then
        echo "New release failed. Rolling back to the previous image." >&2
        make_override "$previous_image"
        "${compose[@]}" -f "$rollback_config" -f "$override" \
            up -d --no-build --pull never --wait --wait-timeout 70 game
    fi
    exit 1
fi
