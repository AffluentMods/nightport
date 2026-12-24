; Nightport public edition: the Windows installer (Inno Setup 6).
;
; Build it with scripts\release\build-windows.ps1, which packages the public edition into
; out\Nightport-win32-x64, draws the wizard pictures (generate_wizard_images.ps1) and runs ISCC
; with the version from package.json. Run by hand:
;   ISCC.exe /DAppVersion=1.2.0 installer\nightport.iss
;
; Installs for the current user by default (no administrator), into
; %LOCALAPPDATA%\Programs\Nightport. Setup offers an install for all users in a dialog, or
; with /ALLUSERS on the command line.
;
; Signing: off unless ISCC is given /DSIGN and a sign tool named "nightportsign"
; (/Snightportsign=<command with $f>). build-windows.ps1 does that only when
; NIGHTPORT_SIGNTOOL is set. Signing is the user's step (docs/RELEASE.md).

#define AppName "Nightport"
#define AppPublisher "Affluent Labs LLC"
#define AppURL "https://nightport.affluentlabs.dev"
#define AppExeName "Nightport.exe"
#ifndef BuildDir
  #define BuildDir "..\out\Nightport-win32-x64"
#endif
#ifndef OutputDir
  #define OutputDir "..\out\release"
#endif
; The version: from the command line (package.json, via build-windows.ps1), else from the
; packaged Nightport.exe itself, which Electron Forge stamped with package.json's version.
#ifndef AppVersion
  #define AppVersion GetStringFileInfo(AddBackslash(SourcePath) + BuildDir + "\" + AppExeName, "ProductVersion")
#endif
#if AppVersion == ""
  #error No version: pass /DAppVersion=x.y.z or package the app first.
#endif

[Setup]
; The public edition's own id, never the private edition's. Keep it for every release: Windows
; finds an installed copy to upgrade by it.
AppId={{6E2C1B9A-4F7D-4C3E-9A51-2D8B7E0F3C64}
AppName={#AppName}
AppVersion={#AppVersion}
AppVerName={#AppName} {#AppVersion}
AppPublisher={#AppPublisher}
AppPublisherURL={#AppURL}
AppSupportURL={#AppURL}
AppUpdatesURL={#AppURL}
AppCopyright=© 2026 Affluent Labs LLC. All rights reserved.
DefaultDirName={autopf}\{#AppName}
DefaultGroupName={#AppName}
; The Welcome page is the branded intro (the band from generate_wizard_images.ps1); Inno 6 hides it
; unless asked.
DisableWelcomePage=no
DisableProgramGroupPage=yes
DisableReadyPage=yes
PrivilegesRequired=lowest
PrivilegesRequiredOverridesAllowed=dialog commandline
ArchitecturesAllowed=x64compatible
ArchitecturesInstallIn64BitMode=x64compatible
MinVersion=10.0
LicenseFile=..\LICENSE
OutputDir={#OutputDir}
OutputBaseFilename=Nightport-{#AppVersion}-Setup-x64
SetupIconFile=..\assets\icon.ico
UninstallDisplayIcon={app}\{#AppExeName}
UninstallDisplayName={#AppName}
Compression=lzma2/ultra64
SolidCompression=yes
WizardStyle=modern dark
WizardSizePercent=110,110
WizardImageFile=images\wizard_image.bmp
WizardSmallImageFile=images\wizard_small_image.bmp
WizardImageStretch=yes
; A running Nightport is closed (Windows Restart Manager) before its files are replaced, after
; Setup has asked on its Preparing page. An update from inside Nightport opens it again after.
CloseApplications=yes
RestartApplications=no
VersionInfoVersion={#AppVersion}
VersionInfoCompany={#AppPublisher}
VersionInfoCopyright=© 2026 Affluent Labs LLC. All rights reserved.
VersionInfoDescription={#AppName} Setup
VersionInfoProductName={#AppName}
VersionInfoProductVersion={#AppVersion}
#ifdef SIGN
SignTool=nightportsign
SignedUninstaller=yes
#endif

[Languages]
Name: "english"; MessagesFile: "compiler:Default.isl"

[Messages]
WelcomeLabel1=Welcome to Nightport
WelcomeLabel2=This will install [name/ver] on your computer.%n%nNightport puts the AI models you use in one window, on your own API keys. Your chats stay on this computer.
FinishedHeadingLabel=Nightport is installed
FinishedLabelNoIcons=Nightport {#AppVersion} is installed and ready.
FinishedLabel=Nightport {#AppVersion} is installed and ready.

[Tasks]
Name: "desktopicon"; Description: "Desktop shortcut"; GroupDescription: "Shortcuts:"; Flags: unchecked

[Files]
Source: "{#BuildDir}\*"; DestDir: "{app}"; Flags: ignoreversion recursesubdirs createallsubdirs

[Icons]
Name: "{autoprograms}\{#AppName}"; Filename: "{app}\{#AppExeName}"
Name: "{autodesktop}\{#AppName}"; Filename: "{app}\{#AppExeName}"; Tasks: desktopicon

[Run]
; Explorer starts Nightport, not Setup: Setup runs with RedirectionGuard, and a child of Setup would
; inherit it, so Nightport and every chat, git and node it starts could not follow junctions.
Filename: "{win}\explorer.exe"; Parameters: """{app}\{#AppExeName}"""; Description: "Open Nightport"; Flags: nowait postinstall skipifsilent
; An update from inside Nightport runs this installer silently with /RELAUNCH=1: open it again after.
Filename: "{win}\explorer.exe"; Parameters: """{app}\{#AppExeName}"""; Flags: nowait skipifnotsilent; Check: WantRelaunch

[Code]
function WantRelaunch: Boolean;
begin
  Result := ExpandConstant('{param:RELAUNCH|0}') = '1';
end;

{ Uninstalling asks once whether to delete Nightport's data on this PC too (settings, chats, keys
  and sign-ins in %APPDATA%\Nightport, or "Nightport Public"), so a later install starts fresh. It
  never asks in a silent uninstall, keeps the data unless the answer is Yes, and never touches the
  notes folder in %USERPROFILE%\Nightport: those are the user's own files. }
procedure CurUninstallStepChanged(CurUninstallStep: TUninstallStep);
var
  Data: String;
begin
  if (CurUninstallStep <> usPostUninstall) or UninstallSilent then
    exit;
  if MsgBox('Also delete Nightport''s data on this PC?' + #13#10 + #13#10 +
            'That is your settings, chats, keys and sign-ins. Choose No to keep them, so a reinstall picks up where you left off.' + #13#10 + #13#10 +
            'Your notes folder (' + ExpandConstant('{%USERPROFILE}') + '\Nightport) is never deleted.',
            mbConfirmation, MB_YESNO or MB_DEFBUTTON2) <> IDYES then
    exit;
  Data := ExpandConstant('{userappdata}\Nightport');
  if DirExists(Data) then
    DelTree(Data, True, True, True);
  Data := ExpandConstant('{userappdata}\Nightport Public');
  if DirExists(Data) then
    DelTree(Data, True, True, True);
end;

[UninstallDelete]
; Only the app's own folder here. Chats, settings and keys (%APPDATA%\Nightport) go only when the
; uninstaller's question (CurUninstallStepChanged above) is answered Yes; the notes folder
; (%USERPROFILE%\Nightport) is the user's and always stays.
Type: dirifempty; Name: "{app}"
