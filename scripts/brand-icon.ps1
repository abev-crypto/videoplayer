$ErrorActionPreference = 'Stop'
& node --experimental-strip-types (Join-Path $PSScriptRoot 'brand-icon.ts')
if ($LASTEXITCODE -ne 0) {exit $LASTEXITCODE}
