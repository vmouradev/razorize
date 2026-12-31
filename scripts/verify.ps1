#Requires -Version 5.1
[CmdletBinding()]
param(
    [ValidateSet("fast", "full")]
    [string]$Mode = "full",
    [string]$WorkDir = "",
    [string]$BaseRef = ""
)

$ErrorActionPreference = "Stop"
$ScriptRepoRoot = Split-Path -Parent $PSScriptRoot
$RepoRoot = if ($WorkDir) { (Resolve-Path $WorkDir).Path } else { $ScriptRepoRoot }
$DiffGuardScript = Join-Path $ScriptRepoRoot "scripts\guards\diff-guard.mjs"
$CreatedJunction = ""
$PreviousBaseRef = $env:DIFF_BASE_REF
Push-Location $RepoRoot

function Invoke-Step {
    param([string]$Name, [scriptblock]$Command)
    $prev = $ErrorActionPreference
    $ErrorActionPreference = "Continue"
    $output = & $Command 2>&1
    $code = $LASTEXITCODE
    $ErrorActionPreference = $prev
    if ($code -ne 0) {
        Write-Host "[verify:$Mode] FAILED at '$Name' (exit $code):" -ForegroundColor Red
        $output | ForEach-Object { Write-Host $_ }
        throw "Step '$Name' failed with exit code $code"
    }
}

try {
    if ($BaseRef) {
        $env:DIFF_BASE_REF = $BaseRef
    }

    if ($Mode -eq "full") {
        Invoke-Step "dotnet format" { dotnet format Transpiler.sln --verify-no-changes --verbosity minimal }
    }

    Invoke-Step "dotnet build (Release + WarningsAsErrors)" { dotnet build Transpiler.sln -c Release --nologo --verbosity quiet }
    Invoke-Step "dotnet test (Behavior + Architecture)" { dotnet test Transpiler.sln -c Release --no-build --nologo --verbosity minimal }

    $TsxDir = Join-Path $RepoRoot "src\Transpiler.Tsx"
    if (Test-Path (Join-Path $TsxDir "package.json")) {
        $TsxNodeModules = Join-Path $TsxDir "node_modules"
        if (-not (Test-Path $TsxNodeModules)) {
            $SourceNodeModules = Join-Path $ScriptRepoRoot "src\Transpiler.Tsx\node_modules"
            if (Test-Path $SourceNodeModules) {
                cmd /c mklink /J "$TsxNodeModules" "$SourceNodeModules" | Out-Null
                if ($LASTEXITCODE -eq 0) {
                    $CreatedJunction = $TsxNodeModules
                }
            }
        }
        Invoke-Step "Transpiler.Tsx tests" {
            Push-Location $TsxDir
            try { npm test } finally { Pop-Location }
        }
        if ($Mode -eq "full") {
            Invoke-Step "Transpiler.Tsx integration tests" {
                Push-Location $TsxDir
                try { npm run test:integration } finally { Pop-Location }
            }
        }
    }

    Invoke-Step "diff-guard (No comments / Anti-tamper)" { node $DiffGuardScript }

    Write-Host "[verify:$Mode] OK" -ForegroundColor Green
} catch {
    exit 1
} finally {
    if ($CreatedJunction -and (Test-Path $CreatedJunction)) {
        cmd /c rmdir "$CreatedJunction" | Out-Null
    }
    if ($null -eq $PreviousBaseRef) {
        Remove-Item Env:DIFF_BASE_REF -ErrorAction SilentlyContinue
    } else {
        $env:DIFF_BASE_REF = $PreviousBaseRef
    }
    Pop-Location
}
