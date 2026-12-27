$ErrorActionPreference = 'Stop'
$ProgressPreference = 'SilentlyContinue'
[Console]::OutputEncoding = [System.Text.UTF8Encoding]::new($false)
[Console]::InputEncoding = [System.Text.UTF8Encoding]::new($false)

Add-Type -AssemblyName System.Drawing
Add-Type -AssemblyName System.Windows.Forms
Add-Type -AssemblyName System.Runtime.WindowsRuntime

Add-Type -ReferencedAssemblies 'System.Drawing','System.Windows.Forms' -TypeDefinition @'
using System;
using System.Collections.Concurrent;
using System.Diagnostics;
using System.Drawing;
using System.Drawing.Imaging;
using System.IO;
using System.Runtime.InteropServices;
using System.Text;
using System.Threading;

public static class ActivityNative {
    public static readonly ConcurrentQueue<string> StdinQueue = new ConcurrentQueue<string>();
    public static volatile bool StdinClosed = false;
    private static int _stdinStarted = 0;

    public static void StartStdinReader() {
        if (Interlocked.Exchange(ref _stdinStarted, 1) != 0) return;
        var t = new Thread(() => {
            try {
                while (true) {
                    string line = Console.In.ReadLine();
                    if (line == null) { StdinClosed = true; break; }
                    StdinQueue.Enqueue(line);
                }
            } catch {
                StdinClosed = true;
            }
        });
        t.IsBackground = true;
        t.Start();
    }
    [StructLayout(LayoutKind.Sequential)]
    public struct RECT { public int Left, Top, Right, Bottom; }

    [StructLayout(LayoutKind.Sequential)]
    public struct LASTINPUTINFO { public uint cbSize; public uint dwTime; }

    [StructLayout(LayoutKind.Sequential)]
    public struct MONITORINFO {
        public uint cbSize;
        public RECT rcMonitor;
        public RECT rcWork;
        public uint dwFlags;
    }

    [DllImport("user32.dll")] public static extern IntPtr GetForegroundWindow();
    [DllImport("user32.dll")] public static extern uint GetWindowThreadProcessId(IntPtr hwnd, out uint pid);
    [DllImport("user32.dll", CharSet = CharSet.Unicode)] public static extern int GetWindowText(IntPtr hwnd, StringBuilder text, int max);
    [DllImport("user32.dll")] public static extern bool GetWindowRect(IntPtr hwnd, out RECT rect);
    [DllImport("user32.dll")] public static extern bool GetLastInputInfo(ref LASTINPUTINFO info);
    [DllImport("user32.dll")] public static extern IntPtr OpenInputDesktop(uint flags, bool inherit, uint access);
    [DllImport("user32.dll")] public static extern bool CloseDesktop(IntPtr desktop);
    [DllImport("user32.dll")] public static extern bool PrintWindow(IntPtr hwnd, IntPtr hdc, uint flags);
    [DllImport("user32.dll")] public static extern IntPtr MonitorFromWindow(IntPtr hwnd, uint flags);
    [DllImport("user32.dll")] public static extern bool GetMonitorInfo(IntPtr monitor, ref MONITORINFO info);
    [DllImport("user32.dll")] public static extern bool IsIconic(IntPtr hwnd);
    [DllImport("user32.dll")] public static extern bool IsWindow(IntPtr hwnd);
    [DllImport("kernel32.dll")] public static extern uint GetTickCount();

    public static string ProcessName(IntPtr hwnd) {
        if (hwnd == IntPtr.Zero) return "";
        uint pid;
        GetWindowThreadProcessId(hwnd, out pid);
        if (pid == 0) return "";
        try {
            using (var process = Process.GetProcessById((int)pid)) return process.ProcessName ?? "";
        } catch { return ""; }
    }

    public static string WindowTitle(IntPtr hwnd) {
        if (hwnd == IntPtr.Zero) return "";
        var sb = new StringBuilder(512);
        GetWindowText(hwnd, sb, sb.Capacity);
        return sb.ToString();
    }

    public static long IdleMs() {
        var info = new LASTINPUTINFO { cbSize = (uint)Marshal.SizeOf(typeof(LASTINPUTINFO)) };
        if (!GetLastInputInfo(ref info)) return 0;
        uint elapsed = unchecked(GetTickCount() - info.dwTime);
        return elapsed;
    }

