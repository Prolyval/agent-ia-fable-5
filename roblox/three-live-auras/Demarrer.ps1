param([string]$Source)
$ErrorActionPreference = 'Stop'
if (-not $Source) {
    $candidate = Join-Path $PSScriptRoot 'aura-tiers'
    if (Test-Path -LiteralPath (Join-Path $candidate 'js/auras') -PathType Container) {
        $Source = $candidate
    } else {
        Add-Type -AssemblyName System.Windows.Forms
        $picker = New-Object System.Windows.Forms.FolderBrowserDialog
        $picker.Description = 'Choisir le dossier aura-tiers contenant js/auras'
        if ($picker.ShowDialog() -ne [System.Windows.Forms.DialogResult]::OK) { exit 0 }
        $Source = $picker.SelectedPath
    }
}
$project = (Resolve-Path -LiteralPath $Source).Path
if (-not (Test-Path -LiteralPath (Join-Path $project 'js/auras') -PathType Container)) {
    throw 'Le dossier choisi doit contenir js/auras.'
}
$nodeBinary = (Get-Command node.exe -ErrorAction Stop).Source
& $nodeBinary (Join-Path $PSScriptRoot 'serve.mjs') $project (Join-Path $PSScriptRoot 'lune.exe')
exit $LASTEXITCODE
