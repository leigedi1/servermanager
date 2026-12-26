param(
    [Parameter(Mandatory=$true)][string]$Target,
    [Parameter(Mandatory=$true)][string]$IdentityFile,
    [Parameter(Mandatory=$true)][string]$PublicHost,
    [ValidateRange(1024,65535)][int]$LocalPort = 18787,
    [ValidateSet('menu','start','stop','status','private')][string]$Action = 'menu'
)
$ErrorActionPreference = 'Stop'
$ssh = Join-Path $env:ProgramFiles 'Git\usr\bin\ssh.exe'
$localUrl = "http://127.0.0.1:$LocalPort/"
$publicUrl = "https://$PublicHost/"
$forward = "127.0.0.1:${LocalPort}:127.0.0.1:8787"
$identity = $IdentityFile.Replace('\','/')
$connect = @('-o','BatchMode=yes','-o','StrictHostKeyChecking=yes','-o','UpdateHostKeys=no',
    '-o','ForwardAgent=no','-o','IdentitiesOnly=yes','-o','ConnectTimeout=12',
    '-o','ServerAliveInterval=25','-o','ServerAliveCountMax=3','-o','ExitOnForwardFailure=yes')
if ($Target -notmatch '^[a-zA-Z0-9_.-]+@[a-zA-Z0-9.-]+$' -or $PublicHost -notmatch '^[a-zA-Z0-9.-]+$') {
    throw 'SSH 地址或公网域名不正确。'
}

function Get-DeckTunnel {
    $listeners = @(Get-NetTCPConnection -State Listen -LocalPort $LocalPort -ErrorAction SilentlyContinue)
    if ($listeners.Count -eq 0) { return }
    if ($listeners.Count -eq 1 -and $listeners[0].LocalAddress -eq '127.0.0.1') {
        $process = Get-CimInstance Win32_Process -Filter ("ProcessId=" + $listeners[0].OwningProcess)
        if ($process.ExecutablePath -eq $ssh -and $process.CommandLine.Contains("-N -T -L $forward ") -and
            $process.CommandLine.TrimEnd().EndsWith(" $Target") -and $process.CommandLine.Contains($identity)) {
            return $process
        }
    }
    throw "端口 $LocalPort 被其他进程占用，未操作该进程。"
}
function Assert-DeckSSH {
    if (-not (Test-Path -LiteralPath $ssh -PathType Leaf)) { throw "未找到 $ssh" }
    if (-not (Test-Path -LiteralPath $IdentityFile -PathType Leaf)) { throw '找不到 SSH 密钥，请检查密钥路径。' }
}
function Test-DeckPage([string]$base) {
    $result = & curl.exe --noproxy '*' --silent --fail --connect-timeout 4 --max-time 10 ($base + 'api/login')
    if ($LASTEXITCODE -ne 0) { return $false }
    try {
        $info = $result | ConvertFrom-Json
        return ($info.Demo -eq $false -and $null -ne $info.Logged -and $null -ne $info.Setup)
    } catch { return $false }
}
function Start-DeckTunnel {
    $process = Get-DeckTunnel
    if (-not $process) {
        Assert-DeckSSH
        $argList = @('-N','-T','-L',$forward) + $connect + @('-i',('"' + $identity + '"'),$Target)
        $child = Start-Process -FilePath $ssh -ArgumentList $argList -WindowStyle Hidden -PassThru
        $deadline = [DateTime]::UtcNow.AddSeconds(20)
        do {
            Start-Sleep -Milliseconds 350
            if ($child.HasExited) { throw 'SSH 连接失败。请检查网络、主机指纹和密钥。' }
            $process = Get-DeckTunnel
        } until ($process -or [DateTime]::UtcNow -gt $deadline)
        if (-not $process) {
            if (-not $child.HasExited) { $child.Kill() }
            throw 'SSH 连接超时，未启动隧道。'
        }
    }
    if (-not (Test-DeckPage $localUrl)) { throw 'SSH 已监听，但 CloudDeck 暂时没有响应。' }
    Write-Host "SSH 隧道已连接  $localUrl" -ForegroundColor Green
}
function Stop-DeckTunnel {
    $tunnel = Get-DeckTunnel
    if ($tunnel) {
        $process = Get-Process -Id $tunnel.ProcessId
        if ($process.Path -ne $ssh -or [Math]::Abs(($process.StartTime - $tunnel.CreationDate).TotalSeconds) -gt 1) {
            throw '进程已变化，未执行关闭。'
        }
        $process.Kill()
        if (-not $process.WaitForExit(4000)) { throw '隧道未及时退出，请检查状态。' }
    }
    Write-Host '本机隧道已关闭，公网设置未变。' -ForegroundColor Cyan
}
function Invoke-DeckSwitch([ValidateSet('on','off','status')][string]$Mode) {
    Assert-DeckSSH
    $result = & $ssh @connect -i $identity $Target "sudo -n /usr/local/sbin/clouddeck-access $Mode"
    if ($LASTEXITCODE -ne 0 -or $result -notin @('PRIVATE','PUBLIC')) {
        throw '无法确认服务器状态。请检查 SSH 连接，恢复后选择 4 关闭公网或选择 5 查询。'
    }
    if ($result -eq 'PRIVATE') {
        Write-Host '公网已关闭，只允许通过 SSH 隧道访问。' -ForegroundColor Green
    } else {
        Write-Host "公网已开启  $publicUrl" -ForegroundColor Yellow
        if (-not (Test-DeckPage $publicUrl)) {
            Write-Warning '服务器已允许公网访问，但本机未能连通 HTTPS。请检查网络、代理和 DNS。'
        }
    }
}
function Show-DeckStatus {
    try {
        $current = Get-DeckTunnel
        if ($current) { Write-Host "本机隧道已开启  PID $($current.ProcessId)  $localUrl" }
        else { Write-Host '本机隧道已关闭。' }
    } catch { Write-Warning $_.Exception.Message }
    Invoke-DeckSwitch status
}
if ($Action -ne 'menu') {
    switch ($Action) {
        start { Start-DeckTunnel }
        stop { Stop-DeckTunnel }
        status { Show-DeckStatus }
        private { Invoke-DeckSwitch off }
    }
    exit 0
}
while ($true) {
    Clear-Host
    Write-Host '  CloudDeck  |  服务器管理器' -ForegroundColor Cyan
    Write-Host "  本机  $localUrl"
    Write-Host "  公网  $publicUrl"
    Write-Host ''
    Write-Host '  1   开启 SSH 隧道并打开面板'
    Write-Host '  2   关闭本机 SSH 隧道'
    Write-Host '  3   取消隧道限制，开启公网 HTTPS' -ForegroundColor Yellow
    Write-Host '  4   恢复隧道限制，关闭公网 HTTPS' -ForegroundColor Green
    Write-Host '  5   查看隧道和公网状态'
    Write-Host '  0   退出菜单，保留当前状态'
    Write-Host ''
    Write-Host '  公网开关对所有设备生效。关闭本机隧道不会关闭公网。' -ForegroundColor DarkGray
    try {
        switch (Read-Host '请选择') {
            '1' { Start-DeckTunnel; Start-Process $localUrl }
            '2' { Stop-DeckTunnel }
            '3' {
                Write-Host '启用后，任何人都能访问登录页。建议先开启两步验证。' -ForegroundColor Yellow
                if ((Read-Host '输入 Y 确认开启公网，其他键取消') -eq 'Y') {
                    Invoke-DeckSwitch on
                    Start-Process $publicUrl
                }
            }
            '4' { Invoke-DeckSwitch off }
            '5' { Show-DeckStatus }
            '0' { exit 0 }
            default { continue }
        }
    } catch { Write-Host $_.Exception.Message -ForegroundColor Red }
    [void](Read-Host '按回车键返回菜单')
}
