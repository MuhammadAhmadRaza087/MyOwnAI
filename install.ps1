# MyOwnAI installer for Windows. Safe to run again: it keeps your settings, chats and models.
# Run it with:  powershell -ExecutionPolicy Bypass -File install.ps1
$ErrorActionPreference = 'Stop'
Set-Location $PSScriptRoot

# What is typed stays off the screen.
function Read-Secret($Text) { (New-Object Net.NetworkCredential('', (Read-Host $Text -AsSecureString))).Password }
function Stop-Install($Text) { Write-Host "`nStopped: $Text" -ForegroundColor Red; exit 1 }

if (-not (Get-Command docker -ErrorAction SilentlyContinue)) { Stop-Install 'Install Docker Desktop from https://docker.com, start it, then run this again.' }
$ErrorActionPreference = 'Continue'
docker info *> $null
if ($LASTEXITCODE -ne 0) { Stop-Install 'Docker Desktop is not running. Start it and run this again.' }
$ErrorActionPreference = 'Stop'

function New-Password {
    while ($true) {
        $Password = Read-Secret 'Choose a password, 10 characters or more. It stays hidden (Enter makes one for you)'
        if (-not $Password) {
            $Bytes = New-Object byte[] 9
            [Security.Cryptography.RandomNumberGenerator]::Create().GetBytes($Bytes)
            $Password = -join ($Bytes | ForEach-Object { $_.ToString('x2') })
            Write-Host "Your password: $Password"
            return $Password
        }
        if ($Password.Length -lt 10) { Write-Host 'That is too short.'; continue }
        if ((Read-Secret 'Type it again') -ceq $Password) { return $Password }
        Write-Host 'Those two were not the same.'
    }
}

$Password = ''
$NewEnv = -not (Test-Path .env)
# Docker finds the chats and models by the project name. An install from before the new name must go on using the old one.
if ((Test-Path .env) -and -not (Select-String -Path .env -Pattern '^COMPOSE_PROJECT_NAME=.' -Quiet)) {
    if (docker volume ls -q --filter 'name=^my-own-llm_data$') { [IO.File]::AppendAllText((Join-Path $PSScriptRoot '.env'), "`nCOMPOSE_PROJECT_NAME=my-own-llm`n") }
}
if (Test-Path .env) {
    Write-Host "`nKeeping the settings in your .env file."
    # A .env file can be there before the app is, for example a copy of .env.example. Then there is no password yet.
    $Project = 'myownai'
    $Match = Select-String -Path .env -Pattern '^COMPOSE_PROJECT_NAME=(\S+)' | Select-Object -Last 1
    if ($Match) { $Project = $Match.Matches[0].Groups[1].Value }
    if (-not (docker volume ls -q --filter "name=^${Project}_data$")) { $Password = New-Password }
} else {
    $Password = New-Password
    # Written without a BOM, which Docker Compose would read as part of the first name.
    $Lines = 'APP_PORT=3000', 'AUTO_DOWNLOAD_MODEL=qwen3.5-4b', ''
    [IO.File]::WriteAllText((Join-Path $PSScriptRoot '.env'), ($Lines -join "`n"))
}

Write-Host "`nBuilding and starting. The first time takes several minutes."
docker compose build
# Forget the new settings, or the next run would skip the password question.
if ($LASTEXITCODE -ne 0) { if ($NewEnv) { Remove-Item .env }; Stop-Install 'Docker could not build the app. The messages above say why.' }
if ($Password) {
    # Goes in through stdin and is saved only as a hash. It never touches .env.
    $OutputEncoding = New-Object Text.UTF8Encoding $false
    $Password | docker compose run --rm -T --no-deps app node scripts/set-password.mjs
    if ($LASTEXITCODE -ne 0) {
        if ($NewEnv) { Remove-Item .env; Stop-Install 'The password could not be saved. Run this again.' }
        Stop-Install 'The password could not be saved. Set it with: docker compose run --rm --no-deps app node scripts/set-password.mjs'
    }
    $Password = ''
}
docker compose up -d
if ($LASTEXITCODE -ne 0) { Stop-Install 'Docker could not start the app. The messages above say why.' }

$Port = 3000
$Match = Select-String -Path .env -Pattern '^APP_PORT=(\d+)' | Select-Object -Last 1
if ($Match) { $Port = $Match.Matches[0].Groups[1].Value }
$Url = "http://localhost:$Port"
$Ready = $false
for ($i = 0; $i -lt 60 -and -not $Ready; $i++) {
    try { $Ready = (Invoke-WebRequest "$Url/api/health" -UseBasicParsing -TimeoutSec 3).StatusCode -eq 200 } catch { Start-Sleep 2 }
}
if (-not $Ready) { Stop-Install 'The app did not start. See why with: docker compose logs app' }
Write-Host "`nReady: $Url" -ForegroundColor Green
Write-Host 'The first model is downloading in the background. The page shows its progress.'
Start-Process $Url
