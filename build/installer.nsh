; Uninstall: put back the Windows notification popups MacGlass switched off (ShowBanner per app).
; The app restores them itself on a clean quit; the uninstaller closes the app first, so do it here too.
!macro customUnInstall
  IfFileExists "$APPDATA\mac-glass-shell\notif-native-banners.json" 0 +2
    nsExec::Exec '"$SYSDIR\WindowsPowerShell\v1.0\powershell.exe" -NoProfile -NonInteractive -ExecutionPolicy Bypass -File "$INSTDIR\resources\app\services\notif-helper.ps1" -Mode restore-record -In "$APPDATA\mac-glass-shell\notif-native-banners.json"'
!macroend
