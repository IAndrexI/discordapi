!macro customInit
  nsExec::ExecToLog 'taskkill /F /T /IM "ProtutechChat.exe"'
  Sleep 800
!macroend

!macro customUnInit
  nsExec::ExecToLog 'taskkill /F /T /IM "ProtutechChat.exe"'
  Sleep 800
!macroend

!macro customInstall
  RMDir /r "$APPDATA\protutech\ota-dist"
  Delete "$APPDATA\protutech\ota-active.json"
!macroend
