#!/usr/bin/env sh
set -eu
cd "$(dirname "$0")"
npm --prefix web ci
npm --prefix web run build
export CGO_ENABLED=0
go vet ./...
out=bin/clouddeck
if [ "${1:-}" = linux ]; then
    export GOOS=linux GOARCH="${2:-amd64}"
    out="bin/clouddeck-linux-$GOARCH"
fi
go build -trimpath -ldflags="-s -w" -o "$out" .
echo "$out"
if [ "${1:-}" = linux ]; then
    archive="${out##*/}.tar.gz"
    tar -czf "bin/$archive" "$out" deploy/clouddeck.service DEPLOY.md
    (
        cd bin
        if command -v sha256sum >/dev/null 2>&1; then
            sha256sum "$archive" > "$archive.sha256"
        else
            shasum -a 256 "$archive" > "$archive.sha256"
        fi
    )
    echo "bin/$archive"
fi
