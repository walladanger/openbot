[CmdletBinding()]
param([Parameter(Mandatory=$true)][string]$SupportAgentId)
$ErrorActionPreference = 'Stop'
if ($SupportAgentId -notmatch '^[A-Za-z0-9_-]{1,128}$') { throw 'Invalid support agent ID.' }
$dir = Join-Path $env:APPDATA 'OpenBotSupportBridge'
if ($env:OPENBOT_SUPPORT_DIR) { $dir = $env:OPENBOT_SUPPORT_DIR }
$automation = Join-Path $env:APPDATA 'OpenBot\automation'
if ($env:OPENBOT_AUTOMATION_DIR) { $automation = $env:OPENBOT_AUTOMATION_DIR }
$base = (Get-Content -LiteralPath (Join-Path $automation 'url') -Raw).Trim()
if ($base -notmatch '^http://127\.0\.0\.1:[1-9][0-9]{0,4}$') { throw 'Only the local authenticated OpenBot API is supported.' }
$headers = @{ Authorization = 'Bearer ' + (Get-Content -LiteralPath (Join-Path $automation 'token') -Raw).Trim() }
$agents = @(Invoke-RestMethod -Uri ($base + '/v1/agents') -Headers $headers -TimeoutSec 10)
if (-not ($agents | Where-Object { $_.id -eq $SupportAgentId })) { throw 'The selected support agent does not have Local scripts enabled.' }
$providerFile = Join-Path $dir 'local-providers.private.json'
if (-not (Test-Path -LiteralPath $providerFile)) { throw 'Run Setup-Local-Workers.ps1 first.' }
$record = Join-Path $dir 'three-agent-setup.json'
if (Test-Path -LiteralPath $record) {
    $saved = Get-Content -LiteralPath $record -Raw | ConvertFrom-Json
    if ($saved.agentId -ne $SupportAgentId) { throw 'A setup request already belongs to another agent. Check that request first.' }
    if ($saved.receipt) { $saved.receipt | ConvertTo-Json -Depth 8; return }
    if (((Get-Date).ToUniversalTime() - [datetime]$saved.createdAt).TotalHours -ge 23) { throw 'Setup retry window expired. Check OpenBot task history before sending new work.' }
} else {
    $saved = [pscustomobject]@{ agentId=$SupportAgentId; requestId=('three-agents-' + [guid]::NewGuid().ToString('N')); createdAt=(Get-Date).ToUniversalTime().ToString('o'); receipt=$null }
    $saved | ConvertTo-Json -Depth 8 | Set-Content -LiteralPath $record -Encoding UTF8
}
$instructions = Get-Content -LiteralPath (Join-Path $PSScriptRoot 'THREE-AGENTS.md') -Raw
$text = $instructions + "`nLocal private endpoint handoff file: " + $providerFile + "`nWrite verified agent IDs to: " + (Join-Path $dir 'agents.json')
$body = @{ text=$text; clientMessageId=$saved.requestId } | ConvertTo-Json -Depth 5
if ([Text.Encoding]::UTF8.GetByteCount($body) -gt 32000) { throw 'Setup message exceeds the local API limit.' }
$receipt = Invoke-RestMethod -Method Post -Uri ($base + '/v1/agents/' + $SupportAgentId + '/messages') -Headers $headers -ContentType 'application/json' -Body ([Text.Encoding]::UTF8.GetBytes($body)) -TimeoutSec 15
$saved.receipt = $receipt
$saved | ConvertTo-Json -Depth 8 | Set-Content -LiteralPath $record -Encoding UTF8
$receipt | ConvertTo-Json -Depth 8
Write-Host 'Setup request queued. Check its delivery in OpenBot; queued does not mean configured.'
