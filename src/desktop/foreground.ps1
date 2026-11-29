$ErrorActionPreference = 'Stop'
[Console]::OutputEncoding = [System.Text.UTF8Encoding]::new($false)
Add-Type -TypeDefinition @'
using System;
using System.Diagnostics;
using System.Runtime.InteropServices;
public static class ForegroundWindow {
    [DllImport("user32.dll")]
    static extern IntPtr GetForegroundWindow();
    [DllImport("user32.dll")]
    static extern uint GetWindowThreadProcessId(IntPtr window, out uint process);
    public static string ProcessName() {
        uint pid;
        GetWindowThreadProcessId(GetForegroundWindow(), out pid);
        if (pid == 0) return "";
        try {
            using (var process = Process.GetProcessById((int)pid)) return process.ProcessName;
        } catch (ArgumentException) { return ""; }
          catch (InvalidOperationException) { return ""; }
          catch (System.ComponentModel.Win32Exception) { return ""; }
    }
}
'@
$owner = [Diagnostics.Process]::GetProcessById([int]$env:CYBERBOSS_WATCH_PARENT)
$previous = $null
$pulse = 0
while (!$owner.HasExited) {
    $name = [ForegroundWindow]::ProcessName()
    if ($name -ne $previous -or $pulse -ge 10) {
        [Console]::WriteLine($name)
        $previous = $name
        $pulse = 0
    }
    Start-Sleep -Milliseconds 1000
    $pulse++
}
