# PuxCode launcher: the desktop shortcut runs this (through launcher.vbs, so no console flashes).
# Shows a loading screen while puxcode starts FreeLLMAPI and OpenCode in the background, then opens
# OpenCode in its own app window. If everything is already running, it opens OpenCode at once.

$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName PresentationFramework, PresentationCore, WindowsBase

$Root = Split-Path -Parent $MyInvocation.MyCommand.Path
$Deps = Join-Path $Root '.deps'
$Log = Join-Path $Deps 'puxcode.log'
$ErrLog = Join-Path $Deps 'puxcode.err.log'
$PasswordFile = Join-Path $Deps 'opencode-password.txt'
New-Item -ItemType Directory -Force $Deps | Out-Null

function Test-Port([int]$Port) {
  return [bool](Get-NetTCPConnection -LocalPort $Port -State Listen -ErrorAction SilentlyContinue)
}

# OpenCode in an Edge app window (no tabs or address bar), signed in; the default browser when Edge is missing.
function Open-OpenCode {
  $password = (Get-Content -Raw $PasswordFile).Trim()
  $token = [Convert]::ToBase64String([Text.Encoding]::UTF8.GetBytes("opencode:$password"))
  $url = "http://127.0.0.1:4096/?auth_token=$([Uri]::EscapeDataString($token))"
  $edge = @(
    (Join-Path ${env:ProgramFiles(x86)} 'Microsoft\Edge\Application\msedge.exe'),
    (Join-Path $env:ProgramFiles 'Microsoft\Edge\Application\msedge.exe')
  ) | Where-Object { Test-Path $_ } | Select-Object -First 1
  if ($edge) { Start-Process $edge -ArgumentList @("--app=$url", '--window-size=1600,1000') }
  else { Start-Process $url }
}

if ((Test-Port 4096) -and (Test-Path $PasswordFile)) {
  Open-OpenCode
  exit 0
}

