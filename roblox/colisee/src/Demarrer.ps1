param([string]$Source)
& (Get-Command node.exe -ErrorAction Stop).Source (Join-Path $PSScriptRoot 'start.mjs') $Source
exit $LASTEXITCODE
