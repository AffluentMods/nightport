<#
Pictures of every page of the Windows installer, to look at after changing it.

Builds a stand-in from installer\nightport.iss with another name, id and program (never Nightport's own
AppId), runs it on a desktop of its own that is never shown, presses through it, saves a PNG of each
page, and uninstalls it again. Nothing appears on the screen and an installed Nightport is not touched.

  powershell -ExecutionPolicy Bypass -File scripts\release\setup-shots.ps1 -Out <folder> [-Folder] [-Update]

  -Folder   ticks "Choose the folder", so its page is pictured too
  -Update   installs once first, so the pictures are of an update
#>
param([Parameter(Mandatory)][string]$Out, [switch]$Folder, [switch]$Update)
$ErrorActionPreference = 'Stop'
$repo = Split-Path -Parent (Split-Path -Parent (Split-Path -Parent $PSCommandPath))
$iscc = Join-Path $env:LOCALAPPDATA 'Programs\Inno Setup 6\ISCC.exe'
$t = Join-Path ([IO.Path]::GetTempPath()) ('np-setup-shots-' + [guid]::NewGuid().ToString('N').Substring(0, 8))
New-Item -ItemType Directory -Force -Path $Out, "$t\build" | Out-Null
$Out = (Resolve-Path $Out).Path

Add-Type -ReferencedAssemblies System.Drawing -TypeDefinition @'
using System; using System.Collections.Generic; using System.Drawing; using System.Runtime.InteropServices; using System.Text;
public static class Shots {
  [StructLayout(LayoutKind.Sequential, CharSet = CharSet.Unicode)] struct SI { public int cb; public string r, desktop, title; public int x, y, xs, ys, xc, yc, fill, flags; public short show, r2; public IntPtr r3, i, o, e; }
  [StructLayout(LayoutKind.Sequential)] struct PI { public IntPtr p, t; public int pid, tid; }
  [StructLayout(LayoutKind.Sequential)] public struct R { public int l, t, r, b; }
  delegate bool Each(IntPtr h, IntPtr l);
  [DllImport("user32", CharSet = CharSet.Unicode, SetLastError = true)] static extern IntPtr CreateDesktop(string n, IntPtr a, IntPtr b, int f, uint access, IntPtr s);
  [DllImport("user32", SetLastError = true)] static extern bool SetThreadDesktop(IntPtr d);
  [DllImport("kernel32", CharSet = CharSet.Unicode, SetLastError = true)] static extern bool CreateProcess(string a, StringBuilder c, IntPtr p, IntPtr t, bool i, int f, IntPtr e, string d, ref SI s, out PI pi);
  [DllImport("user32")] static extern bool EnumDesktopWindows(IntPtr d, Each e, IntPtr l);
  [DllImport("user32")] static extern bool EnumChildWindows(IntPtr h, Each e, IntPtr l);
  [DllImport("user32", CharSet = CharSet.Unicode)] static extern int GetWindowText(IntPtr h, StringBuilder s, int n);
  [DllImport("user32", CharSet = CharSet.Unicode)] static extern int GetClassName(IntPtr h, StringBuilder s, int n);
  [DllImport("user32")] static extern bool IsWindowVisible(IntPtr h);
  [DllImport("user32")] static extern bool GetWindowRect(IntPtr h, out R r);
  [DllImport("user32")] static extern bool PrintWindow(IntPtr h, IntPtr dc, int f);
  [DllImport("user32")] static extern bool PostMessage(IntPtr h, int m, IntPtr w, IntPtr l);
  [DllImport("user32")] static extern bool SetProcessDPIAware();
  static IntPtr desk;
  public static void Open(string name) {
    SetProcessDPIAware();
    desk = CreateDesktop(name, IntPtr.Zero, IntPtr.Zero, 0, 0x10000000, IntPtr.Zero);
    if (desk == IntPtr.Zero) throw new Exception("no desktop: " + Marshal.GetLastWin32Error());
  }
  public static int Run(string name, string cmd) {
    var s = new SI(); s.cb = Marshal.SizeOf(typeof(SI)); s.desktop = name; PI p;
    if (!CreateProcess(null, new StringBuilder(cmd), IntPtr.Zero, IntPtr.Zero, false, 0, IntPtr.Zero, null, ref s, out p)) throw new Exception("no start: " + Marshal.GetLastWin32Error());
    return p.pid;
  }
  static string Text(IntPtr h) { var b = new StringBuilder(300); GetWindowText(h, b, 300); return b.ToString(); }
  static string Class(IntPtr h) { var b = new StringBuilder(300); GetClassName(h, b, 300); return b.ToString(); }
  public static string[] Windows() {
    var l = new List<string>(); EnumDesktopWindows(desk, (h, x) => { if (IsWindowVisible(h)) l.Add(h + "|" + Class(h) + "|" + Text(h)); return true; }, IntPtr.Zero); return l.ToArray();
  }
  public static string[] Parts(IntPtr w) {
    var l = new List<string>(); EnumChildWindows(w, (h, x) => { if (IsWindowVisible(h)) l.Add(h + "|" + Class(h) + "|" + Text(h)); return true; }, IntPtr.Zero); return l.ToArray();
  }
  public static void Click(IntPtr h) { PostMessage(h, 0x00F5, IntPtr.Zero, IntPtr.Zero); }
  // PrintWindow only works from a thread on the window's own desktop.
  public static void Snap(IntPtr h, string file) {
    string bad = null;
    var t = new System.Threading.Thread(() => {
      if (!SetThreadDesktop(desk)) { bad = "SetThreadDesktop " + Marshal.GetLastWin32Error(); return; }
      R r; GetWindowRect(h, out r);
      using (var b = new Bitmap(r.r - r.l, r.b - r.t)) {
        bool ok; using (var g = Graphics.FromImage(b)) { var dc = g.GetHdc(); ok = PrintWindow(h, dc, 2) || PrintWindow(h, dc, 0); g.ReleaseHdc(dc); }
        if (!ok) bad = "PrintWindow refused"; b.Save(file);
      }
    });
    t.Start(); t.Join(); if (bad != null) throw new Exception(bad);
  }
}
'@

