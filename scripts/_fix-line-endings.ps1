param([string]$Path)
$content = [System.IO.File]::ReadAllText($Path)
$fixed = $content -replace "(?<!\r)\n", "`r`n"
[System.IO.File]::WriteAllText($Path, $fixed, [System.Text.Encoding]::ASCII)
Write-Host "Fixed: $Path"
