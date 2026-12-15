# Starts tools/serve.mjs with whichever Node.js this computer has.
# Node is not on PATH here: the Codex runtimes carry one, but their folders change name with every
# update, so look for the newest instead of hard-coding a path. Arguments go to serve.mjs.
$candidates = @()
$onPath = Get-Command node -ErrorAction SilentlyContinue
if ($onPath) { $candidates += $onPath.Source }
$candidates += Get-ChildItem "C:\Program Files\WindowsApps" -Directory -Filter "OpenAI.CodexPrimaryRuntime*" -ErrorAction SilentlyContinue |
  Sort-Object Name -Descending | ForEach-Object { Join-Path $_.FullName "dependencies\node\bin\node.exe" }
$candidates += Get-ChildItem "$env:LOCALAPPDATA\OpenAI\Codex\runtimes" -Recurse -Filter node.exe -ErrorAction SilentlyContinue |
  Sort-Object LastWriteTime -Descending | ForEach-Object { $_.FullName }
$node = $candidates | Where-Object { $_ -and (Test-Path $_) } | Select-Object -First 1
if (-not $node) {
  Write-Error "Node.js was not found. Install it from https://nodejs.org, then run: node tools/serve.mjs"
  exit 1
}
& $node (Join-Path $PSScriptRoot "serve.mjs") @args
exit $LASTEXITCODE