function Wait-Wizard { for ($i = 0; $i -lt 100; $i++) { $w = [Shots]::Windows() | Where-Object { $_ -match '\|TWizardForm\|' } | Select-Object -First 1; if ($w) { return [IntPtr][long]($w -split '\|')[0] }; Start-Sleep -Milliseconds 200 }; throw "No installer window. On its desktop: $([Shots]::Windows() -join '; ')" }
function Get-Part($w, [string]$like) { [Shots]::Parts($w) | Where-Object { (($_ -split '\|', 3)[2] -replace '&', '') -match $like } | Select-Object -First 1 | ForEach-Object { [IntPtr][long]($_ -split '\|')[0] } }

try {
    [IO.File]::WriteAllText("$t\p.cs", 'class P { static void Main() {} }')
    & "$env:WINDIR\Microsoft.NET\Framework64\v4.0.30319\csc.exe" /nologo /target:winexe "/out:$t\build\NpSetupShots.exe" "$t\p.cs"
    # Something to copy, so the page with the progress bar stays long enough.
    $f = [IO.File]::Create("$t\build\large.bin"); $f.SetLength(1200MB); $f.Close()
    $s = [IO.File]::ReadAllText("$repo\installer\nightport.iss")
    foreach ($x in @(
            @('#define AppExeName "Nightport.exe"', '#define AppExeName "NpSetupShots.exe"'),
            @('AppId={{6E2C1B9A-4F7D-4C3E-9A51-2D8B7E0F3C64}', 'AppId={{B31F6C08-52D7-4E0A-9C14-7F2A6D85E191}'),
            @('UninstallDisplayName={#AppName}', 'UninstallDisplayName=Nightport setup pictures (delete me)'),
            @('Compression=lzma2/ultra64', 'Compression=none'), @('SolidCompression=yes', 'SolidCompression=no'),
            @('=..\assets', "=$repo\assets"), @('=images\', "=$repo\installer\images\"))) {
        if (-not $s.Contains($x[0])) { throw "Not in the script: $($x[0])" }
        $s = $s.Replace($x[0], $x[1])
    }
    # No shortcuts, and nothing is opened at the end.
    $s = $s.Substring(0, $s.IndexOf('[Icons]')) + $s.Substring($s.IndexOf('[Run]'))
    [IO.File]::WriteAllText("$t\s.iss", $s, (New-Object Text.UTF8Encoding $true))
    & $iscc /Qp /DAppVersion=1.3.0 "/DBuildDir=$t\build" "/DOutputDir=$t\out" "$t\s.iss"
    if ($LASTEXITCODE -ne 0) { throw "ISCC failed ($LASTEXITCODE)" }
    $setup = "$t\out\Nightport-1.3.0-Setup-x64.exe"
    if ($Update) { Start-Process -Wait $setup "/VERYSILENT /SUPPRESSMSGBOXES /CURRENTUSER /DIR=`"$t\app`"" }

    $name = 'np-shots-' + (Split-Path -Leaf $t)
    [Shots]::Open($name)
    [void][Shots]::Run($name, "`"$setup`" /CURRENTUSER /DIR=`"$t\app`"")
    $w = Wait-Wizard
    Start-Sleep -Milliseconds 700
    if ($Folder) { [Shots]::Click((Get-Part $w '^Choose the folder')); Start-Sleep -Milliseconds 400 }
    [Shots]::Snap($w, "$Out\1-first.png")
    if ($Folder) {
        [Shots]::Click((Get-Part $w '^Next')); Start-Sleep -Milliseconds 700
        [Shots]::Snap($w, "$Out\2-folder.png")
    }
    [Shots]::Click((Get-Part $w '^Install$'))
    Start-Sleep -Milliseconds 900
    [Shots]::Snap($w, "$Out\3-installing.png")
    for ($i = 0; $i -lt 200 -and -not (Get-Part $w '^Finish$'); $i++) { Start-Sleep -Milliseconds 200 }
    Start-Sleep -Milliseconds 500
    [Shots]::Snap($w, "$Out\4-done.png")
    $open = Get-Part $w 'Open Nightport'
    [Shots]::Parts($w)
    # Closed without pressing Finish, so nothing is opened.
} finally {
    Get-Process | Where-Object { $_.Path -and $_.Path.StartsWith($t, 'OrdinalIgnoreCase') -or $_.ProcessName -like 'Nightport-1.3.0-Setup-x64*' } | Stop-Process -Force -Confirm:$false
    Start-Sleep -Milliseconds 500
    if (Test-Path "$t\app\unins000.exe") { Start-Process -Wait "$t\app\unins000.exe" '/VERYSILENT /SUPPRESSMSGBOXES' ; Start-Sleep 2 }
    Remove-Item -Recurse -Force -Confirm:$false $t -ErrorAction SilentlyContinue
}
