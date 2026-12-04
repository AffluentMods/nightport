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
; NIGHTPORT_SIGNTOOL is set. Signing is affluent's step (docs/RELEASE.md).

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
; Setup has asked on its Preparing page. It is not started again by itself.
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
Filename: "{app}\{#AppExeName}"; Description: "Open Nightport"; Flags: nowait postinstall skipifsilent

[UninstallDelete]
; Only the app's own folder. Chats, settings and keys (%APPDATA%\Nightport and
; %USERPROFILE%\Nightport) are the user's and stay.
Type: dirifempty; Name: "{app}"
