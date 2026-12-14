; Extra installer steps (included by electron-builder's NSIS script).
; Allow phones on the shop Wi-Fi to reach the companion port (38492). Needs admin, so it only
; takes effect for "all users" installs; per-user installs get Windows' own prompt instead.
!macro customInstall
  nsExec::Exec 'netsh advfirewall firewall delete rule name="Amjaad Sales System"'
  nsExec::Exec 'netsh advfirewall firewall add rule name="Amjaad Sales System" dir=in action=allow program="$INSTDIR\Amjaad Sales System.exe" enable=yes profile=private,domain protocol=TCP localport=38492'
!macroend

!macro customUnInstall
  nsExec::Exec 'netsh advfirewall firewall delete rule name="Amjaad Sales System"'
!macroend
