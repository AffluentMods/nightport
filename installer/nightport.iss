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
; One page asks, one installs, one says it is done (see [Code]). The licence is the GPL, which nobody has
; to accept to install or use a program: the first page names it and the app carries it.
DisableWelcomePage=no
DisableProgramGroupPage=yes
DisableReadyPage=yes
PrivilegesRequired=lowest
PrivilegesRequiredOverridesAllowed=dialog commandline
ArchitecturesAllowed=x64compatible
ArchitecturesInstallIn64BitMode=x64compatible
MinVersion=10.0
OutputDir={#OutputDir}
OutputBaseFilename=Nightport-{#AppVersion}-Setup-x64
SetupIconFile=..\assets\icon.ico
UninstallDisplayIcon={app}\{#AppExeName}
UninstallDisplayName={#AppName}
Compression=lzma2/ultra64
SolidCompression=yes
; The harbor from Nightport's logo fills the window (generate_wizard_images.ps1); the words sit in its sky.
WizardStyle=modern dark hidebevels
WizardBackImageFile=images\wizard_back_*.png
WizardBackColor=#0b0c10
WizardImageFile=
WizardSmallImageFile=
; A running Nightport is closed (Windows Restart Manager) before its files are replaced, after
; Setup has asked on its Preparing page. An update from inside Nightport waits for it to close by
; itself first (PrepareToInstall), and opens it again after when it was asked to restart.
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
WelcomeLabel1=Nightport
WelcomeLabel2=Every AI model you use, in one window. Your chats and keys stay on this computer.
WizardSelectDir=Where to install it
SelectDirDesc=
SelectDirLabel3=The folder below suits most computers.
SelectDirBrowseLabel=Press Browse to pick another one.
WizardInstalling=Installing Nightport
InstallingLabel=This takes a moment.
FinishedHeadingLabel=Nightport is ready
FinishedLabelNoIcons=The first time it opens, it shows you around and helps you connect your AI models.
FinishedLabel=The first time it opens, it shows you around and helps you connect your AI models.
ClickFinish=

[Files]
Source: "{#BuildDir}\*"; DestDir: "{app}"; Flags: ignoreversion recursesubdirs createallsubdirs

[Icons]
Name: "{autoprograms}\{#AppName}"; Filename: "{app}\{#AppExeName}"
Name: "{autodesktop}\{#AppName}"; Filename: "{app}\{#AppExeName}"; Check: WantDesktopIcon

[Run]
; Explorer starts Nightport, not Setup: Setup runs with RedirectionGuard, and a child of Setup would
; inherit it, so Nightport and every chat, git and node it starts could not follow junctions.
Filename: "{win}\explorer.exe"; Parameters: """{app}\{#AppExeName}"""; Description: "Open Nightport"; Flags: nowait postinstall skipifsilent

[Code]
{ ---- The pages ----

  The first page has everything there is to choose, so most people press Install once. The folder page
  comes only when asked for, and never for a copy that is there already. }

var
  DesktopBox, FolderBox: TNewCheckBox;

function WantDesktopIcon: Boolean;
begin
  Result := (DesktopBox <> nil) and DesktopBox.Checked;
end;

function AskFolder: Boolean;
begin
  Result := FolderBox.Visible and FolderBox.Checked;
end;

procedure NameNextButton(CurPageID: Integer);
begin
  if (CurPageID = wpSelectDir) or ((CurPageID = wpWelcome) and not AskFolder) then
    WizardForm.NextButton.Caption := SetupMessage(msgButtonInstall)
  else if CurPageID = wpWelcome then
    WizardForm.NextButton.Caption := SetupMessage(msgButtonNext);
end;

procedure FolderBoxClick(Sender: TObject);
begin
  NameNextButton(wpWelcome);
end;

function AddBox(Top: Integer; Caption: String): TNewCheckBox;
begin
  Result := TNewCheckBox.Create(WizardForm);
  Result.Parent := WizardForm.WelcomePage;
  Result.Left := ScaleX(40);
  Result.Top := ScaleY(Top);
  Result.Width := ScaleX(330);
  Result.Height := ScaleY(20);
  Result.Caption := Caption;
end;

{ A big first line and a readable second one, at the left of the sky, clear of the moon. }
procedure PlaceWords(Heading, Words: TNewStaticText);
begin
  Heading.Left := ScaleX(40);
  Heading.Top := ScaleY(36);
  Heading.Width := ScaleX(420);
  Heading.Height := ScaleY(44);
  Heading.Font.Size := 24;
  Heading.Font.Style := [];
  Words.Left := ScaleX(40);
  Words.Top := ScaleY(88);
  Words.Width := ScaleX(400);
  Words.Height := ScaleY(48);
  Words.Font.Size := 11;
end;

procedure InitializeWizard;
var
  About: TNewStaticText;
  Update: Boolean;
begin
  WizardForm.WizardBitmapImage.Visible := False;
  WizardForm.WizardBitmapImage2.Visible := False;
  PlaceWords(WizardForm.WelcomeLabel1, WizardForm.WelcomeLabel2);
  PlaceWords(WizardForm.FinishedHeadingLabel, WizardForm.FinishedLabel);

  Update := WizardForm.PrevAppDir <> '';
  DesktopBox := AddBox(146, 'Add a &desktop shortcut');
  FolderBox := AddBox(170, 'Choose the &folder');
  FolderBox.OnClick := @FolderBoxClick;
  { What was chosen the first time stands. }
  DesktopBox.Visible := not Update;
  FolderBox.Visible := not Update;
  if Update then
    WizardForm.WelcomeLabel2.Caption := 'Version {#AppVersion} replaces the one you have. Your chats, keys and settings stay as they are.';

  About := TNewStaticText.Create(WizardForm);
  About.Parent := WizardForm.WelcomePage;
  About.Left := ScaleX(40);
  About.Top := ScaleY(204);
  if Update then
  begin
    About.Top := ScaleY(146);
    WizardForm.FinishedHeadingLabel.Caption := 'Nightport is up to date';
  end;
  About.Caption := 'Version {#AppVersion}. Free and open source (GPL-3.0).';

  { The pages between: the same left edge and a heading that reads as one. }
  WizardForm.PageNameLabel.Left := ScaleX(40);
  WizardForm.PageNameLabel.Top := ScaleY(20);
  WizardForm.PageNameLabel.Width := ScaleX(420);
  WizardForm.PageNameLabel.Height := ScaleY(28);
  WizardForm.PageNameLabel.Font.Size := 15;
  WizardForm.PageNameLabel.Font.Style := [];
  { The heading's strip has no room for a second line at this size. }
  WizardForm.PageDescriptionLabel.Visible := False;
  { Each file's name flickering past tells nobody anything; the bar does. }
  WizardForm.FilenameLabel.Visible := False;
end;

function ShouldSkipPage(PageID: Integer): Boolean;
begin
  Result := (PageID = wpSelectDir) and not AskFolder;
end;

procedure CurPageChanged(CurPageID: Integer);
begin
  NameNextButton(CurPageID);
  if CurPageID = wpFinished then
  begin
    { "Open Nightport", on its own under the words. }
    WizardForm.FinishedLabel.Height := ScaleY(48);
    WizardForm.RunList.BringToFront;
    if WizardForm.PrevAppDir <> '' then
      WizardForm.FinishedLabel.Caption := 'Version {#AppVersion} is in. Your chats, keys and settings are as you left them.';
    WizardForm.RunList.Left := ScaleX(40);
    WizardForm.RunList.Top := ScaleY(146);
    WizardForm.RunList.Width := ScaleX(330);
  end;
end;

{ ---- An update from inside Nightport (electron/update/installer.ts) ----

  Nightport runs this installer silently and quits. It passes one of:
    /RELAUNCH=1          "Restart to update": open Nightport again after. Versions before 1.2.98
                         passed only this.
    /WAITPID=<number>    with it: the Nightport that started this, to wait for.
    /ONQUIT=<number>     "installs when you quit": the same wait, and nothing is opened after. If
                         Nightport is open again by then, nothing is installed and nothing is closed.
    /LOG=<file>          Nightport takes this file as the sign that Windows let Setup run. It leaves
                         <file>.cancelled when it stopped waiting for that and stayed open. Setup
                         leaves <file>.skipped when it put an install at quit off.

  While files are replaced, Setup holds .updating open in Nightport's folder. A Nightport started
  meanwhile sees that, leaves .open-after beside it and closes before it locks a file; Setup opens it
  when it is done. Windows deletes .updating when Setup ends, however it ends. }

const
  SYNCHRONIZE = $00100000;
  PROCESS_TERMINATE = $00000001;
  WAIT_TIMEOUT = $00000102;
  GENERIC_WRITE = $40000000;
  CREATE_ALWAYS = 2;
  FILE_FLAG_DELETE_ON_CLOSE = $04000000;

type
  TPids = array of Cardinal;

var
  Mark: THandle;
  AppFolder: String;

function OpenProcess(Access: Cardinal; Inherit: BOOL; Pid: Cardinal): THandle;
  external 'OpenProcess@kernel32.dll stdcall';
function WaitForSingleObject(Handle: THandle; Milliseconds: Cardinal): Cardinal;
  external 'WaitForSingleObject@kernel32.dll stdcall';
function TerminateProcess(Handle: THandle; ExitCode: Cardinal): BOOL;
  external 'TerminateProcess@kernel32.dll stdcall';
function CloseHandle(Handle: THandle): BOOL;
  external 'CloseHandle@kernel32.dll stdcall';
function CreateFileW(Name: String; Access, Share: Cardinal; Security: THandle; Disposition, Flags: Cardinal; Template: THandle): THandle;
  external 'CreateFileW@kernel32.dll stdcall';

function GetTickCount: Cardinal;
  external 'GetTickCount@kernel32.dll stdcall';

function WantRelaunch: Boolean;
begin
  Result := ExpandConstant('{param:RELAUNCH|0}') = '1';
end;

function AtQuit: Boolean;
begin
  Result := ExpandConstant('{param:ONQUIT|}') <> '';
end;

{ The Nightport that started this installer; 0 where none is named. }
function NightportPid: Cardinal;
var
  V: String;
  I: Integer;
begin
  Result := 0;
  V := ExpandConstant('{param:ONQUIT|}');
  if V = '' then
    V := ExpandConstant('{param:WAITPID|}');
  if (V = '') or (Length(V) > 9) then
    exit;
  for I := 1 to Length(V) do
    if (V[I] < '0') or (V[I] > '9') then
      exit;
  Result := StrToInt(V);
end;

{ True once that process is gone. One that can't be opened is gone: it is always this account's. }
function GoneWithin(Pid: Cardinal; Milliseconds: Cardinal): Boolean;
var
  H: THandle;
begin
  H := OpenProcess(SYNCHRONIZE, False, Pid);
  if H = 0 then
  begin
    Result := True;
    exit;
  end;
  Result := WaitForSingleObject(H, Milliseconds) <> WAIT_TIMEOUT;
  CloseHandle(H);
end;

{ Nothing is installed at this quit, and that is no failure: it goes in at a later one. }
procedure PutOff(Why: String);
var
  F: String;
begin
  Log(Why);
  F := ExpandConstant('{param:LOG|}');
  if F <> '' then
    SaveStringToFile(F + '.skipped', Why + #13#10, False);
end;

procedure HoldMark;
begin
  Mark := CreateFileW(AppFolder + '\.updating', GENERIC_WRITE, 0, 0, CREATE_ALWAYS,
    FILE_ATTRIBUTE_HIDDEN or FILE_FLAG_DELETE_ON_CLOSE, 0);
  if Mark = THandle(-1) then
  begin
    Mark := 0;
    Log('The mark in Nightport''s folder could not be made: going on without it.');
  end;
end;

procedure DropMark;
begin
  if Mark <> 0 then
    CloseHandle(Mark);
  Mark := 0;
end;

procedure AddPid(var Pids: TPids; Pid: Cardinal);
var
  N: Integer;
begin
  N := GetArrayLength(Pids);
  SetArrayLength(Pids, N + 1);
  Pids[N] := Pid;
end;

{ What runs from Nightport's folder, by the full path Windows gives (WMI, asked from here: no program is
  started for it). Open: Nightport itself. Rest: its helper processes, and any other program in that
  folder. False where Windows could not be asked. }
function RunningFromFolder(var Open, Rest: TPids): Boolean;
var
  Locator, Service, Found, Item: Variant;
  I, Count: Integer;
  Path, Line: String;
  Pid: Cardinal;
begin
  Result := False;
  SetArrayLength(Open, 0);
  SetArrayLength(Rest, 0);
  try
    Locator := CreateOleObject('WbemScripting.SWbemLocator');
    Service := Locator.ConnectServer('.', 'root\CIMV2');
    Found := Service.ExecQuery('SELECT ProcessId, ExecutablePath, CommandLine FROM Win32_Process WHERE ExecutablePath IS NOT NULL');
    Count := Found.Count;
    for I := 0 to Count - 1 do
    begin
      Item := Found.ItemIndex(I);
      Path := Item.ExecutablePath;
      if CompareText(Copy(Path, 1, Length(AppFolder) + 1), AppFolder + '\') = 0 then
      begin
        Pid := Item.ProcessId;
        Line := '';
        if not VarIsNull(Item.CommandLine) then
          Line := Item.CommandLine;
        if (CompareText(Path, AppFolder + '\{#AppExeName}') = 0) and (Pos(' --type=', Line) = 0) then
          AddPid(Open, Pid)
        else
          AddPid(Rest, Pid);
      end;
    end;
    Result := True;
  except
    Log('Windows could not be asked what runs from Nightport''s folder: ' + GetExceptionMessage);
  end;
end;

{ Ends a helper process left behind by a Nightport that has closed. }
procedure EndLeftover(Pid: Cardinal);
var
  H: THandle;
begin
  H := OpenProcess(PROCESS_TERMINATE or SYNCHRONIZE, False, Pid);
  if H = 0 then
    exit;
  if TerminateProcess(H, 1) then
    WaitForSingleObject(H, 5000);
  CloseHandle(H);
  Log(Format('Process %d was left behind by Nightport and was ended.', [Pid]));
end;

function InitializeSetup(): Boolean;
begin
  Result := True;
  if FileExists(ExpandConstant('{param:LOG|}') + '.cancelled') and (NightportPid <> 0) then
  begin
    Log('Nightport stopped waiting for this and stayed open: nothing is installed.');
    Result := False;
    exit;
  end;
  if AtQuit then
  begin
    if NightportPid = 0 then
    begin
      Log('/ONQUIT names no process: nothing is installed.');
      Result := False;
    end
    else if not GoneWithin(NightportPid, 60000) then
    begin
      PutOff('Nightport had not closed after a minute: nothing is installed now.');
      Result := False;
    end;
  end
  else if NightportPid <> 0 then
    if not GoneWithin(NightportPid, 60000) then
      Log('Nightport had not closed after a minute: Windows is asked to close it.');
end;

{ An update from inside Nightport: what still runs from its folder is given time to end. Nightport itself is
  never ended here. Open again at an install at quit, it is left alone; at a restart, Setup asks
  Windows to close it next (CloseApplications), as for a setup run by hand. }
function PrepareToInstall(var NeedsRestart: Boolean): String;
var
  Open, Rest: TPids;
  Began, Now, Waited: Cardinal;
  I: Integer;
begin
  Result := '';
  if not (AtQuit or WantRelaunch) then
    exit;
  AppFolder := RemoveBackslash(ExpandConstant('{app}'));
  HoldMark;
  { By the clock: on a busy computer with many processes, asking Windows takes seconds each time. }
  Began := GetTickCount;
  while RunningFromFolder(Open, Rest) and (GetArrayLength(Open) + GetArrayLength(Rest) > 0) do
  begin
    if AtQuit and (GetArrayLength(Open) > 0) then
    begin
      Result := 'Nightport is open again: nothing is installed now.';
      PutOff(Result);
      exit;
    end;
    Now := GetTickCount;
    { Windows starts this count again every 49 days. }
    if Now < Began then
      Began := Now;
    Waited := Now - Began;
    if (Waited >= 30000) or ((Waited >= 8000) and (GetArrayLength(Open) = 0)) then
      break;
    Sleep(500);
  end;
  if GetArrayLength(Open) = 0 then
    for I := 0 to GetArrayLength(Rest) - 1 do
      EndLeftover(Rest[I]);
end;

{ The mark goes first, or the Nightport opened here would see it and close again. Explorer opens it for the
  reason above ([Run]). A restart that failed opens the version that is there: it says what happened. }
procedure DeinitializeSetup();
var
  Asked: Boolean;
  ResultCode: Integer;
begin
  if AppFolder = '' then
    exit;
  DropMark;
  Asked := FileExists(AppFolder + '\.open-after');
  if Asked then
    DeleteFile(AppFolder + '\.open-after');
  if (Asked or WantRelaunch) and FileExists(AppFolder + '\{#AppExeName}') then
    Exec(ExpandConstant('{win}\explorer.exe'), '"' + AppFolder + '\{#AppExeName}"', '', SW_SHOWNORMAL, ewNoWait, ResultCode);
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