# ── Loading screen ───────────────────────────────────────────────────────────
[xml]$xaml = @'
<Window xmlns="http://schemas.microsoft.com/winfx/2006/xaml/presentation"
        xmlns:x="http://schemas.microsoft.com/winfx/2006/xaml"
        Title="PuxCode" Width="460" Height="430" WindowStyle="None" AllowsTransparency="True"
        Background="Transparent" WindowStartupLocation="CenterScreen" ResizeMode="NoResize" Topmost="True">
  <Border CornerRadius="18" Margin="14" Padding="30,26,30,24">
    <Border.Background>
      <LinearGradientBrush StartPoint="0,0" EndPoint="1,1">
        <GradientStop Color="#FF0F172A" Offset="0"/>
        <GradientStop Color="#FF1E1B4B" Offset="1"/>
      </LinearGradientBrush>
    </Border.Background>
    <Border.Effect>
      <DropShadowEffect BlurRadius="24" ShadowDepth="0" Opacity="0.45" Color="#FF000000"/>
    </Border.Effect>
    <Grid>
      <Button x:Name="CloseButton" Content="✕" HorizontalAlignment="Right" VerticalAlignment="Top" Margin="0,-10,-14,0"
              Width="28" Height="28" Background="Transparent" BorderThickness="0" Foreground="#FF64748B"
              FontSize="13" Cursor="Hand" ToolTip="Close"/>
      <StackPanel>
        <StackPanel Orientation="Horizontal">
          <Image x:Name="Logo" Width="52" Height="52"/>
          <StackPanel Margin="14,2,0,0" VerticalAlignment="Center">
            <TextBlock Text="PuxCode" FontSize="26" FontWeight="SemiBold" Foreground="White" FontFamily="Segoe UI"/>
            <TextBlock Text="Coding agent on free LLMs" FontSize="13" Foreground="#FF94A3B8" FontFamily="Segoe UI"/>
          </StackPanel>
        </StackPanel>

        <StackPanel Margin="0,28,0,0">
          <StackPanel Orientation="Horizontal" Margin="0,0,0,12">
            <TextBlock x:Name="Mark0" Width="24" FontSize="15" Foreground="#FF475569" Text="○"/>
            <TextBlock x:Name="Step0" FontSize="14" Foreground="#FFCBD5E1" FontFamily="Segoe UI" Text="Checking for updates"/>
          </StackPanel>
          <StackPanel Orientation="Horizontal" Margin="0,0,0,12">
            <TextBlock x:Name="Mark1" Width="24" FontSize="15" Foreground="#FF475569" Text="○"/>
            <TextBlock x:Name="Step1" FontSize="14" Foreground="#FFCBD5E1" FontFamily="Segoe UI" Text="Starting FreeLLMAPI"/>
          </StackPanel>
          <StackPanel Orientation="Horizontal" Margin="0,0,0,12">
            <TextBlock x:Name="Mark2" Width="24" FontSize="15" Foreground="#FF475569" Text="○"/>
            <TextBlock x:Name="Step2" FontSize="14" Foreground="#FFCBD5E1" FontFamily="Segoe UI" Text="Loading free models"/>
          </StackPanel>
          <StackPanel Orientation="Horizontal">
            <TextBlock x:Name="Mark3" Width="24" FontSize="15" Foreground="#FF475569" Text="○"/>
            <TextBlock x:Name="Step3" FontSize="14" Foreground="#FFCBD5E1" FontFamily="Segoe UI" Text="Starting OpenCode"/>
          </StackPanel>
        </StackPanel>

        <ProgressBar x:Name="Progress" Height="4" Margin="0,26,0,0" IsIndeterminate="True"
                     Background="#FF1E293B" Foreground="#FFA855F7" BorderThickness="0"/>
        <TextBlock x:Name="Detail" Margin="0,12,0,0" FontSize="12" Foreground="#FF64748B" FontFamily="Consolas"
                   TextTrimming="CharacterEllipsis" Text="Starting…"/>

        <StackPanel x:Name="Actions" Orientation="Horizontal" HorizontalAlignment="Right" Margin="0,16,0,0" Visibility="Collapsed">
          <Button x:Name="LogButton" Content="Open log" Padding="14,6" Margin="0,0,8,0" Cursor="Hand"
                  Background="#FF334155" Foreground="White" BorderThickness="0"/>
          <Button x:Name="RetryButton" Content="Try again" Padding="14,6" Cursor="Hand"
                  Background="#FFA855F7" Foreground="White" BorderThickness="0"/>
        </StackPanel>
      </StackPanel>
    </Grid>
  </Border>
</Window>
'@

$window = [Windows.Markup.XamlReader]::Load((New-Object System.Xml.XmlNodeReader $xaml))
$ui = @{}
foreach ($name in 'CloseButton', 'Logo', 'Progress', 'Detail', 'Actions', 'LogButton', 'RetryButton', 'Mark0', 'Mark1', 'Mark2', 'Mark3', 'Step0', 'Step1', 'Step2', 'Step3') {
  $ui[$name] = $window.FindName($name)
}
$ui.Logo.Source = New-Object System.Windows.Media.Imaging.BitmapImage (New-Object Uri (Join-Path $Root 'assets\puxcode.png'))
$window.Add_MouseLeftButtonDown({ $window.DragMove() })
$ui.CloseButton.Add_Click({ $window.Close() })
$ui.LogButton.Add_Click({ Start-Process notepad.exe $Log })

$brush = { param($hex) [System.Windows.Media.BrushConverter]::new().ConvertFromString($hex) }
function Set-Step([int]$Index, [string]$State) {
  $mark = $ui["Mark$Index"]
  switch ($State) {
    'running' { $mark.Text = '◐'; $mark.Foreground = & $brush '#FFA855F7' }
    'done' { $mark.Text = '✓'; $mark.Foreground = & $brush '#FF22C55E' }
    'failed' { $mark.Text = '✕'; $mark.Foreground = & $brush '#FFEF4444' }
  }
}

