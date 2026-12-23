[CmdletBinding()]
param(
    [Parameter(Mandatory=$true)][string]$LlamaServer,
    [Parameter(Mandatory=$true)][string]$Model1,
    [string]$Model2,
    [ValidateRange(512,32768)][int]$Context = 8192,
    [switch]$Start
)
$ErrorActionPreference = 'Stop'
if (-not $Model2) { $Model2 = $Model1 }
$node = (Get-Command node -ErrorAction Stop).Source
foreach ($file in @($LlamaServer, $Model1, $Model2)) {
    if (-not (Test-Path -LiteralPath $file -PathType Leaf)) { throw "File does not exist: $file" }
}
$gpus = @(& nvidia-smi --query-gpu=uuid,name,memory.total --format=csv,noheader,nounits | ForEach-Object {
    $parts = $_ -split ',\s*'
    if ($parts.Length -ge 3) { [pscustomobject]@{ Uuid=$parts[0].Trim(); Name=$parts[1].Trim(); MemoryMiB=[int]$parts[2].Trim() } }
})
if ($LASTEXITCODE -ne 0) { throw 'nvidia-smi failed.' }
$cards = @($gpus | Where-Object { $_.Name -match 'RTX 3090' })
if ($cards.Count -ne 2) { throw 'Expected exactly two RTX 3090 cards. Inspect nvidia-smi before setup.' }
$dir = Join-Path $env:APPDATA 'OpenBotSupportBridge'
if ($env:OPENBOT_SUPPORT_DIR) { $dir = $env:OPENBOT_SUPPORT_DIR }
New-Item -ItemType Directory -Force -Path $dir | Out-Null
# Establish an owner-only ACL before writing keys. Keep SYSTEM for OS maintenance.
$identity = [Security.Principal.WindowsIdentity]::GetCurrent().User.Value
& icacls $dir /inheritance:r /grant:r "*$($identity):(OI)(CI)F" '*S-1-5-18:(OI)(CI)F' | Out-Null
if ($LASTEXITCODE -ne 0) { throw 'Cannot restrict the support directory ACL.' }
$config = @{
    version = 1
    executable = (Resolve-Path -LiteralPath $LlamaServer).Path
    workers = @(
        @{ id='worker1'; name='RTX 3090 #1 - Implementer'; gpuUuid=$cards[0].Uuid; port=18081; modelPath=(Resolve-Path -LiteralPath $Model1).Path; context=$Context },
        @{ id='worker2'; name='RTX 3090 #2 - Reviewer'; gpuUuid=$cards[1].Uuid; port=18082; modelPath=(Resolve-Path -LiteralPath $Model2).Path; context=$Context }
    )
}
$temp = Join-Path $dir 'setup-input.json'
if (Test-Path -LiteralPath $temp) { throw 'setup-input.json already exists. Inspect the prior setup before retrying.' }
$config | ConvertTo-Json -Depth 5 | Set-Content -LiteralPath $temp -Encoding UTF8
try {
    & $node (Join-Path $PSScriptRoot 'server\setup.mjs') init $temp
    if ($LASTEXITCODE -ne 0) { throw 'Worker configuration failed.' }
    & $node (Join-Path $PSScriptRoot 'server\setup.mjs') provider-file
    if ($LASTEXITCODE -ne 0) { throw 'Private provider handoff failed.' }
} finally { Remove-Item -LiteralPath $temp -ErrorAction SilentlyContinue }
if ($Start) {
    & $node (Join-Path $PSScriptRoot 'server\setup.mjs') start
    if ($LASTEXITCODE -ne 0) { throw 'Worker startup failed.' }
}
Write-Host 'Two workers configured. Check authenticated status, GPU use, and tool calling before unattended work.'
