# PuxCode launcher: the desktop shortcut runs this (through launcher.vbs, so no console flashes).
# Shows an animated loading screen while puxcode updates, starts FreeLLMAPI in the background and
# opens the PuxCode desktop app. When FreeLLMAPI already runs, it opens the app at once.

$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName PresentationFramework, PresentationCore, WindowsBase
# Set inside VS Code and other Electron hosts; it would make PuxCode.exe run as plain Node and exit.
Remove-Item Env:ELECTRON_RUN_AS_NODE -ErrorAction SilentlyContinue

$Root = Split-Path -Parent $MyInvocation.MyCommand.Path
$Deps = Join-Path $Root '.deps'
$Log = Join-Path $Deps 'puxcode.log'
$ErrLog = Join-Path $Deps 'puxcode.err.log'
$AppDir = Join-Path $Deps 'opencode\dist\desktop\app'
$AppExe = Join-Path $AppDir 'PuxCode.exe'
New-Item -ItemType Directory -Force $Deps | Out-Null

function Test-Port([int]$Port) {
  return [bool](Get-NetTCPConnection -LocalPort $Port -State Listen -ErrorAction SilentlyContinue)
}

# The PuxCode app has a window on screen.
function Test-AppWindow {
  return [bool](Get-Process PuxCode -ErrorAction SilentlyContinue | Where-Object { $_.MainWindowHandle -ne 0 })
}

# Everything already runs: open (or bring forward) the app without the loading screen.
if ((Test-Port 3001) -and (Test-Port 5173) -and (Test-Path $AppExe)) {
  Start-Process -FilePath $AppExe -WorkingDirectory $AppDir
  exit 0
}

# ── Loading screen ───────────────────────────────────────────────────────────
# Warm paper, a breathing mark with a soft glow, a serif wordmark, one status line that cross-fades
# between steps, and a thin sweeping progress bar.
[xml]$xaml = @'
<Window xmlns="http://schemas.microsoft.com/winfx/2006/xaml/presentation"
        xmlns:x="http://schemas.microsoft.com/winfx/2006/xaml"
        Title="PuxCode" Width="760" Height="500" WindowStyle="None" AllowsTransparency="True"
        Background="Transparent" WindowStartupLocation="CenterScreen" ResizeMode="NoResize" Topmost="True"
        Opacity="0">
  <Grid Margin="20">
    <Border x:Name="Card" CornerRadius="22" BorderBrush="#FFE8E1D6" BorderThickness="1" RenderTransformOrigin="0.5,0.5">
      <Border.RenderTransform><ScaleTransform x:Name="CardScale" ScaleX="0.96" ScaleY="0.96"/></Border.RenderTransform>
      <Border.Background>
        <LinearGradientBrush StartPoint="0,0" EndPoint="0,1">
          <GradientStop Color="#FFFBF9F5" Offset="0"/>
          <GradientStop Color="#FFF4F0E8" Offset="1"/>
        </LinearGradientBrush>
      </Border.Background>
      <Border.Effect>
        <DropShadowEffect BlurRadius="34" ShadowDepth="6" Direction="270" Opacity="0.18" Color="#FF5A4632"/>
      </Border.Effect>
      <Grid>
        <Button x:Name="CloseButton" Content="✕" HorizontalAlignment="Right" VerticalAlignment="Top" Margin="0,14,16,0"
                Width="30" Height="30" Background="Transparent" BorderThickness="0" Foreground="#FFADA69B"
                FontSize="13" Cursor="Hand" ToolTip="Close"/>

        <StackPanel VerticalAlignment="Center" HorizontalAlignment="Center" Margin="0,0,0,8">
          <Grid Width="140" Height="140" HorizontalAlignment="Center">
            <Ellipse x:Name="Glow" Width="96" Height="96" RenderTransformOrigin="0.5,0.5" Opacity="0.35">
              <Ellipse.Fill>
                <RadialGradientBrush>
                  <GradientStop Color="#FFFF8A6E" Offset="0"/>
                  <GradientStop Color="#00FF8A6E" Offset="1"/>
                </RadialGradientBrush>
              </Ellipse.Fill>
              <Ellipse.RenderTransform><ScaleTransform x:Name="GlowScale" ScaleX="1" ScaleY="1"/></Ellipse.RenderTransform>
            </Ellipse>
            <Image x:Name="Logo" Width="104" Height="104" RenderTransformOrigin="0.5,0.5"
                   RenderOptions.BitmapScalingMode="NearestNeighbor">
              <Image.RenderTransform><ScaleTransform x:Name="LogoScale" ScaleX="1" ScaleY="1"/></Image.RenderTransform>
            </Image>
          </Grid>

          <TextBlock x:Name="Wordmark" Text="PuxCode" Margin="0,10,0,0" HorizontalAlignment="Center" FontSize="40"
                     FontFamily="Georgia" Foreground="#FF1F1D1A"/>
          <TextBlock x:Name="Tagline" Text="A wild coding agent appeared!" Margin="0,6,0,0" HorizontalAlignment="Center"
                     FontSize="15" FontFamily="Segoe UI" Foreground="#FF8A847B"/>

          <Grid x:Name="Track" Width="300" Height="4" Margin="0,40,0,0" HorizontalAlignment="Center" ClipToBounds="True">
            <Border CornerRadius="2" Background="#FFEAE3D8"/>
            <Border x:Name="Sweep" CornerRadius="2" Width="96" HorizontalAlignment="Left" Background="#FFE3350D">
              <Border.RenderTransform><TranslateTransform x:Name="SweepX" X="-96"/></Border.RenderTransform>
            </Border>
          </Grid>

          <TextBlock x:Name="Status" Margin="0,18,0,0" HorizontalAlignment="Center" FontSize="15"
                     FontFamily="Segoe UI" Foreground="#FF3D3934" Text="Getting things ready"/>
          <TextBlock x:Name="Detail" Margin="0,6,0,0" HorizontalAlignment="Center" MaxWidth="560" FontSize="12"
                     FontFamily="Segoe UI" Foreground="#FFADA69B" TextTrimming="CharacterEllipsis" Text="Step 1 of 4"/>

          <StackPanel x:Name="Actions" Orientation="Horizontal" HorizontalAlignment="Center" Margin="0,22,0,0"
                      Visibility="Collapsed">
            <Button x:Name="LogButton" Cursor="Hand" Margin="0,0,10,0" BorderThickness="0" Background="Transparent">
              <Border CornerRadius="18" BorderBrush="#FFD8D0C3" BorderThickness="1" Padding="18,8" Background="#FFFFFFFF">
                <TextBlock Text="View log" FontSize="13" FontFamily="Segoe UI" Foreground="#FF3D3934"/>
              </Border>
            </Button>
            <Button x:Name="RetryButton" Cursor="Hand" BorderThickness="0" Background="Transparent">
              <Border CornerRadius="18" Padding="18,8" Background="#FFE3350D">
                <TextBlock Text="Try again" FontSize="13" FontFamily="Segoe UI" Foreground="#FFFFFFFF"/>
              </Border>
            </Button>
          </StackPanel>
        </StackPanel>
      </Grid>
    </Border>
  </Grid>