# ── Background run ───────────────────────────────────────────────────────────
$script:process = $null
$script:started = $null
function Start-Puxcode {
  Remove-Item $Log, $ErrLog -ErrorAction SilentlyContinue
  $script:started = Get-Date
  $script:process = Start-Process powershell -WindowStyle Hidden -PassThru `
    -RedirectStandardOutput $Log -RedirectStandardError $ErrLog `
    -ArgumentList @('-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', "`"$(Join-Path $Root 'puxcode.ps1')`"", '-Headless')
  0..3 | ForEach-Object { $ui["Mark$_"].Text = '○'; $ui["Mark$_"].Foreground = & $brush '#FF475569' }
  Set-Step 0 'running'
  $ui.Progress.IsIndeterminate = $true
  $ui.Progress.Foreground = & $brush '#FFA855F7'
  $ui.Actions.Visibility = 'Collapsed'
  $ui.Detail.Foreground = & $brush '#FF64748B'
}

function Show-Failure([string]$Message) {
  $timer.Stop()
  0..3 | Where-Object { $ui["Mark$_"].Text -eq '◐' } | ForEach-Object { Set-Step $_ 'failed' }
  $ui.Progress.IsIndeterminate = $false
  $ui.Progress.Value = 100
  $ui.Progress.Foreground = & $brush '#FFEF4444'
  $ui.Detail.Foreground = & $brush '#FFFCA5A5'
  $ui.Detail.Text = $Message
  $ui.Actions.Visibility = 'Visible'
}

$ui.RetryButton.Add_Click({ Start-Puxcode; $timer.Start() })

# Reads puxcode's log and the ports every half second, and moves the steps along.
$timer = New-Object System.Windows.Threading.DispatcherTimer
$timer.Interval = [TimeSpan]::FromMilliseconds(500)
$timer.Add_Tick({
  $text = if (Test-Path $Log) { Get-Content -Raw $Log -ErrorAction SilentlyContinue } else { '' }
  if (-not $text) { $text = '' }
  $lines = $text -split "`r?`n" | Where-Object { $_.Trim() }
  if ($lines) { $ui.Detail.Text = ($lines[-1].Trim() -replace '\x1b\[[0-9;]*m', '') }

  if ($text -match '==> Starting FreeLLMAPI') { Set-Step 0 'done'; Set-Step 1 'running' }
  if ((Test-Port 3001) -and (Test-Port 5173)) { Set-Step 0 'done'; Set-Step 1 'done'; Set-Step 2 'running' }
  if ($text -match 'models usable|OpenCode is connected') { Set-Step 2 'done'; Set-Step 3 'running' }

  if ((Test-Port 4096) -and (Test-Path $PasswordFile)) {
    0..3 | ForEach-Object { Set-Step $_ 'done' }
    $ui.Detail.Text = 'Ready'
    $timer.Stop()
    Open-OpenCode
    # Leave the finished screen up a moment so the last tick is visible.
    $close = New-Object System.Windows.Threading.DispatcherTimer
    $close.Interval = [TimeSpan]::FromMilliseconds(900)
    $close.Add_Tick({ $close.Stop(); $window.Close() })
    $close.Start()
    return
  }

  if ($script:process.HasExited) {
    $err = if (Test-Path $ErrLog) { (Get-Content $ErrLog -ErrorAction SilentlyContinue | Where-Object { $_.Trim() } | Select-Object -First 1) } else { $null }
    $failedLine = $lines | Where-Object { $_ -match 'failed|✗|missing|required' } | Select-Object -Last 1
    $reason = @($err, $failedLine, 'puxcode stopped before OpenCode started.') | Where-Object { $_ } | Select-Object -First 1
    Show-Failure ($reason.Trim() -replace '\x1b\[[0-9;]*m', '')
    return
  }

  if (((Get-Date) - $script:started).TotalMinutes -gt 15) { Show-Failure 'Still not ready after 15 minutes.' }
})

Start-Puxcode
$timer.Start()
[void]$window.ShowDialog()
