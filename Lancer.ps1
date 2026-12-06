# Agendact — ouvre l'app en ligne (PC éteint OK). -Local pour le Python Wi-Fi.
$ErrorActionPreference = "Stop"
$root = Split-Path -Parent $MyInvocation.MyCommand.Path
$port = if ($env:SERT_PORT) { [int]$env:SERT_PORT } else { 4848 }
$public = "https://agendact.onrender.com/"
$hostFile = Join-Path $root "app\host.json"
if (Test-Path -LiteralPath $hostFile) {
    try {
        $j = Get-Content -LiteralPath $hostFile -Raw -Encoding UTF8 | ConvertFrom-Json
        if ($j.url) { $public = [string]$j.url }
    } catch {}
}
$wantLocal = $args -contains "-Local"
$url = if ($wantLocal) { "http://127.0.0.1:$port/" } else { $public }
$health = "http://127.0.0.1:$port/api/health"
$logDir = Join-Path $root "data"
$log = Join-Path $logDir "agendact-launch.log"

function Write-Log([string]$msg) {
    try {
        if (-not (Test-Path $logDir)) { New-Item -ItemType Directory -Force -Path $logDir | Out-Null }
        Add-Content -LiteralPath $log -Value ("{0}  {1}" -f (Get-Date -Format "yyyy-MM-dd HH:mm:ss"), $msg) -Encoding UTF8
    } catch {}
}

function Show-Fail([string]$msg) {
    Write-Log "ERREUR $msg"
    try {
        $w = New-Object -ComObject WScript.Shell
        $w.Popup($msg, 12, "Agendact", 16) | Out-Null
    } catch {}
}

function Test-Up {
    try {
        $req = [System.Net.WebRequest]::Create($health)
        $req.Proxy = $null
        $req.Timeout = 800
        $req.Method = "GET"
        $resp = $req.GetResponse()
        $code = [int]$resp.StatusCode
        $resp.Close()
        return $code -eq 200
    } catch { return $false }
}

function Find-Python {
    $names = @("pythonw.exe", "python.exe")
    $dirs = @(
        "$env:LOCALAPPDATA\Programs\Python\Python313",
        "$env:LOCALAPPDATA\Programs\Python\Python312",
        "$env:LOCALAPPDATA\Programs\Python\Python311",
        "$env:LOCALAPPDATA\Programs\Python\Python310",
        "C:\Python313",
        "C:\Python312"
    )
    foreach ($d in $dirs) {
        foreach ($n in $names) {
            $p = Join-Path $d $n
            if (Test-Path -LiteralPath $p) { return $p }
        }
    }
    foreach ($cmd in @("pythonw", "python")) {
        $c = Get-Command $cmd -ErrorAction SilentlyContinue
        if ($c -and $c.Source -and ($c.Source -notmatch "WindowsApps")) { return $c.Source }
    }
    return $null
}

function Open-App {
    $sh = New-Object -ComObject WScript.Shell
    $sh.Run($url, 1, $false) | Out-Null
}

function Ensure-LanFirewall([int]$p) {
    try {
        $existing = Get-NetFirewallRule -DisplayName "Agendact local" -ErrorAction SilentlyContinue
        if ($existing) { return }
        New-NetFirewallRule -DisplayName "Agendact local" -Direction Inbound -Action Allow -Protocol TCP -LocalPort $p -Profile Private -ErrorAction Stop | Out-Null
        Write-Log "pare-feu prive ok"
    } catch {
        Write-Log "pare-feu ignore"
    }
}

Write-Log "lancement root=$root url=$url local=$wantLocal"

if ($wantLocal) {
    if (-not (Test-Up)) {
        $py = Find-Python
        if (-not $py) {
            Show-Fail "Python introuvable. Installez Python 3 puis relancez Agendact."
            exit 1
        }
        Write-Log "python $py"
        $server = Join-Path $root "server.py"
        Start-Process -FilePath $py -ArgumentList "`"$server`"" -WorkingDirectory $root -WindowStyle Hidden | Out-Null
        $ok = $false
        foreach ($i in 1..50) {
            Start-Sleep -Milliseconds 120
            if (Test-Up) { $ok = $true; break }
        }
        if (-not $ok) {
            Show-Fail "Agendact n'a pas demarre sur $url"
            exit 1
        }
    }
    Ensure-LanFirewall $port
}

Write-Log "ouvre $url"
Open-App
Write-Host "Agendact  $url"
if ($wantLocal) {
    try {
        $h = Invoke-RestMethod -Uri $health -TimeoutSec 2
        if ($h.lan -and $h.lan -ne "127.0.0.1") {
            Write-Host ("Telephone / tablette  http://{0}:{1}/" -f $h.lan, $port)
        }
    } catch {}
}
