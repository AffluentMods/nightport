# Makes online-only files as OneDrive does (Windows Cloud Files API), in a temp folder a test made: names and
# sizes, and no program behind them that could fetch what is in them. No administrator needed.
#   make <folder> <name=bytes> ...   (-1 bytes: a folder)
#   keep <folder> <name> ...         files that are there become the cloud's, and stay on this PC too
#   end <folder>
param([string]$what, [string]$folder, [Parameter(ValueFromRemainingArguments = $true)][string[]]$files)
$ErrorActionPreference = 'Stop'
Add-Type -TypeDefinition @'
using System;
using System.Runtime.InteropServices;
public static class Cloud {
  [StructLayout(LayoutKind.Sequential, CharSet = CharSet.Unicode)]
  struct Registration { public uint Size; public string Name; public string Version; public IntPtr Id; public uint IdLength; public IntPtr FileId; public uint FileIdLength; public Guid Provider; }
  [StructLayout(LayoutKind.Sequential)]
  struct Policies { public uint Size; public ushort Hydration, HydrationMore, Population, PopulationMore; public uint InSync, HardLink, Manage; }
  [StructLayout(LayoutKind.Sequential, CharSet = CharSet.Unicode)]
  struct Placeholder { public string Name; public long Created, Accessed, Written, Changed; public uint Attributes; public long Bytes; public IntPtr Id; public uint IdLength; public uint Flags; public int Result; public long Usn; }
  [DllImport("cldapi.dll", CharSet = CharSet.Unicode)] static extern int CfRegisterSyncRoot(string path, ref Registration r, ref Policies p, uint flags);
  [DllImport("cldapi.dll", CharSet = CharSet.Unicode)] static extern int CfUnregisterSyncRoot(string path);
  [DllImport("cldapi.dll", CharSet = CharSet.Unicode)] static extern int CfCreatePlaceholders(string path, [In, Out] Placeholder[] all, uint count, uint flags, out uint done);
  [DllImport("cldapi.dll", CharSet = CharSet.Unicode)] static extern int CfOpenFileWithOplock(string path, uint flags, out IntPtr handle);
  [DllImport("cldapi.dll")] static extern int CfConvertToPlaceholder(IntPtr handle, IntPtr id, uint idLength, uint flags, IntPtr usn, IntPtr overlapped);
  [DllImport("cldapi.dll")] static extern void CfCloseHandle(IntPtr handle);
  static void Check(int r) { if (r != 0) Marshal.ThrowExceptionForHR(r); }
  public static void Make(string folder, string[] names, long[] sizes) {
    IntPtr id = Marshal.StringToHGlobalUni("made-up");
    var r = new Registration { Name = "Nightport test", Version = "1", Id = id, IdLength = 14, Provider = new Guid("7d4b1a52-3c0e-4f39-9a55-0e1f6b2c9d10") };
    r.Size = (uint)Marshal.SizeOf(r);
    var p = new Policies { Hydration = 2, Population = 3 };
    p.Size = (uint)Marshal.SizeOf(p);
    Check(CfRegisterSyncRoot(folder, ref r, ref p, 2));
    long now = DateTime.UtcNow.ToFileTimeUtc();
    var all = new Placeholder[names.Length];
    for (int i = 0; i < names.Length; i++)
      all[i] = new Placeholder { Name = names[i], Created = now, Accessed = now, Written = now, Changed = now, Attributes = sizes[i] < 0 ? 16u : 128u, Bytes = Math.Max(0, sizes[i]), Id = id, IdLength = 14, Flags = sizes[i] < 0 ? 3u : 2u };
    uint done;
    Check(CfCreatePlaceholders(folder, all, (uint)all.Length, 0, out done));
    foreach (var a in all) Check(a.Result);
  }
  public static void Keep(string file) {
    IntPtr handle;
    Check(CfOpenFileWithOplock(file, 1, out handle));
    try { Check(CfConvertToPlaceholder(handle, Marshal.StringToHGlobalUni("made-up"), 14, 1, IntPtr.Zero, IntPtr.Zero)); }
    finally { CfCloseHandle(handle); }
  }
  public static void End(string folder) { Check(CfUnregisterSyncRoot(folder)); }
}
'@
if ($what -eq 'end') { [Cloud]::End($folder); exit 0 }
if ($what -eq 'keep') { $files | ForEach-Object { [Cloud]::Keep((Join-Path $folder $_)) }; exit 0 }
$names = @($files | ForEach-Object { $_.Split('=')[0] })
$sizes = [long[]]@($files | ForEach-Object { [long]$_.Split('=')[1] })
[Cloud]::Make($folder, $names, $sizes)