    public static bool IsDesktopLocked(string procName) {
        string lower = (procName ?? "").ToLowerInvariant();
        if (lower == "lockapp" || lower == "logonui" || lower == "consent" || lower == "credentialuibroker") return true;
        IntPtr desk = OpenInputDesktop(0, false, 0x0100);
        if (desk == IntPtr.Zero) return true;
        CloseDesktop(desk);
        return false;
    }

    public static bool IsFullscreen(IntPtr hwnd) {
        if (hwnd == IntPtr.Zero || IsIconic(hwnd)) return false;
        RECT r;
        if (!GetWindowRect(hwnd, out r)) return false;
        IntPtr mon = MonitorFromWindow(hwnd, 2);
        if (mon == IntPtr.Zero) return false;
        var mi = new MONITORINFO { cbSize = (uint)Marshal.SizeOf(typeof(MONITORINFO)) };
        if (!GetMonitorInfo(mon, ref mi)) return false;
        return r.Left <= mi.rcMonitor.Left && r.Top <= mi.rcMonitor.Top &&
               r.Right >= mi.rcMonitor.Right && r.Bottom >= mi.rcMonitor.Bottom;
    }

    private static ImageCodecInfo JpegEncoder() {
        foreach (var codec in ImageCodecInfo.GetImageEncoders()) {
            if (codec.MimeType == "image/jpeg") return codec;
        }
        return null;
    }

    public static string CaptureWindowBase64(long hwndVal, int maxSide) {
        IntPtr hwnd = new IntPtr(hwndVal);
        if (hwnd == IntPtr.Zero || !IsWindow(hwnd) || IsIconic(hwnd)) return null;
        RECT r;
        if (!GetWindowRect(hwnd, out r)) return null;
        int w = r.Right - r.Left;
        int h = r.Bottom - r.Top;
        if (w < 40 || h < 40 || w > 12000 || h > 12000) return null;

        using (var bmp = new Bitmap(w, h, PixelFormat.Format24bppRgb)) {
            bool ok = false;
            using (var g = Graphics.FromImage(bmp)) {
                IntPtr hdc = g.GetHdc();
                try { ok = PrintWindow(hwnd, hdc, 2); }
                catch { ok = false; }
                finally { g.ReleaseHdc(hdc); }
            }
            if (!ok) {
                try {
                    using (var g2 = Graphics.FromImage(bmp)) {
                        g2.CopyFromScreen(r.Left, r.Top, 0, 0, new Size(w, h));
                    }
                    ok = true;
                } catch { return null; }
            }

            Bitmap output = bmp;
            bool disposeOut = false;
            try {
                int longest = Math.Max(w, h);
                if (longest > maxSide) {
                    double scale = (double)maxSide / longest;
                    int nw = Math.Max(1, (int)Math.Round(w * scale));
                    int nh = Math.Max(1, (int)Math.Round(h * scale));
                    output = new Bitmap(nw, nh, PixelFormat.Format24bppRgb);
                    disposeOut = true;
                    using (var gs = Graphics.FromImage(output)) {
                        gs.InterpolationMode = System.Drawing.Drawing2D.InterpolationMode.Bilinear;
                        gs.DrawImage(bmp, 0, 0, nw, nh);
                    }
                }
                using (var ms = new MemoryStream()) {
                    var enc = JpegEncoder();
                    if (enc != null) {
                        var ep = new EncoderParameters(1);
                        ep.Param[0] = new EncoderParameter(System.Drawing.Imaging.Encoder.Quality, 72L);
                        output.Save(ms, enc, ep);
                        ep.Dispose();
                    } else {
                        output.Save(ms, ImageFormat.Jpeg);
                    }
                    return Convert.ToBase64String(ms.ToArray());
                }
            } finally {
                if (disposeOut && output != null) output.Dispose();
            }
        }
    }
}
'@

$script:asTaskGeneric = ([System.WindowsRuntimeSystemExtensions].GetMethods() | Where-Object {
    $_.Name -eq 'AsTask' -and $_.GetParameters().Count -eq 1 -and $_.GetParameters()[0].ParameterType.Name -eq 'IAsyncOperation`1'
})[0]

function Await-WinRT($op, $resultType) {
    $task = $script:asTaskGeneric.MakeGenericMethod($resultType).Invoke($null, @($op))
    $task.Wait(1500) | Out-Null
    if (-not $task.IsCompleted -or $task.IsFaulted) { return $null }
    return $task.Result
}

