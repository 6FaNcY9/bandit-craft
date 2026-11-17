$ErrorActionPreference = 'Stop'
function Assert($Ok, [string]$Message) { if (-not $Ok) { throw $Message } }
function Reject([scriptblock]$Call, [string]$Message) {
    $refused = $false
    try { & $Call | Out-Null } catch { $refused = $true }
    Assert $refused $Message
}
$tokens = $null; $errors = $null
$ast = [Management.Automation.Language.Parser]::ParseFile((Join-Path $PSScriptRoot 'agent.ps1'), [ref]$tokens, [ref]$errors)
Assert (-not $errors.Count) "Agent parse failed: $($errors[0])"
foreach ($definition in $ast.FindAll({ param($node) $node -is [Management.Automation.Language.FunctionDefinitionAst] -and $node.Name -ne 'Start-Agent' }, $true)) {
    . ([scriptblock]::Create($definition.Extent.Text))
}
foreach ($ip in '100.64.0.0','100.76.40.98','100.127.255.255') { Assert (Test-TailnetPeer $ip) "Tailnet peer rejected: $ip" }
foreach ($ip in '100.63.255.255','100.128.0.0','127.0.0.1','192.168.0.1','::1','::ffff:100.64.0.1','bad') { Assert (-not (Test-TailnetPeer $ip)) "Peer accepted: $ip" }
'PASS: peer range and IPv4-only policy'
$script:access = @{ pc = 'self'; phone = 'operator'; laptop = 'owner' }
foreach ($id in 'pc','phone','laptop') {
    $json = @{ Node = @{ StableID = $id; Tags = @(); Expired = $false; KeyExpiry = '0001-01-01T00:00:00Z' } } | ConvertTo-Json -Depth 4
    $identity = Get-WhoisIdentity $json $script:access
    Assert ($identity.StableID -eq $id -and $identity.role -eq $script:access[$id]) 'Whois role mismatch'
}
foreach ($json in '{bad', '{}', '{"Node":{"StableID":"unknown"}}', '{"Node":{"StableID":"pc","Tags":["tag:server"]}}', '{"Node":{"StableID":"pc","Expired":true}}', '{"Node":{"StableID":"pc","Expired":"false"}}', '{"Node":{"StableID":"pc","KeyExpiry":"2000-01-01T00:00:00Z"}}', '{"Node":{"StableID":"pc","KeyExpiry":"bad"}}') {
    Reject { Get-WhoisIdentity $json $script:access } 'Unsafe whois accepted'
}
$script:config = @{ tailscale = 'C:\Program Files\Tailscale\tailscale.exe'; fqdn = 'pc.example.ts.net'; port = 8443 }
$script:whoisCache = @{}; $script:programCalls = 0; $script:programFailure = ''
function Invoke-Program {
    param($Exe, $Arguments, $TimeoutMs)
    Assert ($Exe -eq $script:config.tailscale -and $TimeoutMs -eq 3000) 'Whois command or timeout changed'
    $script:programCalls++
    if ($script:programFailure) { throw $script:programFailure }
    '{"Node":{"StableID":"pc","Tags":[],"Expired":false}}'
}
$null = Get-PeerIdentity '100.64.1.1' 'GET'
$null = Get-PeerIdentity '100.64.1.1' 'GET'
Assert ($script:programCalls -eq 1) 'GET cache not used'
$null = Get-PeerIdentity '100.64.1.1' 'POST'
Assert ($script:programCalls -eq 2) 'POST used cached identity'
$script:whoisCache['100.64.1.1'].until = [datetime]::UtcNow.AddSeconds(-1)
$null = Get-PeerIdentity '100.64.1.1' 'GET'
Assert ($script:programCalls -eq 3) 'Expired GET cache used'
foreach ($failure in 'Process timeout','Process exit 1','bad JSON') {
    $script:programFailure = $failure
    Reject { Get-PeerIdentity '100.64.1.1' 'POST' } 'Whois command failure accepted'
}
$script:programFailure = ''
'PASS: whois roles, tags, expiry, malformed JSON, command failures and GET-only cache'
foreach ($hostValue in 'pc.example.ts.net:8443','PC.EXAMPLE.TS.NET:8443') { Assert (Test-Authority $hostValue 'pc.example.ts.net' 8443) 'Valid authority rejected' }
Assert (Test-Authority 'pc.example.ts.net' 'pc.example.ts.net' 443) 'Default HTTPS authority rejected'
Assert (Test-Authority 'pc.example.ts.net:443' 'pc.example.ts.net' 443) 'Explicit HTTPS authority rejected'
foreach ($hostValue in 'pc.example.ts.net','pc.example.ts.net:443','pc.example.ts.net.evil:8443','evil@pc.example.ts.net:8443','pc.example.ts.net:8443/path','pc.example.ts.net:8443#x',' pc.example.ts.net:8443','pc.example.ts.net.:8443') { Assert (-not (Test-Authority $hostValue 'pc.example.ts.net' 8443)) "Unsafe authority: $hostValue" }
'PASS: parsed host authority, exact hostname and port'
function New-Request([string]$Text = '{"pause":true}', [long]$Length = -1) {
    $bytes = [Text.Encoding]::UTF8.GetBytes($Text)
    $stream = New-Object IO.MemoryStream(,$bytes)
    [pscustomobject]@{ HttpMethod = 'POST'; ContentType = 'application/json'; Headers = @{ 'X-Bandit' = '1'; Origin = 'https://pc.example.ts.net:8443'; Host = 'pc.example.ts.net:8443' }; ContentLength64 = $Length; InputStream = $stream }
}
$origin = 'https://pc.example.ts.net:8443'
$request = New-Request
Assert-PostRules $request $origin
foreach ($method in 'GET','PUT','PATCH','DELETE','OPTIONS') {
    $request = New-Request; $request.HttpMethod = $method
    Reject { Assert-PostRules $request $origin } 'Non-POST accepted'
}
foreach ($type in '', 'text/plain', 'application/json; charset=utf-8', 'Application/JSON') {
    $request = New-Request; $request.ContentType = $type
    Reject { Assert-PostRules $request $origin } 'Invalid content type accepted'
}
foreach ($header in '', '0', '1, 1') {
    $request = New-Request; $request.Headers['X-Bandit'] = $header
    Reject { Assert-PostRules $request $origin } 'Invalid X-Bandit accepted'
}
foreach ($other in $null, '', 'null', 'https://other.ts.net:8443', 'http://pc.example.ts.net:8443', 'https://pc.example.ts.net:8443/') {
    $request = New-Request; $request.Headers['Origin'] = $other
    Reject { Assert-PostRules $request $origin } 'Invalid Origin accepted'
}
$request = New-Request 'x' 16385
Reject { Assert-PostRules $request $origin } 'Oversized known length accepted'
Reject { Read-RequestBody $request } 'Oversized known body read'
$request = New-Request ('x' * 16385) -1
Reject { Read-RequestBody $request } 'Oversized chunked body accepted'
$request = New-Request ('x' * 16384) -1
Assert ((Read-RequestBody $request).Length -eq 16384) 'Exact body limit refused'
$request = New-Request
Assert ((Read-RequestBody $request) -eq '{"pause":true}') 'Request body changed'
if (-not ('BanditStalledStream' -as [type])) {
    Add-Type @'
using System;
using System.IO;
using System.Threading.Tasks;
public class BanditStalledStream : MemoryStream {
    public override IAsyncResult BeginRead(byte[] buffer, int offset, int count, AsyncCallback callback, object state) {
        return new TaskCompletionSource<int>().Task;
    }
}
'@
}
$request.InputStream = New-Object BanditStalledStream
Reject { Read-RequestBody $request 20 } 'Body deadline did not fire'
'PASS: POST headers, method, Origin, 16 KB including chunked input, read deadline'
foreach ($role in 'self','operator','owner') {
    Assert ((Get-AndyAction ('{"pause":true}' | ConvertFrom-Json) $role).target -eq 'pause.flag') 'Andy role rejected'
}
Reject { Get-AndyAction ('{"pause":true}' | ConvertFrom-Json) 'admin' } 'Unknown role accepted'
foreach ($body in 'null','[]','{}','{"pause":1}','{"pause":true,"share":10}','{"share":-1}','{"share":101}','{"share":1.5}','{"share":"50"}','{"profile":{}}','{"profile":{"packetMinutes":15,"quietFan":101,"maxTemp":75,"resumeTemp":50}}','{"profile":{"packetMinutes":-1,"quietFan":30,"maxTemp":75,"resumeTemp":50}}','{"profile":{"packetMinutes":15,"quietFan":30,"maxTemp":75,"resumeTemp":75}}','{"profile":{"packetMinutes":15,"quietFan":30,"maxTemp":"75","resumeTemp":50}}','{"profile":{"packetMinutes":15,"quietFan":30,"maxTemp":75,"extra":50}}') {
    Reject { Get-AndyAction ($body | ConvertFrom-Json) 'owner' } "Invalid action accepted: $body"
}
$temp = Join-Path ([IO.Path]::GetTempPath()) ('bandit-agent-test-' + [guid]::NewGuid().ToString('N'))
$null = New-Item -ItemType Directory -Path $temp
try {
    Write-Control (Get-AndyAction ('{"pause":true}' | ConvertFrom-Json) 'self') $temp
    Assert (Test-Path (Join-Path $temp 'pause.flag')) 'Pause not written'
    Write-Control (Get-AndyAction ('{"pause":false}' | ConvertFrom-Json) 'operator') $temp
    Assert (-not (Test-Path (Join-Path $temp 'pause.flag'))) 'Pause not removed'
    foreach ($shareValue in 0,50,100) {
        Write-Control (Get-AndyAction ((@{share=$shareValue} | ConvertTo-Json) | ConvertFrom-Json) 'owner') $temp
        Assert ((Read-BoundedText (Join-Path $temp 'batch-share.txt')) -eq [string]$shareValue) 'Share write or replacement failed'
    }
    $profile = '{"profile":{"packetMinutes":15,"quietFan":30,"maxTemp":75,"resumeTemp":50}}'
    Write-Control (Get-AndyAction ($profile | ConvertFrom-Json) 'owner') $temp
    Assert (((Read-BoundedText (Join-Path $temp 'gpu-profile.json')) | ConvertFrom-Json).maxTemp -eq 75) 'Profile write failed'
    Write-Control (Get-AndyAction ('{"profile":null}' | ConvertFrom-Json) 'owner') $temp
    Assert (-not (Test-Path (Join-Path $temp 'gpu-profile.json'))) 'Default profile did not delete override'
    Assert (@(Get-ChildItem $temp -Filter '*.tmp').Count -eq 0) 'Temporary control files leaked'
    $bounded = Join-Path $temp 'watch.log'
    [IO.File]::WriteAllText($bounded, ('x' * 70000) + "`nlast line`n")
    Reject { Read-BoundedText $bounded } 'Oversized non-tail text accepted'
    Assert ((Read-BoundedText $bounded -Tail).Trim() -eq 'last line') 'Tail must discard its partial first line'
    $script:linkPath = ''
    function Get-Item {
        param([string]$LiteralPath, [switch]$Force, $ErrorAction)
        if ($LiteralPath -eq $script:linkPath) { return [pscustomobject]@{ Attributes = [IO.FileAttributes]::ReparsePoint } }
        Microsoft.PowerShell.Management\Get-Item -LiteralPath $LiteralPath -Force:$Force -ErrorAction SilentlyContinue
    }
    $script:linkPath = $temp
    Reject { Write-Control (Get-AndyAction ('{"share":25}' | ConvertFrom-Json) 'owner') $temp } 'Reparse control directory accepted'
    $script:linkPath = Join-Path $temp 'batch-share.txt'
    Reject { Write-Control (Get-AndyAction ('{"share":25}' | ConvertFrom-Json) 'owner') $temp } 'Reparse control target accepted'
    $script:linkPath = ''
    $auditPath = Join-Path $temp 'audit.log'
    Write-Audit '100.64.1.1' @{ StableID = 'pc'; role = 'self' } 'pause' 'allowed' $auditPath
    Write-Audit '127.0.0.1' $null '/api/andy' 'refused' $auditPath
    $lines = @(Get-Content $auditPath)
    Assert ($lines.Count -eq 2) 'Audit must have one JSON line per call'
    $record = $lines[0] | ConvertFrom-Json
    Assert ($record.peer -eq '100.64.1.1' -and $record.StableID -eq 'pc' -and $record.role -eq 'self' -and $record.action -eq 'pause' -and $record.result -eq 'allowed') 'Audit fields changed'
    Assert ([datetimeoffset]::Parse($record.time).Offset -eq [timespan]::Zero) 'Audit timestamp must be UTC'
    $record = $lines[1] | ConvertFrom-Json
    Assert ($null -eq $record.StableID -and $null -eq $record.role) 'Unknown identity must be null'
    [IO.File]::WriteAllText($auditPath, ('x' * 5MB))
    Write-Audit '100.64.1.1' @{ StableID = 'pc'; role = 'self' } 'share' 'allowed' $auditPath
    Assert ((Get-Item -LiteralPath "$auditPath.1").Length -eq 5MB -and @(Get-Content $auditPath).Count -eq 1) 'Audit rotation failed'
    'PASS: Andy roles, validation, atomic controls, reparse refusal, audit JSON and rotation'
} finally {
    Remove-Item Function:\Get-Item -ErrorAction SilentlyContinue
    Remove-Item -LiteralPath $temp -Recurse -Force
}
#region presets (self-contained, so a Linux scratch harness can run it with stubbed file readers)
foreach ($role in 'self','operator','owner') {
    Assert ((Get-AndyAction ('{"preset":"aus"}' | ConvertFrom-Json) $role).action -ceq 'preset:aus') 'Preset role rejected'
}
foreach ($body in '{"preset":"x"}','{"preset":"Voll"}','{"preset":null}','{"preset":1}','{"preset":["voll"]}','{"preset":"voll","pause":true}') {
    Reject { Get-AndyAction ($body | ConvertFrom-Json) 'owner' } "Invalid preset accepted: $body"
}
Assert (((Get-AndyAction ('{"preset":"voll"}' | ConvertFrom-Json) 'owner').writes.target -join ',') -ceq 'batch-share.txt,gpu-profile.json,pause.flag') 'Preset write order changed'
$presetDir = Join-Path ([IO.Path]::GetTempPath()) ('bandit-preset-test-' + [guid]::NewGuid().ToString('N'))
$null = New-Item -ItemType Directory -Path $presetDir
try {
    $flag = Join-Path $presetDir 'pause.flag'; $shareFile = Join-Path $presetDir 'batch-share.txt'; $heatFile = Join-Path $presetDir 'gpu-profile.json'
    [IO.File]::WriteAllText($flag, ''); [IO.File]::WriteAllText($shareFile, '20')
    [IO.File]::WriteAllText($heatFile, '{"packetMinutes":5,"quietFan":40,"maxTemp":80,"resumeTemp":60}')
    Write-Change (Get-AndyAction ('{"preset":"voll"}' | ConvertFrom-Json) 'owner') $presetDir
    Assert ((Read-BoundedText $shareFile) -ceq '100' -and -not (Test-Path $heatFile) -and -not (Test-Path $flag)) 'Preset voll wrote the wrong files'
    Write-Change (Get-AndyAction ('{"preset":"normal"}' | ConvertFrom-Json) 'owner') $presetDir
    Assert ((Read-BoundedText $shareFile) -ceq '50' -and -not (Test-Path $heatFile) -and -not (Test-Path $flag)) 'Preset normal wrote the wrong files'
    Write-Change (Get-AndyAction ('{"preset":"leise"}' | ConvertFrom-Json) 'owner') $presetDir
    $heat = (Read-BoundedText $heatFile) | ConvertFrom-Json
    Assert ((Read-BoundedText $shareFile) -ceq '50' -and $heat.packetMinutes -eq 15 -and $heat.quietFan -eq 30 -and $heat.maxTemp -eq 75 -and $heat.resumeTemp -eq 50 -and -not (Test-Path $flag)) 'Preset leise wrote the wrong files'
    Write-Change (Get-AndyAction ('{"preset":"aus"}' | ConvertFrom-Json) 'owner') $presetDir
    Assert ((Test-Path $flag) -and (Read-BoundedText $shareFile) -ceq '50' -and ((Read-BoundedText $heatFile) | ConvertFrom-Json).maxTemp -eq 75) 'Preset aus must only set the flag'
    Write-Change (Get-AndyAction ('{"share":70}' | ConvertFrom-Json) 'owner') $presetDir
    Assert ((Read-BoundedText $shareFile) -ceq '70') 'Single actions must still write through Write-Change'
    Assert (@(Get-ChildItem $presetDir -Filter '*.tmp').Count -eq 0) 'Temporary control files leaked'
} finally { Remove-Item -LiteralPath $presetDir -Recurse -Force }
'PASS: presets write the control files in order'
#endregion presets
#region presetname (self-contained; the files as the owner or an editor may leave them)
$nameDir = Join-Path ([IO.Path]::GetTempPath()) ('bandit-presetname-test-' + [guid]::NewGuid().ToString('N'))
$null = New-Item -ItemType Directory -Path $nameDir
try {
    $quiet = '{"packetMinutes":15,"quietFan":30,"maxTemp":75,"resumeTemp":50}'
    function Clear-Control { Get-ChildItem -LiteralPath $nameDir | Remove-Item -Force }
    function Put([string]$Name, [string]$Text, [switch]$Bom, [switch]$Utf16) {
        $bytes = [Text.Encoding]::UTF8.GetBytes($Text)
        if ($Bom) { $bytes = [byte[]](0xEF, 0xBB, 0xBF) + $bytes }
        # PS 5.1 `"100" > file` writes UTF-16 LE with BOM; the watcher's Get-Content reads it.
        if ($Utf16) { $bytes = [byte[]](0xFF, 0xFE) + [Text.Encoding]::Unicode.GetBytes($Text) }
        [IO.File]::WriteAllBytes((Join-Path $nameDir $Name), [byte[]]$bytes)
    }
    function Expect([string]$Preset, [int]$Share, [string]$Case) {
        $r = Get-PresetName $nameDir
        Assert ($r.preset -ceq $Preset -and $r.share -eq $Share) "Profile name for ${Case}: got $($r.preset)/$($r.share)"
        return $r
    }
    Clear-Control; $r = Expect 'normal' 50 'an empty folder'; Assert ($null -eq $r.heat) 'No profile file must read as the default heat'
    Clear-Control; Put 'batch-share.txt' '100'; $null = Expect 'voll' 100 'share 100'
    Clear-Control; Put 'batch-share.txt' "100`r`n"; $null = Expect 'voll' 100 'share with CRLF'
    Clear-Control; Put 'batch-share.txt' "100`r`n7"; $null = Expect 'voll' 100 'only the first line'
    Clear-Control; Put 'batch-share.txt' '100' -Bom; $null = Expect 'voll' 100 'share with BOM'
    Clear-Control; Put 'batch-share.txt' "100`r`n" -Utf16; $null = Expect 'voll' 100 'a UTF-16 share'
    Clear-Control; Put 'batch-share.txt' 'abc'; $null = Expect 'normal' 50 'an unreadable share'
    Clear-Control; Put 'batch-share.txt' '101'; $null = Expect 'normal' 50 'a share above 100'
    Clear-Control; Put 'batch-share.txt' '20'; $null = Expect 'custom' 20 'share 20'
    Clear-Control; Put 'batch-share.txt' '50'; Put 'gpu-profile.json' $quiet; $r = Expect 'leise' 50 'the quiet profile'
    Assert ($r.heat.maxTemp -eq 75) 'The heat profile must be reported'
    Clear-Control; Put 'gpu-profile.json' $quiet -Bom; $null = Expect 'leise' 50 'the quiet profile with BOM and no share file'
    Clear-Control; Put 'gpu-profile.json' "$quiet`r`n" -Utf16; $null = Expect 'leise' 50 'a UTF-16 quiet profile'
    Clear-Control; Put 'batch-share.txt' '100'; Put 'gpu-profile.json' $quiet; $null = Expect 'custom' 100 'the quiet profile with share 100'
    Clear-Control; Put 'gpu-profile.json' '{"packetMinutes":15,"quietFan":30,"maxTemp":75,"resumeTemp":60}'; $null = Expect 'custom' 50 'another resume temperature'
    foreach ($bad in '{bad', '[1,2]', '{"packetMinutes":true,"quietFan":30,"maxTemp":75,"resumeTemp":50}', '{"packetMinutes":"15","quietFan":30,"maxTemp":75,"resumeTemp":50}', '{"packetMinutes":15,"quietFan":30,"maxTemp":75}', '{"packetMinutes":15,"quietFan":30,"maxTemp":75,"resumeTemp":50,"x":1}') {
        Clear-Control; Put 'gpu-profile.json' $bad; $r = Expect 'custom' 50 "profile $bad"
        Assert ($r.heat -ceq 'invalid') "A broken profile must read as invalid: $bad"
    }
    Clear-Control; Put 'batch-share.txt' '50'; Put 'gpu-profile.json' $quiet; Put 'pause.flag' ''; $r = Expect 'aus' 50 'a paused PC'
    Assert ($r.heat.maxTemp -eq 75) 'A paused PC must still report its heat profile'
} finally { Remove-Item -LiteralPath $nameDir -Recurse -Force }
'PASS: active profile from hand-edited control files'
#endregion presetname
#region probelen (each status worker gets its code as one -EncodedCommand; CreateProcess allows 32767 characters)
foreach ($part in 'Andy', 'Gpu', 'Process', 'Service', 'Autostart', 'Update') {
    # 300 characters cover the try/ConvertTo-Json wrapper Start-Agent adds around the functions.
    $code = (Get-ProbeFunctions $ast $part) + "`n" + ('x' * 300)
    $length = 'C:\Windows\System32\WindowsPowerShell\v1.0\powershell.exe -NoProfile -NonInteractive -EncodedCommand '.Length + [Convert]::ToBase64String([Text.Encoding]::Unicode.GetBytes($code)).Length
    Assert ($length -lt 32767) "The $part probe command is $length characters, over the Windows limit"
    if ($part -eq 'Andy') { "INFO: Andy probe command $length of 32767 characters" }
}
'PASS: every status worker command fits the Windows command line'
#endregion probelen
# Exercise the real dispatcher with external boundaries mocked, without touching C:\bandit-ai.
$script:audits = @(); $script:responses = @(); $script:denyPeer = $false; $script:readCalls = 0; $script:statusCache = @{}
function Get-PeerIdentity { param($Ip, $Method) if ($script:denyPeer) { throw 'Peer denied' }; @{ StableID = 'pc'; role = 'self' } }
function Read-RequestBody { param($Request) $script:readCalls++; throw 'Do not read refused bodies' }
function Write-Audit { param($Peer, $Identity, $Action, $Result) $script:audits += @{ peer=$Peer; action=$Action; result=$Result } }
function Write-RotatedLine { param($Path, $Line) }
function Send-Response { param($Response, $Code, $Value, [switch]$Html) $script:responses += $Code }
$script:origin = $origin
function Dispatch([string]$Method, [string]$Path, [bool]$Denied = $false) {
    $script:denyPeer = $Denied
    $r = New-Request; $r.HttpMethod = $Method
    $r | Add-Member RemoteEndPoint ([Net.IPEndPoint]::new([Net.IPAddress]::Parse('100.64.1.1'), 1234))
    $r | Add-Member RawUrl $Path
    $r | Add-Member Url ([uri]($origin + $Path))
    $response = [pscustomobject]@{}
    $response | Add-Member -MemberType ScriptMethod -Name Close -Value { }
    Invoke-AgentRequest ([pscustomobject]@{ Request=$r; Response=$response })
}
Dispatch 'POST' '/api/andy' $true
Dispatch 'OPTIONS' '/api/andy'
Dispatch 'POST' '/api/admin'
Dispatch 'DELETE' '/api/andy'
Assert (($script:responses -join ',') -eq '403,405,404,404') 'Dispatcher refusal codes changed'
Assert ($script:readCalls -eq 0 -and $script:audits.Count -eq 2) 'Refused requests read bodies or POST audit missing'
'PASS: dispatcher authenticates before body, OPTIONS 405, unknown routes 404, every refused POST audited'
$script:role = 'self'; $script:writes = 0
function Get-PeerIdentity { param($Ip, $Method) @{ StableID = 'fixture'; role = $script:role } }
function Read-RequestBody { param($Request) $script:readCalls++; '{"pause":true}' }
function Assert-AuditWritable { }
function Write-Control { param($Action) Assert ($Action.target -eq 'pause.flag') 'Dispatcher changed action'; $script:writes++ }
foreach ($role in 'self','operator','owner') { $script:role = $role; Dispatch 'POST' '/api/andy' }
Assert ($script:writes -eq 3 -and $script:audits.Count -eq 5) 'Andy roles must write and audit each allowed POST'
Assert (($script:responses[-3..-1] -join ',') -eq '200,200,200') 'Allowed Andy requests failed'
'PASS: all three roles reach only the Andy control route and every allowed POST is audited'
$script:targets = @()
function Write-Control { param($Action) $script:targets += $Action.target }
function Read-RequestBody { param($Request) $script:readCalls++; '{"preset":"leise"}' }
$script:role = 'operator'; Dispatch 'POST' '/api/andy'
Assert (($script:targets -join ',') -ceq 'batch-share.txt,gpu-profile.json,pause.flag' -and $script:audits[-1].action -ceq 'preset:leise' -and $script:responses[-1] -eq 200) 'A preset POST must write its three files in order and audit preset:leise'
'PASS: a preset POST writes its three control files in order with one audit line'
$script:probeFunctions = @{ Andy=''; Gpu=''; Process=''; Service=''; Autostart=''; Update='' }
$script:statusCache = @{}; $script:probeCalls = 0
function Invoke-Program {
    param($Exe, $Arguments, $TimeoutMs)
    Assert ($TimeoutMs -eq 6500) 'Status worker deadline changed'
    $script:probeCalls++
    if ($script:probeCalls -eq 4) { throw 'service provider timeout' }
    '{"fixture":true}'
}
$status = Get-Status
Assert ($status.services.error -eq 'service provider timeout' -and $status.andy.fixture -and $status.updates.fixture) 'Status failures must remain independent'
$null = Get-Status
Assert ($script:probeCalls -eq 6) 'Status cache not used'
# Andy and GPU age out after 3 s, a failed part too; services, autostart and updates are kept for 60 s.
foreach ($key in @($script:statusCache.Keys)) { $script:statusCache[$key].until = $script:statusCache[$key].until.AddSeconds(-5) }
$status = Get-Status
Assert ($script:probeCalls -eq 9 -and $status.services.fixture) 'Only Andy, GPU and the failed part may be probed again'
'PASS: independent time-boxed status failures, per-part cache (fast parts 3 s, failures retried)'
# ConvertFrom-Json hands a JSON array over as one wrapped object that PS 5.1 writes back as
# {"value":[...]}; the page then showed empty process, service and autostart tables (slayer, 2026-10-13).
$script:statusCache = @{}
function Invoke-Program { param($Exe, $Arguments, $TimeoutMs) if ($script:oneRow) { '[{"a":1}]' } else { '[{"a":1},{"a":2}]' } }
$script:oneRow = $false
$json = Get-Status | ConvertTo-Json -Depth 16 -Compress
Assert ($json -match '"processes":\[\{"a":1\},\{"a":2\}\]') "Status arrays must stay JSON arrays: $json"
$script:statusCache = @{}; $script:oneRow = $true
$json = Get-Status | ConvertTo-Json -Depth 16 -Compress
Assert ($json -match '"services":\[\{"a":1\}\]') "A one-row status array must stay a JSON array: $json"
'PASS: status tables reach the page as JSON arrays, also with one row'
# HEAD gets the headers only: HttpListener refuses body bytes there ("bytes exceed Content-Length",
# agent.log on slayer after a curl -I).
$sendAst = $ast.Find({ param($node) $node -is [Management.Automation.Language.FunctionDefinitionAst] -and $node.Name -eq 'Send-Response' }, $true)
. ([scriptblock]::Create($sendAst.Extent.Text))
$script:csp = 'x'
foreach ($head in $true, $false) {
    $response = [pscustomobject]@{ StatusCode = 0; Headers = @{}; ContentType = ''; ContentLength64 = 0; OutputStream = (New-Object IO.MemoryStream) }
    Send-Response $response 404 @{ error = 'Route not found' } -NoBody:$head
    Assert ($response.ContentLength64 -gt 0 -and ($response.OutputStream.Length -eq 0) -eq $head) "HEAD must send headers only, GET the body (head=$head)"
}
'PASS: HEAD answers with headers only'
# Invoke-RestMethod emits llama-server's /slots array as one object; PS 5.1 then writes it as
# {"value":[...],"Count":n} and the page's slot table stays empty (seen on slayer).
#region status (self-contained: a temp control folder and mocked processes, never the PC's own state)
$statusDir = Join-Path ([IO.Path]::GetTempPath()) ('bandit-status-test-' + [guid]::NewGuid().ToString('N'))
$null = New-Item -ItemType Directory -Path $statusDir
$script:cim = @{}; $script:slotCalls = 0
function Get-CimInstance { param($ClassName, $Filter, $OperationTimeoutSec) $script:cim[$Filter] }
function Invoke-RestMethod { $script:slotCalls++; '[{"id":0,"is_processing":true}]' | ConvertFrom-Json }
try {
    $a = Get-AndyStatus $statusDir
    $andyJson = ConvertTo-Json -InputObject $a -Depth 12 -Compress
    Assert ($andyJson -match '"slots":\[\{"id":0' -and $script:slotCalls -eq 1) "Slots must be a JSON array: $andyJson"
    'PASS: llama-server slots reach the page as a JSON array'
    Assert ($a.preset -ceq 'normal' -and $a.share -eq 50 -and $null -eq $a.heat -and $a.cluster -eq $false) "Status must carry the profile: $andyJson"
    [IO.File]::WriteAllText((Join-Path $statusDir 'pause.flag'), '')
    $script:slotCalls = 0; $a = Get-AndyStatus $statusDir
    Assert ($a.slots.skipped -eq $true -and $script:slotCalls -eq 0 -and $a.preset -ceq 'aus' -and $a.paused) 'A paused PC must not probe the slots'
    Remove-Item -LiteralPath (Join-Path $statusDir 'pause.flag')
    $script:cim["Name='ggml-rpc-server.exe'"] = [pscustomobject]@{ ExecutablePath = 'C:\bandit-ai\llama\ggml-rpc-server.exe' }
    $script:slotCalls = 0; $a = Get-AndyStatus $statusDir
    Assert ($a.cluster -eq $true -and $a.slots.skipped -eq $true -and $script:slotCalls -eq 0) 'A running cluster server must be shown and not probed'
    $script:cim["Name='ggml-rpc-server.exe'"] = [pscustomobject]@{ ExecutablePath = 'C:\temp\ggml-rpc-server.exe' }
    $script:slotCalls = 0; $a = Get-AndyStatus $statusDir
    Assert ($a.cluster -eq $false -and $script:slotCalls -eq 1) 'Only the cluster server in C:\bandit-ai\llama counts'
} finally {
    Remove-Item Function:\Invoke-RestMethod, Function:\Get-CimInstance
    Remove-Item -LiteralPath $statusDir -Recurse -Force
}
'PASS: status shows the profile and the cluster, and probes no slots while paused'
#endregion status
# Status parts run in a separate powershell.exe that only gets the functions Start-Agent hands it.
$workerDir = Join-Path ([IO.Path]::GetTempPath()) ('bandit-worker-test-' + [guid]::NewGuid().ToString('N'))
$null = New-Item -ItemType Directory -Path $workerDir
try {
    [IO.File]::WriteAllText((Join-Path $workerDir 'batch-share.txt'), '50')
    [IO.File]::WriteAllText((Join-Path $workerDir 'gpu-profile.json'), '{"packetMinutes":15,"quietFan":30,"maxTemp":75,"resumeTemp":50}')
    $code = (Get-ProbeFunctions $ast 'Andy') + "`n`$ErrorActionPreference = 'Stop'; ConvertTo-Json -Compress -InputObject (Get-PresetName '$workerDir')"
    $encoded = [Convert]::ToBase64String([Text.Encoding]::Unicode.GetBytes($code))
    $out = & "$env:WINDIR\System32\WindowsPowerShell\v1.0\powershell.exe" -NoProfile -NonInteractive -EncodedCommand $encoded
    Assert ((($out | Out-String) | ConvertFrom-Json).preset -ceq 'leise') "The Andy probe worker lacks a function: $out"
} finally { Remove-Item -LiteralPath $workerDir -Recurse -Force }
'PASS: the Andy probe worker has every function it calls'
$diagText = [IO.File]::ReadAllText((Join-Path $PSScriptRoot 'diag.ps1'))
Assert ($diagText -match "'Get-Presets'" -and $diagText -match "'Get-PresetName'") 'diag andy must load the preset helpers'
'PASS: diag andy has the preset helpers'
#region page
$ui =[IO.File]::ReadAllText((Join-Path $PSScriptRoot 'ui.html'))
Assert ([regex]::Matches($ui, '(?i)<script\b').Count -eq 1 -and [regex]::Matches($ui, '(?s)<script>(.*?)</script>').Count -eq 1) 'Exactly one inline script required'
Assert ($ui -notmatch '(?i)innerHTML|outerHTML|insertAdjacentHTML|document\.write|<script[^>]+src=') 'Unsafe DOM or external script'
Assert ($ui -match 'textContent' -and $ui -match 'createElement') 'Safe DOM construction missing'
Assert ($ui -notmatch '(?i)https?://') 'UI must not make external requests'
'PASS: single inline script, textContent rendering, no external requests'
Assert ($ui -match '<meta name="color-scheme" content="dark">') 'The page must ask for dark browser colours'
foreach ($name in 'voll','normal','leise','aus') { Assert ($ui -match "preset: '$name'") "Preset button missing: $name" }
Assert ($ui -notmatch 'Leises Albert-Profil|Standardprofil|Fortsetzen') 'The old pause and heat buttons must be gone'
Assert ($ui -notmatch '(?i)<style|\sstyle=') 'The CSP allows no inline styles'
'PASS: dark page with the four profile buttons and no inline styles'
#endregion page
$agentText = [IO.File]::ReadAllText((Join-Path $PSScriptRoot 'agent.ps1'))
Assert ($agentText -match 'OPEN_REPARSE_POINT' -and $agentText -match 'file.parents.Add') 'Runtime reads must pin ancestors and open without following links'
Assert ($agentText -notmatch 'Access-Control-Allow' -and $agentText -notmatch 'https://[+*]') 'CORS or wildcard listener forbidden'
Assert ($agentText -match 'ComputeHash' -and $agentText -match 'X-Frame-Options' -and $agentText -match 'Cache-Control') 'CSP hash and security headers missing'
Assert ($agentText -match '\$p.Kill\(\)' -and $agentText -match 'WaitForExit\(\$TimeoutMs\)') 'Process deadlines must kill timed-out children'
Assert ($agentText -match "/slots' -TimeoutSec 2 -MaximumRedirection 0") 'SYSTEM must not follow a redirect from whatever listens on the slots port'
Assert ($agentText -match '(?s)while \(\$true\) \{\s*try \{ Start-Agent \}' -and $agentText -notmatch '(?m)^\s*exit 1') 'The agent must restart itself; Task Scheduler does not after an error exit'
'PASS: runtime no-follow reads, fail-closed process deadlines, exact listener and response headers'
# diag.ps1, the forced command of Claude's read-only key: fixed requests only, nothing else runs.
$diagAst = [Management.Automation.Language.Parser]::ParseFile((Join-Path $PSScriptRoot 'diag.ps1'), [ref]$null, [ref]$null)
. ([scriptblock]::Create($diagAst.Find({ param($node) $node -is [Management.Automation.Language.FunctionDefinitionAst] -and $node.Name -eq 'Invoke-Diag' }, $true).Extent.Text))
function Get-AndyStatus { @{ mode = 'fixture' } }
function Get-GpuStatus { @{ temp = 61 } }
function Read-BoundedText { param($Path, [switch]$Tail) "read:$Path tail:$Tail" }
Assert ((Invoke-Diag 'andy') -match '"mode":\s*"fixture"') 'Diag andy failed'
Assert ((Invoke-Diag ' gpu ') -match '"temp":\s*61') 'Diag gpu failed'
Assert ((Invoke-Diag 'watch-log') -ceq 'read:C:\bandit-ai\runtime\watch.log tail:True') 'Diag watch-log must tail the runtime log'
Assert ((Invoke-Diag 'audit-log') -ceq 'read:C:\bandit-ai\agent\audit.log tail:True') 'Diag audit-log must tail the audit log'
foreach ($bad in '', 'GPU', 'gpu; whoami', 'gpu whoami', 'watch-log ..\..\x', 'powershell', 'cmd /c whoami') {
    Reject { Invoke-Diag $bad } "Diag accepted: $bad"
}
'PASS: diag answers only its fixed read-only requests'