</Window>
'@

$window = [Windows.Markup.XamlReader]::Load((New-Object System.Xml.XmlNodeReader $xaml))
$ui = @{}
foreach ($name in 'Wordmark', 'Tagline', 'Card', 'CardScale', 'CloseButton', 'Glow', 'GlowScale', 'Logo', 'LogoScale', 'Sweep', 'SweepX', 'Status', 'Detail', 'Actions', 'LogButton', 'RetryButton') {
  $ui[$name] = $window.FindName($name)
}
# A random partner from the pokimg sprites puxcode fetched; the Poke Ball icon before the first install.
$sprites = @(Get-ChildItem (Join-Path $Deps 'pokimg\images') -Filter *.png -ErrorAction SilentlyContinue)
$spritePath = if ($sprites) { ($sprites | Get-Random).FullName } else { Join-Path $Root 'assets\puxcode-512.png' }
$ui.Logo.Source = New-Object System.Windows.Media.Imaging.BitmapImage (New-Object Uri $spritePath)
# Pixel type for the wordmark and tagline, loaded straight from the bundled font file.
$fontDir = Join-Path $Root 'assets\fonts'
if (Test-Path (Join-Path $fontDir 'PixelifySans.ttf')) {
  $pixel = New-Object System.Windows.Media.FontFamily ((New-Object Uri ($fontDir + '\')).AbsoluteUri + '#Pixelify Sans')
  $ui.Wordmark.FontFamily = $pixel
  $ui.Tagline.FontFamily = $pixel
}
$window.Add_MouseLeftButtonDown({ $window.DragMove() })
$ui.CloseButton.Add_Click({ $window.Close() })
$ui.LogButton.Add_Click({ Start-Process notepad.exe $Log })

$brush = { param($hex) [System.Windows.Media.BrushConverter]::new().ConvertFromString($hex) }
$ease = New-Object System.Windows.Media.Animation.SineEase
$ease.EasingMode = 'EaseInOut'

# A looping animation of one property, back and forth.
function Start-Loop($target, $property, [double]$from, [double]$to, [double]$seconds) {
  $a = New-Object System.Windows.Media.Animation.DoubleAnimation $from, $to, ([System.Windows.Duration]::new([TimeSpan]::FromSeconds($seconds)))
  $a.AutoReverse = $true
  $a.RepeatBehavior = [System.Windows.Media.Animation.RepeatBehavior]::Forever
  $a.EasingFunction = $ease
  $target.BeginAnimation($property, $a)
}

function Start-Ambient {
  # The mark breathes; its glow swells a little more, a beat behind.
  Start-Loop $ui.LogoScale ([System.Windows.Media.ScaleTransform]::ScaleXProperty) 1.0 1.05 1.4
  Start-Loop $ui.LogoScale ([System.Windows.Media.ScaleTransform]::ScaleYProperty) 1.0 1.05 1.4
  Start-Loop $ui.GlowScale ([System.Windows.Media.ScaleTransform]::ScaleXProperty) 1.0 1.45 1.4
  Start-Loop $ui.GlowScale ([System.Windows.Media.ScaleTransform]::ScaleYProperty) 1.0 1.45 1.4
  Start-Loop $ui.Glow ([System.Windows.UIElement]::OpacityProperty) 0.25 0.55 1.4
  # The progress bar sweeps across its track and back.
  $ui.Sweep.Background = & $brush '#FFE3350D'
  $sweep = New-Object System.Windows.Media.Animation.DoubleAnimation -96, 300, ([System.Windows.Duration]::new([TimeSpan]::FromSeconds(1.6)))
  $sweep.RepeatBehavior = [System.Windows.Media.Animation.RepeatBehavior]::Forever
  $sweep.EasingFunction = $ease
  $ui.SweepX.BeginAnimation([System.Windows.Media.TranslateTransform]::XProperty, $sweep)
}

function Stop-Ambient {
  foreach ($p in [System.Windows.Media.ScaleTransform]::ScaleXProperty, [System.Windows.Media.ScaleTransform]::ScaleYProperty) {
    $ui.LogoScale.BeginAnimation($p, $null); $ui.GlowScale.BeginAnimation($p, $null)
  }
  $ui.Glow.BeginAnimation([System.Windows.UIElement]::OpacityProperty, $null)
  $ui.SweepX.BeginAnimation([System.Windows.Media.TranslateTransform]::XProperty, $null)
}

# Cross-fades the status line to new text.
$script:shown = ''
function Set-Status([string]$Text, [string]$Detail) {
  $ui.Detail.Text = $Detail
  if ($Text -eq $script:shown) { return }
  $script:shown = $Text
  $out = New-Object System.Windows.Media.Animation.DoubleAnimation 1, 0, ([System.Windows.Duration]::new([TimeSpan]::FromMilliseconds(160)))
  $out.Add_Completed({
    $ui.Status.Text = $script:shown
    $in = New-Object System.Windows.Media.Animation.DoubleAnimation 0, 1, ([System.Windows.Duration]::new([TimeSpan]::FromMilliseconds(260)))
    $ui.Status.BeginAnimation([System.Windows.UIElement]::OpacityProperty, $in)
  })
  $ui.Status.BeginAnimation([System.Windows.UIElement]::OpacityProperty, $out)
}

# Opening: fade in and settle from 96% to full size.
$window.Add_Loaded({
  $d = [System.Windows.Duration]::new([TimeSpan]::FromMilliseconds(420))
  $fade = New-Object System.Windows.Media.Animation.DoubleAnimation 0, 1, $d
  $window.BeginAnimation([System.Windows.Window]::OpacityProperty, $fade)
  $settle = New-Object System.Windows.Media.Animation.DoubleAnimation 0.96, 1, $d
  $settle.EasingFunction = New-Object System.Windows.Media.Animation.CubicEase
  $ui.CardScale.BeginAnimation([System.Windows.Media.ScaleTransform]::ScaleXProperty, $settle)
  $ui.CardScale.BeginAnimation([System.Windows.Media.ScaleTransform]::ScaleYProperty, $settle)
})

# Closing: fade out, then close.
function Close-Animated {
  $out = New-Object System.Windows.Media.Animation.DoubleAnimation 1, 0, ([System.Windows.Duration]::new([TimeSpan]::FromMilliseconds(380)))
  $out.Add_Completed({ $window.Close() })
  $window.BeginAnimation([System.Windows.Window]::OpacityProperty, $out)
}

# ── Background run ───────────────────────────────────────────────────────────
$Steps = @('Checking for updates', 'Starting FreeLLMAPI', 'Loading free models', 'Opening PuxCode')
$script:process = $null
$script:started = $null
$script:step = 0

function Start-Puxcode {
  Remove-Item $Log, $ErrLog -ErrorAction SilentlyContinue
  $script:started = Get-Date
  $script:exitedAt = $null
  $script:step = 0
  $script:process = Start-Process powershell -WindowStyle Hidden -PassThru `
    -RedirectStandardOutput $Log -RedirectStandardError $ErrLog `
    -ArgumentList @('-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', "`"$(Join-Path $Root 'puxcode.ps1')`"", '-Headless')
  $ui.Actions.Visibility = 'Collapsed'
  $ui.Status.Foreground = & $brush '#FF3D3934'
  Start-Ambient
  Set-Status $Steps[0] 'Step 1 of 4'
}

function Show-Failure([string]$Message) {
  $timer.Stop()
  Stop-Ambient
  $ui.SweepX.X = 0
  $ui.Sweep.Width = 300
  $ui.Sweep.Background = & $brush '#FFC2413A'
  $ui.Status.Foreground = & $brush '#FFC2413A'
  Set-Status "Couldn't finish: $($Steps[$script:step].ToLower())" $Message
  $ui.Actions.Visibility = 'Visible'
}

$ui.RetryButton.Add_Click({
  $ui.Sweep.Width = 96
  Start-Puxcode
  $timer.Start()
})

# Reads puxcode's log and the ports every half second, and moves the steps along.
$timer = New-Object System.Windows.Threading.DispatcherTimer
$timer.Interval = [TimeSpan]::FromMilliseconds(500)
$timer.Add_Tick({
  $text = if (Test-Path $Log) { Get-Content -Raw -Encoding UTF8 $Log -ErrorAction SilentlyContinue } else { '' }
  if (-not $text) { $text = '' }
  $lines = $text -split "`r?`n" | Where-Object { $_.Trim() }
  $last = if ($lines) { ($lines[-1].Trim() -replace '\x1b\[[0-9;]*m', '') } else { '' }

  if ($text -match '==> Starting FreeLLMAPI') { $script:step = [Math]::Max($script:step, 1) }
  if ((Test-Port 3001) -and (Test-Port 5173)) { $script:step = [Math]::Max($script:step, 2) }
  if ($text -match 'models usable|OpenCode is connected') { $script:step = [Math]::Max($script:step, 3) }

  # The long first-run build gets its own line, so a few quiet minutes do not look stuck.
  $label = if ($script:step -eq 0 -and $text -match 'Building the PuxCode desktop app') { 'Building PuxCode (first run takes a few minutes)' } else { $Steps[$script:step] }
  Set-Status $label "Step $($script:step + 1) of 4$(if ($last -and $last -notmatch '^==>') { "  ·  $last" })"

  if (Test-AppWindow) {
    $timer.Stop()
    Stop-Ambient
    $ui.SweepX.X = 0
    $ui.Sweep.Width = 300
    Set-Status 'Ready' 'Opening your workspace'
    $close = New-Object System.Windows.Threading.DispatcherTimer
    $close.Interval = [TimeSpan]::FromMilliseconds(700)
    $close.Add_Tick({ $close.Stop(); Close-Animated })
    $close.Start()
    return
  }

  # puxcode ends on its own once it has started the app; only a failed run, or an app that never shows, is an error.
  if ($script:process.HasExited) {
    if (-not $script:exitedAt) { $script:exitedAt = Get-Date }
    $failed = $script:process.ExitCode -ne 0
    if ($failed -or ((Get-Date) - $script:exitedAt).TotalSeconds -gt 90) {
      $err = if (Test-Path $ErrLog) { (Get-Content -Encoding UTF8 $ErrLog -ErrorAction SilentlyContinue | Where-Object { $_.Trim() } | Select-Object -First 1) } else { $null }
      $failedLine = $lines | Where-Object { $_ -match 'failed|✗|missing|required|error' } | Select-Object -Last 1
      $fallback = if ($failed) { 'puxcode stopped before PuxCode opened.' } else { 'PuxCode did not open.' }
      $reason = @($err, $failedLine, $fallback) | Where-Object { $_ } | Select-Object -First 1
      Show-Failure ($reason.Trim() -replace '\x1b\[[0-9;]*m', '')
    }
    return
  }

  if (((Get-Date) - $script:started).TotalMinutes -gt 25) { Show-Failure 'Still not ready after 25 minutes.' }
})

Start-Puxcode
$timer.Start()
[void]$window.ShowDialog()
