param([switch]$Linux, [ValidateSet("amd64","arm64")][string]$Arch="amd64")
$ErrorActionPreference="Stop"
$oldPath=$env:PATH
$oldOS=$env:GOOS
$oldArch=$env:GOARCH
$oldCGO=$env:CGO_ENABLED
Push-Location $PSScriptRoot
try {
    if (Test-Path ".tools/go/bin/go.exe") { $env:PATH="$PSScriptRoot\.tools\go\bin;$env:PATH" }
    $env:CGO_ENABLED="0"
    npm.cmd --prefix web ci
    if ($LASTEXITCODE) { throw "npm ci failed" }
    npm.cmd --prefix web run build
    if ($LASTEXITCODE) { throw "web build failed" }
    go vet ./...
    if ($LASTEXITCODE) { throw "go vet failed" }
    $out="bin/clouddeck.exe"
    if ($Linux) {
        $env:GOOS="linux"
        $env:GOARCH=$Arch
        $out="bin/clouddeck-linux-$Arch"
    }
    go build -trimpath -ldflags="-s -w" -o $out .
    if ($LASTEXITCODE) { throw "go build failed" }
    Get-Item $out
    if ($Linux) {
        $archive = "$out.tar.gz"
        tar.exe -czf $archive $out deploy/clouddeck.service DEPLOY.md
        if ($LASTEXITCODE) { throw "tar failed" }
        $hash = (Get-FileHash -LiteralPath $archive -Algorithm SHA256).Hash.ToLowerInvariant()
        $file = Get-Item -LiteralPath $archive
        [IO.File]::WriteAllText("$($file.FullName).sha256", "$hash  $($file.Name)`n")
        Get-Item -LiteralPath $archive, "$archive.sha256"
    }
} finally {
    $env:PATH=$oldPath
    $env:GOOS=$oldOS
    $env:GOARCH=$oldArch
    $env:CGO_ENABLED=$oldCGO
    Pop-Location
}
