<#
  Measures the running app's CPU and memory: nocturne.exe plus every process
  it started (the WebView2 browser, renderer and GPU processes), over a few
  seconds. Prints each process with its WebView2 role, then the total as a
  share of one core and of the whole machine (what Task Manager shows), and
  the combined working set. Used for the quality bars in PROMPT.md §15.

  Usage (while `npm run tauri dev` or a built Nocturne is running):
    powershell -File scripts/measure-cpu.ps1            # 10 s sample
    powershell -File scripts/measure-cpu.ps1 -Seconds 20
#>
param([int]$Seconds = 10, [string]$ProcessName = "nocturne")

$root = Get-Process -Name $ProcessName -ErrorAction Stop | Select-Object -First 1
$all = Get-CimInstance Win32_Process | Select-Object ProcessId, ParentProcessId, Name, CommandLine

# The app and all its descendants.
$ids = [System.Collections.Generic.HashSet[int]]::new()
[void]$ids.Add($root.Id)
do {
  $added = 0
  foreach ($p in $all) {
    if ($ids.Contains([int]$p.ParentProcessId) -and $ids.Add([int]$p.ProcessId)) { $added++ }
  }
} while ($added -gt 0)

# Label WebView2 processes by role (--type=renderer, gpu-process, ...).
$label = @{}
foreach ($p in $all) {
  if (-not $ids.Contains([int]$p.ProcessId)) { continue }
  $type = if ($p.CommandLine -match '--type=([\w-]+)') { $Matches[1] } else { 'main' }
  if ($p.CommandLine -match '--utility-sub-type=([\w.]+)') { $type += ":" + $Matches[1] }
  $label[[int]$p.ProcessId] = "$($p.Name) [$type]"
}

$before = @{}
foreach ($id in $ids) {
  $proc = Get-Process -Id $id -ErrorAction SilentlyContinue
  if ($proc) { $before[$id] = $proc.TotalProcessorTime.TotalMilliseconds }
}
$started = Get-Date
Start-Sleep -Seconds $Seconds
$wallMs = ((Get-Date) - $started).TotalMilliseconds
$cores = [Environment]::ProcessorCount

$totalMs = 0
$memory = 0
foreach ($id in $ids) {
  $proc = Get-Process -Id $id -ErrorAction SilentlyContinue
  if (-not $proc -or -not $before.ContainsKey($id)) { continue }
  $deltaMs = $proc.TotalProcessorTime.TotalMilliseconds - $before[$id]
  $totalMs += $deltaMs
  $memory += $proc.WorkingSet64
  "{0,6:N1} % of one core  {1}" -f (100 * $deltaMs / $wallMs), $label[$id]
}
""
"Total: {0:N1} % of one core = {1:N2} % of the machine ({2} logical cores)" -f `
  (100 * $totalMs / $wallMs), (100 * $totalMs / ($wallMs * $cores)), $cores
"Working set: {0:N0} MB across {1} processes" -f ($memory / 1MB), $ids.Count
