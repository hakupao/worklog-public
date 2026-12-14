<#
  毎時 0 分に `wl harvest` を静かに実行する Windows タスクスケジューラのタスクを登録します。

  使い方 (PowerShell):
    ./scripts/schtasks-harvest.ps1            # 毎時 0 分、フルモード
    ./scripts/schtasks-harvest.ps1 -Tiered    # 15 分ごと (:00/:15/:30/:45)、`wl harvest --tiered`

  -Tiered (設計書 2026-10-20-tiered-harvest-design.md §5.10): 15 分ごとに起動し、どの段 (15 分 / 1 時間 /
  1 日 / 1 週) が期限かは wl が collector_state.json から決める。ExecutionTimeLimit は 14 分、
  MultipleInstances は IgnoreNew (前の回が終わっていなければその回は飛ばす)。
  -Tiered なしで再実行すると毎時のフルモードに戻る。戻すときは先に tiered-rollback を 1 回実行する (§5.11)。

  ウィンドウは出ません: 実行は conhost.exe --headless 経由で、出力は
  %USERPROFILE%\.worklog\harvest.log に追記されます（Mac の /tmp/worklog-harvest.log に相当）。
  実行するのはリポジトリの bin\wl.exe (Go 版) です。無ければ登録せずに失敗します
  (先に scripts\update-wl.ps1 で置く)。リポジトリを移動したら再実行してください。
  タスクを削除する場合:
    Unregister-ScheduledTask -TaskName "WorklogHarvest" -Confirm:$false
    Remove-Item "$env:USERPROFILE\.worklog\harvest-task.cmd"
#>

param([switch]$Tiered)

$ErrorActionPreference = "Stop"

$WorklogRoot = (Resolve-Path (Join-Path $PSScriptRoot "..")).Path
$WlExe = Join-Path $WorklogRoot "bin\wl.exe"
if (-not (Test-Path -LiteralPath $WlExe -PathType Leaf)) {
    throw "bin\wl.exe not found: $WlExe; install it first: scripts\update-wl.ps1 -Tag <wl-vX.Y.Z> -Dest bin"
}
$WlCommand = if ($Tiered) { "`"$WlExe`" harvest --tiered" } else { "`"$WlExe`" harvest" }
$WorklogHome = Join-Path $env:USERPROFILE ".worklog"
$LogPath = Join-Path $WorklogHome "harvest.log"
$CmdPath = Join-Path $WorklogHome "harvest-task.cmd"
New-Item -ItemType Directory -Force -Path $WorklogHome | Out-Null

# 実際のコマンドはこの .cmd に書く。タスクには「conhost --headless <cmd のパス>」という引用符の
# 入れ子のない 1 トークンだけを渡すので、ユーザー名やリポジトリのパスに空白があっても壊れない。
# `exit /b %ERRORLEVEL%` で wl の終了コードをそのまま返す。
# cmd.exe はバッチファイルをシステムの ANSI コードページで読む。Encoding.Default は Windows PowerShell 5.1
# (Win11 の既定) では ANSI だが pwsh 7 では UTF-8 なので、パスに日本語が入る場合は 5.1 で実行すること。
$Lines = @(
    "@echo off",
    "cd /d `"$WorklogRoot`"",
    "$WlCommand >> `"$LogPath`" 2>&1",
    "exit /b %ERRORLEVEL%"
)
[System.IO.File]::WriteAllLines($CmdPath, $Lines, [System.Text.Encoding]::Default)

# wl を直接 Execute にするとタスク実行のたびにコンソールウィンドウが前面に出る。
# conhost --headless はウィンドウを作らずに子プロセスを走らせる。ただし子の終了コードは
# LastTaskResult に伝わらない (常に 0。2026-09-30 に Win11 で確認: `conhost --headless cmd /c exit 7`
# も 0)。失敗の有無は harvest.log の末尾で見る (win11-onboarding.md の C3b)。
$Action = New-ScheduledTaskAction -Execute "conhost.exe" `
    -Argument "--headless `"$CmdPath`"" `
    -WorkingDirectory $WorklogRoot

# 毎時 0 分 (-Tiered なら 0/15/30/45 分)。開始を当日 0:00 にしているので繰り返しはその時刻にそろう。
# RepetitionDuration を省くと無期限に繰り返す。開始時刻が過去なので、登録直後に
# 1 回すぐ実行されることがある (StartWhenAvailable)。
$Interval = if ($Tiered) { New-TimeSpan -Minutes 15 } else { New-TimeSpan -Hours 1 }
$Trigger = New-ScheduledTaskTrigger -Once -At (Get-Date).Date `
    -RepetitionInterval $Interval

# StartWhenAvailable: スリープ等で時刻を逃した場合、復帰後すぐに実行する。
# ExecutionTimeLimit: 要約 (claude -p) が固まっても次の回を塞がない (毎時 50 分、-Tiered は 14 分)。
# MultipleInstances IgnoreNew: 前の回がまだ動いていれば新しい回は起動しない (wl のロックと二重の守り)。
# バッテリー駆動でも実行する (既定では AC 電源のときしか動かない)。
$Limit = if ($Tiered) { New-TimeSpan -Minutes 14 } else { New-TimeSpan -Minutes 50 }
$Settings = New-ScheduledTaskSettingsSet -StartWhenAvailable `
    -ExecutionTimeLimit $Limit -MultipleInstances IgnoreNew `
    -AllowStartIfOnBatteries -DontStopIfGoingOnBatteries

Register-ScheduledTask -TaskName "WorklogHarvest" `
    -Action $Action `
    -Trigger $Trigger `
    -Settings $Settings `
    -Description $(if ($Tiered) { "wl harvest --tiered (worklog) を 15 分ごとに静かに実行" } else { "wl harvest (worklog) を毎時 0 分に静かに実行" }) `
    -Force | Out-Null

Write-Host "Registered scheduled task 'WorklogHarvest' ($(if ($Tiered) { 'every 15 min, --tiered' } else { 'hourly' }), headless) using bin\wl.exe at: $WlExe"
Write-Host "Launcher: $CmdPath"
Write-Host "Output goes to: $LogPath"
