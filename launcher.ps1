# PuxCode launcher: the desktop shortcut runs this (through launcher.vbs, so no console flashes).
# First pulls new commits from GitHub (fast-forward only, never over local work). Then, when everything
# already runs and the app is built from this very code, it opens the app at once; otherwise it shows an
# animated loading screen while puxcode builds what changed, starts FreeLLMAPI and opens the app.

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

# Brings the clone up to date with GitHub before anything starts. The fetch is bounded, so being offline costs a few
# seconds at most. It only fast-forwards with nothing unpushed; Git preserves unrelated local work and refuses
# changes that would overwrite it. Returns how many commits it pulled (0 when there was nothing new or it skipped).
function Update-FromGitHub {
  $ErrorActionPreference = 'Continue'
  if (-not (Test-Path (Join-Path $Root '.git')) -or -not (Get-Command git -ErrorAction SilentlyContinue)) { return 0 }
  try {
    $env:GIT_TERMINAL_PROMPT = '0'
    $fetch = Start-Process git -WindowStyle Hidden -PassThru -ArgumentList @(
      '-C', "`"$Root`"", '-c', 'http.lowSpeedLimit=1000', '-c', 'http.lowSpeedTime=8', 'fetch', '--quiet', 'origin')
    if (-not $fetch.WaitForExit(15000)) { $fetch.Kill(); return 0 }
    if ($fetch.ExitCode -ne 0) { return 0 }
    $upstream = git -C $Root rev-parse --abbrev-ref '@{u}' 2>$null
    if ($LASTEXITCODE -ne 0 -or -not $upstream) { return 0 }
    $ahead = [int](git -C $Root rev-list --count '@{u}..HEAD' 2>$null)
    $behind = [int](git -C $Root rev-list --count 'HEAD..@{u}' 2>$null)
    if ($ahead -gt 0 -or $behind -eq 0) { return 0 }
    git -C $Root merge --ff-only --quiet '@{u}' 2>$null | Out-Null
    if ($LASTEXITCODE -ne 0) { return 0 }
    return $behind
  } catch {
    return 0
  }
}

# Whether the built app matches this clone: puxcode last installed this very commit (installed-commit), and the
# desktop app was packaged from the current patch. Otherwise the loading screen runs puxcode, which builds what changed.
function Test-InstallCurrent {
  $ErrorActionPreference = 'Continue'
  try {
    $installed = Join-Path $Deps 'installed-commit'
    $marker = Join-Path $Deps 'opencode\.puxcode-desktop'
    $patch = Get-ChildItem (Join-Path $Root 'patches') -Filter 'opencode-*.patch' -ErrorAction SilentlyContinue | Select-Object -First 1
    if (-not (Test-Path $installed) -or -not (Test-Path $marker) -or -not $patch) { return $false }
    $head = git -C $Root rev-parse HEAD 2>$null
    if ((Get-Content -Raw $installed).Trim() -ne "$head".Trim()) { return $false }
    return (Get-Content -Raw $marker).Trim() -eq (Get-FileHash $patch.FullName -Algorithm SHA256).Hash
  } catch {
    return $false
  }
}

$pulled = Update-FromGitHub

# Everything already runs and the app is built from this very code: open (or bring forward) the app without the
# loading screen. After an update, the loading screen runs puxcode instead, which rebuilds and reopens the app.
if ((Test-Port 3001) -and (Test-Port 5173) -and (Test-Path $AppExe) -and (Test-InstallCurrent)) {
  Start-Process -FilePath $AppExe -WorkingDirectory $AppDir
  exit 0
}

# ── Loading screen ───────────────────────────────────────────────────────────
# The app's pixel look: a square card with a hard 3px border and a stepped shadow, Pixelify Sans everywhere,
# the partner hopping frame by frame like above the new-session wordmark, and a block loader that steps
# along its track. Colors are the PuxCode theme's, light or dark as Windows is set.
$dark = $false
try { $dark = (Get-ItemPropertyValue 'HKCU:\Software\Microsoft\Windows\CurrentVersion\Themes\Personalize' AppsUseLightTheme) -eq 0 } catch {}
$P = if ($dark) {
  @{ Bg = '#FF1D1F24'; Ink = '#FFF2F2F2'; Weak = '#FF9A9DA5'; Primary = '#FFFF4B2B'; OnPrimary = '#FF1D1F24'
     Track = '#FF2A2D33'; Step = '#38F2F2F2'; Button = '#FF26292F'; Error = '#FFFF5C74' }
} else {
  @{ Bg = '#FFF6F4F0'; Ink = '#FF1C1B1F'; Weak = '#FF7D7A75'; Primary = '#FFE3350D'; OnPrimary = '#FFFFFFFF'
     Track = '#FFE6E1D9'; Step = '#381C1B1F'; Button = '#FFFFFFFF'; Error = '#FFD1203A' }
}

$xamlText = @'
<Window xmlns="http://schemas.microsoft.com/winfx/2006/xaml/presentation"
        xmlns:x="http://schemas.microsoft.com/winfx/2006/xaml"
        Title="PuxCode" Width="760" Height="500" WindowStyle="None" AllowsTransparency="True"
        Background="Transparent" WindowStartupLocation="CenterScreen" ResizeMode="NoResize" Topmost="True"
        Opacity="0" FontFamily="Consolas" UseLayoutRounding="True" SnapsToDevicePixels="True"
        Typography.StandardLigatures="False" Typography.ContextualLigatures="False">
  <Grid x:Name="Card" Margin="20" RenderTransformOrigin="0.5,0.5">
    <Grid.RenderTransform><ScaleTransform x:Name="CardScale" ScaleX="0.96" ScaleY="0.96"/></Grid.RenderTransform>
    <!-- The stepped shadow: the same box, 6px down and right. -->
    <Border Background="{Step}" Margin="6,6,0,0"/>
    <Border Background="{Bg}" BorderBrush="{Ink}" BorderThickness="3" Margin="0,0,6,6">
      <Grid>
        <!-- Minimize keeps the build going in the taskbar; close stops waiting for it. -->
        <StackPanel Orientation="Horizontal" HorizontalAlignment="Right" VerticalAlignment="Top" Margin="0,12,14,0">
          <Button x:Name="MinimizeButton" Width="30" Height="30" Background="Transparent" BorderThickness="0"
                  Cursor="Hand" ToolTip="Minimize">
            <TextBlock Text="_" FontSize="16" Foreground="{Weak}"/>
          </Button>
          <Button x:Name="CloseButton" Width="30" Height="30" Background="Transparent" BorderThickness="0"
                  Cursor="Hand" ToolTip="Close">
            <TextBlock Text="X" FontSize="16" Foreground="{Weak}"/>
          </Button>
        </StackPanel>

        <StackPanel VerticalAlignment="Center" HorizontalAlignment="Center" Margin="0,0,0,8">
          <Grid Width="140" Height="140" HorizontalAlignment="Center">
            <!-- A flat pixel shadow under the partner, narrower while it is in the air. -->
            <Rectangle x:Name="Shadow" Width="60" Height="6" VerticalAlignment="Bottom" Margin="0,0,0,2"
                       Fill="{Step}" RenderTransformOrigin="0.5,0.5">
              <Rectangle.RenderTransform><ScaleTransform x:Name="ShadowScale" ScaleX="1"/></Rectangle.RenderTransform>
            </Rectangle>
            <Image x:Name="Logo" Width="112" Height="112" RenderOptions.BitmapScalingMode="NearestNeighbor">
              <Image.RenderTransform><TranslateTransform x:Name="LogoY" Y="0"/></Image.RenderTransform>
            </Image>
          </Grid>

          <TextBlock x:Name="Wordmark" Text="PuxCode" Margin="0,8,0,0" HorizontalAlignment="Center" FontSize="44"
                     FontWeight="Bold" Foreground="{Ink}"/>
          <TextBlock x:Name="Tagline" Text="A wild coding agent appeared!" Margin="0,4,0,0" HorizontalAlignment="Center"
                     FontSize="15" Foreground="{Weak}"/>

          <!-- The block loader: a bordered track and a block that steps 24px at a time. -->
          <Border Width="300" Height="20" Margin="0,34,0,0" HorizontalAlignment="Center" BorderBrush="{Ink}"
                  BorderThickness="3" Background="{Track}">
            <Grid ClipToBounds="True" Margin="2">
              <Border x:Name="Sweep" Width="72" HorizontalAlignment="Left" Background="{Primary}">
                <Border.RenderTransform><TranslateTransform x:Name="SweepX" X="-72"/></Border.RenderTransform>
              </Border>
            </Grid>
          </Border>

          <TextBlock x:Name="Status" Margin="0,18,0,0" HorizontalAlignment="Center" FontSize="16"
                     Foreground="{Ink}" Text="Getting things ready"/>
          <TextBlock x:Name="Detail" Margin="0,6,0,0" HorizontalAlignment="Center" MaxWidth="560" FontSize="12"
                     Foreground="{Weak}" TextTrimming="CharacterEllipsis" Text="Step 1 of 4"/>

          <StackPanel x:Name="Actions" Orientation="Horizontal" HorizontalAlignment="Center" Margin="0,22,0,0"
                      Visibility="Collapsed">
            <Button x:Name="LogButton" Cursor="Hand" Margin="0,0,14,0" BorderThickness="0" Background="Transparent">
              <Grid>
                <Border Background="{Step}" Margin="4,4,0,0"/>
                <Border BorderBrush="{Ink}" BorderThickness="3" Padding="16,6" Background="{Button}" Margin="0,0,4,4">
                  <TextBlock Text="View log" FontSize="14" Foreground="{Ink}"/>
                </Border>
              </Grid>
            </Button>
            <Button x:Name="RetryButton" Cursor="Hand" BorderThickness="0" Background="Transparent">
              <Grid>
                <Border Background="{Step}" Margin="4,4,0,0"/>
                <Border BorderBrush="{Ink}" BorderThickness="3" Padding="16,6" Background="{Primary}" Margin="0,0,4,4">
                  <TextBlock Text="Try again" FontSize="14" Foreground="{OnPrimary}"/>
                </Border>
              </Grid>
            </Button>
          </StackPanel>
        </StackPanel>
      </Grid>
    </Border>
  </Grid>
</Window>
'@
foreach ($key in $P.Keys) { $xamlText = $xamlText.Replace("{$key}", $P[$key]) }
[xml]$xaml = $xamlText

$window = [Windows.Markup.XamlReader]::Load((New-Object System.Xml.XmlNodeReader $xaml))
$ui = @{}
foreach ($name in 'Wordmark', 'Tagline', 'Card', 'CardScale', 'MinimizeButton', 'CloseButton', 'Shadow', 'ShadowScale', 'Logo', 'LogoY', 'Sweep', 'SweepX', 'Status', 'Detail', 'Actions', 'LogButton', 'RetryButton') {
  $ui[$name] = $window.FindName($name)
}
# A random partner from the bundled pokimg sprites; falls back to the Poke Ball icon.
$sprites = @(Get-ChildItem (Join-Path $Root 'assets\pokimg\images') -Filter *.png -ErrorAction SilentlyContinue)
$spritePath = if ($sprites) { ($sprites | Get-Random).FullName } else { Join-Path $Root 'assets\puxcode-512.png' }
$ui.Logo.Source = New-Object System.Windows.Media.Imaging.BitmapImage (New-Object Uri $spritePath)
# Pixel type for every line, as in the app, loaded straight from the bundled font file (Consolas until then).
$fontDir = Join-Path $Root 'assets\fonts'
if (Test-Path (Join-Path $fontDir 'PixelifySans.ttf')) {
  $window.FontFamily = New-Object System.Windows.Media.FontFamily ((New-Object Uri ($fontDir + '\')).AbsoluteUri + '#Pixelify Sans')
}
$window.Add_MouseLeftButtonDown({ $window.DragMove() })
$ui.MinimizeButton.Add_Click({ $window.WindowState = 'Minimized' })
$ui.CloseButton.Add_Click({ $window.Close() })
$ui.LogButton.Add_Click({ Start-Process notepad.exe $Log })

$brush = { param($hex) [System.Windows.Media.BrushConverter]::new().ConvertFromString($hex) }
# A looping frame-by-frame animation: each value holds until the next, like a sprite sheet (CSS steps()).
function Start-Frames($target, $property, [double]$seconds, [object[]]$frames) {
  $a = New-Object System.Windows.Media.Animation.DoubleAnimationUsingKeyFrames
  $a.Duration = [System.Windows.Duration]::new([TimeSpan]::FromSeconds($seconds))
  $a.RepeatBehavior = [System.Windows.Media.Animation.RepeatBehavior]::Forever
  foreach ($f in $frames) {
    $time = [System.Windows.Media.Animation.KeyTime]::FromTimeSpan([TimeSpan]::FromSeconds([double]$f[0]))
    [void]$a.KeyFrames.Add((New-Object System.Windows.Media.Animation.DiscreteDoubleKeyFrame ([double]$f[1]), $time))
  }
  $target.BeginAnimation($property, $a)
}

function Start-Ambient {
  # The partner hops (a big jump, a small one, a rest), and its shadow narrows while it is in the air.
  Start-Frames $ui.LogoY ([System.Windows.Media.TranslateTransform]::YProperty) 1.6 @(
    @(0, 0), @(0.96, -14), @(1.12, 0), @(1.28, -6), @(1.40, 0))
  Start-Frames $ui.ShadowScale ([System.Windows.Media.ScaleTransform]::ScaleXProperty) 1.6 @(
    @(0, 1), @(0.96, 0.6), @(1.12, 1), @(1.28, 0.8), @(1.40, 1))
  # The loader block steps 24px at a time across its track, then starts over.
  $ui.Sweep.Background = & $brush $P.Primary
  $frames = for ($i = 0; $i -le 16; $i++) { , @(($i * 0.1), (-72 + $i * 24)) }
  Start-Frames $ui.SweepX ([System.Windows.Media.TranslateTransform]::XProperty) 1.7 $frames
}

function Stop-Ambient {
  $ui.LogoY.BeginAnimation([System.Windows.Media.TranslateTransform]::YProperty, $null)
  $ui.ShadowScale.BeginAnimation([System.Windows.Media.ScaleTransform]::ScaleXProperty, $null)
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
# Pulled from GitHub just now: say so while puxcode builds the update.
if ($pulled -gt 0) { $Steps[0] = "Installing the update ($pulled new commit$(if ($pulled -ne 1) { 's' }))" }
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
  # With its output redirected, Windows PowerShell's process object reports no ExitCode (null, which is not 0) unless
  # its handle was taken while the process ran; every successful run then read as a failure.
  $null = $script:process.Handle
  $ui.Actions.Visibility = 'Collapsed'
  $ui.Status.Foreground = & $brush $P.Ink
  Start-Ambient
  Set-Status $Steps[0] 'Step 1 of 4'
}

function Show-Failure([string]$Message) {
  $timer.Stop()
  # The next start deletes puxcode.log, so a failed run's log is kept for View log and for a bug report.
  $failedLog = Join-Path $Deps 'puxcode.failed.log'
  Copy-Item $Log $failedLog -Force -ErrorAction SilentlyContinue
  if (Test-Path $ErrLog) { Get-Content $ErrLog -ErrorAction SilentlyContinue | Add-Content $failedLog -ErrorAction SilentlyContinue }
  # Back from the taskbar, so a failure is not missed.
  $window.WindowState = 'Normal'
  [void]$window.Activate()
  Stop-Ambient
  $ui.SweepX.X = 0
  $ui.Sweep.Width = 300
  $ui.Sweep.Background = & $brush $P.Error
  $ui.Status.Foreground = & $brush $P.Error
  Set-Status "Couldn't finish: $($Steps[$script:step].ToLower())" $Message
  $ui.Actions.Visibility = 'Visible'
}

$ui.RetryButton.Add_Click({
  $ui.Sweep.Width = 72
  Start-Puxcode
  $timer.Start()
})

# Reads puxcode's log and the ports every half second, and moves the steps along.
$timer = New-Object System.Windows.Threading.DispatcherTimer
$timer.Interval = [TimeSpan]::FromMilliseconds(500)
$timer.Add_Tick({
  $text = if (Test-Path $Log) { Get-Content -Raw -Encoding UTF8 $Log -ErrorAction SilentlyContinue } else { '' }
  if (-not $text) { $text = '' }
  # electron-builder's notes (lines starting with a bullet) are not progress, and its "missing optional dependencies"
  # (other platforms' packages) reads like an error, so they are left out of the progress line and a failure's reason.
  $lines = $text -split "`r?`n" | Where-Object { $_.Trim() -and $_ -notmatch '^\s*• |missing optional dependencies' }
  $last = if ($lines) { ($lines[-1].Trim() -replace '\x1b\[[0-9;]*m', '') } else { '' }

  if ($text -match '==> Starting FreeLLMAPI') { $script:step = [Math]::Max($script:step, 1) }
  if ((Test-Port 3001) -and (Test-Port 5173)) { $script:step = [Math]::Max($script:step, 2) }
  if ($text -match 'models usable|OpenCode is connected') { $script:step = [Math]::Max($script:step, 3) }

  # The long first-run build gets its own line, so a few quiet minutes do not look stuck.
  $label = if ($script:step -eq 0 -and $text -match 'Building the PuxCode desktop app') { 'Building PuxCode (first run takes a few minutes)' } else { $Steps[$script:step] }
  Set-Status $label "Step $($script:step + 1) of 4$(if ($last -and $last -notmatch '^==>') { "  ·  $last" })"

  if ($script:process.HasExited -and $script:process.ExitCode -eq 0 -and (Test-AppWindow)) {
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

  # puxcode ends on its own once it has started the app, so a clean exit is success: the window may still be
  # starting (first launch after an update takes longer). Only a failed run, or an app that never appears, is an error.
  if ($script:process.HasExited) {
    if (-not $script:exitedAt) { $script:exitedAt = Get-Date }
    $waited = ((Get-Date) - $script:exitedAt).TotalSeconds
    $appRunning = [bool](Get-Process PuxCode -ErrorAction SilentlyContinue)
    $failed = $script:process.ExitCode -ne 0
    if ($failed -or ($waited -gt 90 -and -not $appRunning) -or $waited -gt 300) {
      $err = if (Test-Path $ErrLog) { (Get-Content -Encoding UTF8 $ErrLog -ErrorAction SilentlyContinue | Where-Object { $_.Trim() } | Select-Object -First 1) } else { $null }
      # Whole messages, not bare words: "error" alone matched the skill error-handling-patterns in the skills list.
      $failedLine = $lines | Where-Object { $_ -match '\bfailed\b|✗|\berror:|^\s*error\b|\bis missing\b|\bis required\b' } | Select-Object -Last 1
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