$script:mediaManagerType = $null
try {
    $script:mediaManagerType = [Windows.Media.Control.GlobalSystemMediaTransportControlsSessionManager, Windows.Media.Control, ContentType=WindowsRuntime]
} catch { $script:mediaManagerType = $null }

function Get-MediaSessions {
    $list = @()
    if (-not $script:mediaManagerType) { return $list }
    try {
        $mgr = Await-WinRT ($script:mediaManagerType::RequestAsync()) $script:mediaManagerType
        if (-not $mgr) { return $list }
        $sessions = $mgr.GetSessions()
        foreach ($s in $sessions) {
            try {
                $pb = $s.GetPlaybackInfo()
                $status = if ($pb) { [string]$pb.PlaybackStatus } else { 'Unknown' }
                if ($status -ne 'Playing' -and $status -ne 'Paused') { continue }
                $appId = [string]$s.SourceAppUserModelId
                $title = ''
                try {
                    $propsOp = $s.TryGetMediaPropertiesAsync()
                    $props = Await-WinRT $propsOp ([Windows.Media.Control.GlobalSystemMediaTransportControlsSessionMediaProperties, Windows.Media.Control, ContentType=WindowsRuntime])
                    if ($props) { $title = [string]$props.Title }
                } catch {}
                $list += @{ app = $appId; status = $status; title = $title }
            } catch {}
        }
    } catch {}
    return $list
}

function Emit-Json($obj) {
    $line = $obj | ConvertTo-Json -Compress -Depth 4
    [Console]::Out.WriteLine($line)
    [Console]::Out.Flush()
}

function Emit-Sample {
    $hwnd = [ActivityNative]::GetForegroundWindow()
    $proc = [ActivityNative]::ProcessName($hwnd)
    $locked = [ActivityNative]::IsDesktopLocked($proc)
    $title = if ($locked) { '' } else { [ActivityNative]::WindowTitle($hwnd) }
    $idleMs = [ActivityNative]::IdleMs()
    $fullscreen = if ($locked) { $false } else { [ActivityNative]::IsFullscreen($hwnd) }
    $media = @(Get-MediaSessions)
    Emit-Json @{
        type = 'sample'
        at = [DateTimeOffset]::UtcNow.ToString('o')
        process = $proc
        title = $title
        hwnd = $hwnd.ToInt64()
        idleMs = $idleMs
        locked = $locked
        fullscreen = $fullscreen
        media = $media
    }
}

$owner = [Diagnostics.Process]::GetProcessById([int]$env:CYBERBOSS_WATCH_PARENT)
$lastHwnd = [IntPtr]::Zero
$lastEmitAt = [DateTimeOffset]::MinValue
[ActivityNative]::StartStdinReader()

while (-not $owner.HasExited) {
    $cmd = $null
    $shouldQuit = $false
    while ([ActivityNative]::StdinQueue.TryDequeue([ref]$cmd)) {
        if ($null -eq $cmd) { continue }
        $cmd = $cmd.Trim()
        if ($cmd -match '^capture\s+(-?\d+)$') {
            $targetHwnd = [long]$Matches[1]
            $frame = $null
            try { $frame = [ActivityNative]::CaptureWindowBase64($targetHwnd, 1280) } catch { $frame = $null }
            Emit-Json @{
                type = 'frame'
                hwnd = $targetHwnd
                at = [DateTimeOffset]::UtcNow.ToString('o')
                frame = $frame
            }
        } elseif ($cmd -eq 'sample') {
            Emit-Sample
            $lastEmitAt = [DateTimeOffset]::UtcNow
        } elseif ($cmd -eq 'quit') {
            $shouldQuit = $true
            break
        }
    }
    if ($shouldQuit -or [ActivityNative]::StdinClosed) { break }

    $now = [DateTimeOffset]::UtcNow
    $hwnd = [ActivityNative]::GetForegroundWindow()
    $hwndChanged = ($hwnd -ne $lastHwnd)
    $due = ($now - $lastEmitAt).TotalSeconds -ge 15
    if ($hwndChanged -or $due) {
        $lastHwnd = $hwnd
        $lastEmitAt = $now
        Emit-Sample
    }
    Start-Sleep -Milliseconds 500
}
