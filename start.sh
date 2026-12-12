#!/bin/sh
set -eu
cd "$(dirname "$0")"
case "${1:-}" in
    '') rebuild=0 ;;
    --rebuild) rebuild=1 ;;
    *) echo "Usage: $0 [--rebuild]" >&2; exit 2 ;;
esac

# The embedded builder may retain snapshot IDs from a lost containerd store.
# Keep the recovery builder scoped to this project and Docker context.
builder="fqw-recovery-$(docker context show)"
if [ "$rebuild" = 1 ]; then
    docker pull python:3.12-slim-bookworm
    if ! docker buildx inspect "$builder" >/dev/null 2>&1; then
        docker buildx create --name "$builder" --driver docker-container --driver-opt default-load=true
    fi
fi

set -- docker compose -f compose.yaml
if nvidia-smi -L 2>/dev/null | grep -q '^GPU ' &&
   docker run --rm --gpus 1 python:3.12-slim-bookworm python -c 'import ctypes; raise SystemExit(int(ctypes.CDLL("libcuda.so.1").cuInit(0) != 0))'
then
    echo "SIFT: CUDA"
    set -- "$@" -f compose.gpu.yaml
else
    echo "SIFT: CPU"
fi

if [ "$rebuild" = 1 ]; then
    docker buildx inspect --bootstrap "$builder" >/dev/null
    "$@" build --builder "$builder" --pull --no-cache db frontend
    "$@" build --builder "$builder" --pull --no-cache api
elif docker buildx inspect "$builder" >/dev/null 2>&1; then
    "$@" build --builder "$builder"
else
    exec "$@" up -d --build --wait
fi
exec "$@" up -d --no-build --wait
