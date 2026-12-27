; Built by installer/build.ts, which gives Version and Files.
[Setup]
AppId={{6D3B0C52-7A0E-4C5B-9C1D-DE5C7E217701}
AppName=Deskterity
AppVersion={#Version}
AppVerName=Deskterity {#Version}
VersionInfoVersion={#Version}
DefaultDirName={autopf}\Deskterity
; For this person only: no administrator needed.
PrivilegesRequired=lowest
DisableDirPage=yes
DisableProgramGroupPage=yes
DisableReadyPage=yes
ArchitecturesAllowed=x64compatible
ArchitecturesInstallIn64BitMode=x64compatible
MinVersion=10.0
AppMutex=DeskterityIsRunning
CloseApplications=no
WizardStyle=modern
SetupIconFile=..\server\deskterity.ico
UninstallDisplayIcon={app}\Deskterity.exe
OutputDir=..\release
OutputBaseFilename=Deskterity-Setup-{#Version}
Compression=lzma2/max
SolidCompression=yes
LZMAUseSeparateProcess=yes
LZMANumBlockThreads=4

[Languages]
Name: "fr"; MessagesFile: "compiler:Languages\French.isl"
Name: "en"; MessagesFile: "compiler:Default.isl"

[Messages]
fr.SetupAppRunningError=Deskterity est ouvert.%n%nFerme sa fenêtre et attends une dizaine de secondes, ou la fin du travail de tes agents. Ensuite, clique sur OK.
en.SetupAppRunningError=Deskterity is open.%n%nClose its window and wait about ten seconds, or until your agents have finished. Then click OK.
fr.UninstallAppRunningError=Deskterity est ouvert.%n%nFerme sa fenêtre et attends une dizaine de secondes, puis clique sur OK.
en.UninstallAppRunningError=Deskterity is open.%n%nClose its window and wait about ten seconds, then click OK.
fr.ConfirmUninstall=Retirer Deskterity de cet ordinateur ?%n%nTes projets et tes conversations sont gardés.
en.ConfirmUninstall=Remove Deskterity from this computer?%n%nYour projects and conversations are kept.

[Tasks]
Name: "desktop"; Description: "{cm:CreateDesktopIcon}"

[InstallDelete]
; A new version must not mix with the files of the former one.
Type: filesandordirs; Name: "{app}\app"

[Files]
Source: "{#Files}\*"; DestDir: "{app}"; Flags: recursesubdirs createallsubdirs ignoreversion

[Icons]
Name: "{autoprograms}\Deskterity"; Filename: "{app}\Deskterity.exe"
Name: "{autodesktop}\Deskterity"; Filename: "{app}\Deskterity.exe"; Tasks: desktop

[Run]
Filename: "{app}\Deskterity.exe"; Description: "{cm:LaunchProgram,Deskterity}"; Flags: nowait postinstall skipifsilent

[UninstallDelete]
; Made by the setting "Start with Windows".
Type: files; Name: "{userstartup}\Deskterity.lnk"
; Holds the library of Claude, added after the installation.
Type: filesandordirs; Name: "{app}\app"
