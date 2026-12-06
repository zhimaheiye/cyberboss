$ErrorActionPreference = 'Stop'
$utf8 = New-Object System.Text.UTF8Encoding($false)
$reader = [IO.StreamReader]::new([Console]::OpenStandardInput(), $utf8)
$writer = [IO.StreamWriter]::new([Console]::OpenStandardOutput(), $utf8)
$writer.AutoFlush = $true
$request = $reader.ReadToEnd() | ConvertFrom-Json
if ($request.action -eq 'pick') {
    Add-Type -AssemblyName System.Windows.Forms
    $dialog = New-Object Windows.Forms.OpenFileDialog
    $dialog.Multiselect = $true
    $dialog.Title = '选择学习文档'
    $dialog.Filter = 'WPS 文档|*.doc;*.docx;*.wps;*.rtf;*.xls;*.xlsx;*.et;*.ppt;*.pptx;*.dps;*.pdf'
    $owner = New-Object Windows.Forms.Form
    $owner.TopMost = $true
    try {
        $items = @()
        if ($dialog.ShowDialog($owner) -eq 'OK') { $items = @($dialog.FileNames) }
        $writer.WriteLine((@{items=$items} | ConvertTo-Json -Compress))
    } finally { $dialog.Dispose(); $owner.Dispose() }
    exit
}

function Find-Wps {
    foreach ($root in 'HKCU:', 'HKLM:') {
        $key = Get-Item "$root\SOFTWARE\Microsoft\Windows\CurrentVersion\App Paths\wps.exe" -ErrorAction SilentlyContinue
        if ($key) {
            $exe = ([string]$key.GetValue('')).Trim('"')
            if ($exe -and (Test-Path -LiteralPath $exe -PathType Leaf)) { return $exe }
        }
    }
    $running = Get-Process -Name wps -ErrorAction SilentlyContinue | Where-Object Path | Select-Object -First 1
    if ($running) { return $running.Path }
    throw '找不到已安装的 WPS，请先打开一次 WPS 再试'
}

$rows = foreach ($target in $request.items) {
    try {
        $info = New-Object Diagnostics.ProcessStartInfo
        $info.UseShellExecute = $true
        if ($target -match '^https?://') {
            $info.FileName = $target
        } else {
            if (!(Test-Path -LiteralPath $target -PathType Leaf)) { throw '文档不存在，请检查文件是否已移动' }
            if (!$wpsPath) { $wpsPath = Find-Wps }
            $info.FileName = $wpsPath
            $component = switch -Regex ([IO.Path]::GetExtension($target)) {
                '^\.(xls|xlsx|et)$' { 'et.exe' }
                '^\.(ppt|pptx|dps)$' { 'wpp.exe' }
                '^\.pdf$' { 'wpspdf.exe' }
            }
            if ($component) {
                $sibling = Join-Path (Split-Path $wpsPath) $component
                if (Test-Path -LiteralPath $sibling -PathType Leaf) { $info.FileName = $sibling }
            }
            $info.Arguments = '"' + $target + '"'
        }
        $process = [Diagnostics.Process]::Start($info)
        if ($process) { $process.Dispose() }
        @{target=$target; ok=$true}
    } catch { @{target=$target; ok=$false; error=$_.Exception.Message} }
}
$writer.WriteLine((@{results=@($rows)} | ConvertTo-Json -Depth 4 -Compress))
