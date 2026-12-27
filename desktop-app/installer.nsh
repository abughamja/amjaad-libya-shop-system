; Extra installer steps (included by electron-builder's NSIS script).
; Keep this file UTF-8 with BOM, or the Arabic text is garbled. Test it with: node scripts/installer-update-test.mjs

; Replaces electron-builder's check, which never found the open app: it starts "%SYSTEMROOT%\...\cmd.exe",
; and nsExec does not expand variables. An update then left the old version running. Used by the
; installer and the uninstaller. Asks the app to close, and ends it only if it has not after 4 seconds.
!macro appCommand _COMMAND _RESULT
  ${if} $installMode == "all"
    nsExec::Exec `"$SYSDIR\cmd.exe" /c ${_COMMAND} /FI "IMAGENAME eq ${APP_EXECUTABLE_FILENAME}"`
  ${else}
    nsExec::Exec `"$SYSDIR\cmd.exe" /c ${_COMMAND} /FI "IMAGENAME eq ${APP_EXECUTABLE_FILENAME}" /FI "USERNAME eq %USERNAME%"`
  ${endif}
  Pop ${_RESULT}
!macroend

!macro appIsOpen _RESULT
  ${if} $installMode == "all"
    nsExec::Exec `"$SYSDIR\cmd.exe" /c tasklist /FI "IMAGENAME eq ${APP_EXECUTABLE_FILENAME}" /FO csv | "$SYSDIR\find.exe" "${APP_EXECUTABLE_FILENAME}"`
  ${else}
    nsExec::Exec `"$SYSDIR\cmd.exe" /c tasklist /FI "IMAGENAME eq ${APP_EXECUTABLE_FILENAME}" /FI "USERNAME eq %USERNAME%" /FO csv | "$SYSDIR\find.exe" "${APP_EXECUTABLE_FILENAME}"`
  ${endif}
  Pop ${_RESULT}
!macroend

!macro customCheckAppRunning
  !insertmacro appIsOpen $R0
  ${if} $R0 == "0"
    ${ifNot} ${isUpdated}
      MessageBox MB_OKCANCEL|MB_ICONEXCLAMATION "$(appRunning)" /SD IDOK IDOK +2
      Quit
    ${endif}
    !insertmacro appCommand "taskkill" $R0
    StrCpy $R1 0
    ${do}
      Sleep 500
      !insertmacro appIsOpen $R0
      ${if} $R0 != "0"
        ${exitDo}
      ${endif}
      IntOp $R1 $R1 + 1
      ${if} $R1 == 8
        !insertmacro appCommand "taskkill /f" $R0
      ${elseif} $R1 == 16
        MessageBox MB_RETRYCANCEL|MB_ICONEXCLAMATION "$(appCannotBeClosed)" /SD IDCANCEL IDRETRY +2
        Quit
        StrCpy $R1 0
      ${endif}
    ${loop}
  ${endif}
!macroend

!ifndef BUILD_UNINSTALLER
!include "FileFunc.nsh"
!include "WordFunc.nsh"

Var updateChosen   ; "1" once the user picked "update" on the first page
Var installedVersion
Var shopData       ; the signed-in user's data folder, also while the installer runs as administrator
Var updateRadio
Var otherRadio

; "Update" behaves like electron-builder's own --updated switch: the folder question is skipped, the
; running app is closed without another question and the existing shortcuts are kept.
!macroundef _isUpdated
!macro _isUpdated _a _b _t _f
  ${StdUtils.TestParameter} $R9 "updated"
  StrCmp $updateChosen "1" 0 +2
    StrCpy $R9 "true"
  StrCmp "$R9" "true" `${_t}` `${_f}`
!macroend

!macro customHeader
  LangString updTitle ${LANG_ARABIC} "البرنامج مثبّت على هذا الكمبيوتر"
  LangString updTitle ${LANG_ENGLISH} "The app is already installed on this computer"
  LangString updVersions ${LANG_ARABIC} "الإصدار المثبّت: $installedVersion     إصدار هذا الملف: ${VERSION}"
  LangString updVersions ${LANG_ENGLISH} "Installed version: $installedVersion     This file: ${VERSION}"
  LangString updNow ${LANG_ARABIC} "تحديث إلى الإصدار ${VERSION} (موصى به)"
  LangString updNow ${LANG_ENGLISH} "Update to version ${VERSION} (recommended)"
  LangString updRepair ${LANG_ARABIC} "إعادة تثبيت الإصدار ${VERSION} لإصلاحه"
  LangString updRepair ${LANG_ENGLISH} "Install version ${VERSION} again to repair it"
  LangString updOlder ${LANG_ARABIC} "الرجوع إلى الإصدار الأقدم ${VERSION} (غير موصى به)"
  LangString updOlder ${LANG_ENGLISH} "Go back to the older version ${VERSION} (not recommended)"
  LangString updNote ${LANG_ARABIC} "تبقى بياناتك وإعداداتك كما هي، وتُحفظ نسخة احتياطية منها أولاً. إذا كان البرنامج مفتوحاً فسيُغلق، لذلك أنهِ أي فاتورة قبل المتابعة."
  LangString updNote ${LANG_ENGLISH} "Your data and settings stay as they are, and a backup is saved first. If the app is open it will be closed, so finish any open sale before you continue."
  LangString updOther ${LANG_ARABIC} "خيارات أخرى (تغيير مجلد التثبيت أو المستخدمين)"
  LangString updOther ${LANG_ENGLISH} "Other options (change the folder or the users)"
  LangString updButton ${LANG_ARABIC} "تحديث"
  LangString updButton ${LANG_ENGLISH} "Update"
  LangString updBackupFailed ${LANG_ARABIC} "تعذّر حفظ نسخة احتياطية قبل فتح الإصدار الجديد. بياناتك لم تتغير. انسخ هذا المجلد بنفسك قبل فتح البرنامج:$\r$\n$shopData"
  LangString updBackupFailed ${LANG_ENGLISH} "The backup could not be saved. Your data has not changed. Copy this folder yourself before you open the app:$\r$\n$shopData"
!macroend

!macro customInit
  StrCpy $updateChosen "0"
  SetShellVarContext current
  StrCpy $shopData "$APPDATA\${PRODUCT_FILENAME}"
  ${if} $installMode == "all"
    SetShellVarContext all
  ${endif}
!macroend

!macro customWelcomePage
  Page custom updatePageShow updatePageLeave

  Function updatePageShow
    ; Running as administrator is a second copy of the installer: it takes the answer from the first
    ${if} ${UAC_IsInnerInstance}
      !insertmacro UAC_AsUser_GetGlobalVar $updateChosen
      !insertmacro UAC_AsUser_GetGlobalVar $shopData
      Abort
    ${endif}
    StrCpy $updateChosen "0"
    ${if} ${isUpdated}
      ; Started by the app's own update button. It closes itself; this waits for it, and ends it if it hangs.
      !insertmacro customCheckAppRunning
      Abort
    ${endif}
    ReadRegStr $installedVersion HKCU "${UNINSTALL_REGISTRY_KEY}" "DisplayVersion"
    ${if} $installedVersion == ""
      ReadRegStr $installedVersion HKLM "${UNINSTALL_REGISTRY_KEY}" "DisplayVersion"
    ${endif}
    ${if} $installedVersion == ""
      Abort
    ${endif}

    !insertmacro MUI_HEADER_TEXT "$(updTitle)" "$(updVersions)"
    nsDialogs::Create 1018
    Pop $0
    nsDialogs::SetRTL $(^RTL)
    ${VersionCompare} "${VERSION}" "$installedVersion" $1
    ${if} $1 == "0"
      StrCpy $2 "$(updRepair)"
    ${elseif} $1 == "2"
      StrCpy $2 "$(updOlder)"
    ${else}
      StrCpy $2 "$(updNow)"
    ${endif}
    ${NSD_CreateRadioButton} 0 8u 100% 14u "$2"
    Pop $updateRadio
    CreateFont $3 "$(^Font)" "$(^FontSize)" 700
    SendMessage $updateRadio ${WM_SETFONT} $3 1
    ${NSD_CreateLabel} 12u 26u 280u 34u "$(updNote)"
    Pop $0
    ${NSD_CreateRadioButton} 0 72u 100% 14u "$(updOther)"
    Pop $otherRadio
    ${NSD_OnClick} $updateRadio updatePageButton
    ${NSD_OnClick} $otherRadio updatePageButton
    ${NSD_Check} $updateRadio
    Push $updateRadio
    Call updatePageButton
    nsDialogs::Show
  FunctionEnd

  Function updatePageButton
    Pop $0
    GetDlgItem $1 $HWNDPARENT 1
    ${NSD_GetState} $updateRadio $0
    ${if} $0 == ${BST_CHECKED}
      SendMessage $1 ${WM_SETTEXT} 0 "STR:$(updButton)"
    ${else}
      SendMessage $1 ${WM_SETTEXT} 0 "STR:$(^NextBtn)"
    ${endif}
  FunctionEnd

  Function updatePageLeave
    ${NSD_GetState} $updateRadio $0
    ${if} $0 == ${BST_CHECKED}
      StrCpy $updateChosen "1"
    ${else}
      StrCpy $updateChosen "0"
    ${endif}
    ; Here and not only later: with an "all users" copy the rest runs as administrator, which skips it
    !insertmacro customCheckAppRunning
  FunctionEnd
!macroend

; The app's own update button starts this file with "--updated --force-run" (updater.js): it shows only the
; progress, and nobody has to press "Finish" for the new version to open.
!macro customFinishPage
  Function StartApp
    ${if} ${isUpdated}
      StrCpy $1 "--updated"
    ${else}
      StrCpy $1 ""
    ${endif}
    ${StdUtils.ExecShellAsUser} $0 "$launchLink" "open" "$1"
  FunctionEnd

  Function finishPagePre
    ${if} ${isForceRun}
      HideWindow
      Call StartApp
      Abort
    ${endif}
  FunctionEnd

  !define MUI_FINISHPAGE_RUN
  !define MUI_FINISHPAGE_RUN_FUNCTION "StartApp"
  !define MUI_PAGE_CUSTOMFUNCTION_PRE finishPagePre
  !insertmacro MUI_PAGE_FINISH
!macroend

; An update stays where the app is: for this user, or for everyone (Windows then asks for permission).
; Only a PC that has both copies still gets the question.
!macro customInstallMode
  ${if} $installedVersion == ""
    ; Nothing to update, so that page was skipped and this one is the first: there is no way back
    GetDlgItem $0 $HWNDPARENT 3
    EnableWindow $0 0
  ${endif}
  ${if} ${isUpdated}
    ${if} $hasPerMachineInstallation == "1"
    ${andIf} $hasPerUserInstallation == "0"
      StrCpy $isForceMachineInstall "1"
    ${elseif} $hasPerUserInstallation == "1"
    ${andIf} $hasPerMachineInstallation == "0"
      StrCpy $isForceCurrentInstall "1"
    ${endif}
  ${endif}
!macroend
!endif

!macro customInstall
  ; The app is closed here and the new version has not opened the database yet, so this copy is
  ; exactly what the old version left
  ${if} ${FileExists} "$shopData\local_database.sqlite"
    ${GetTime} "" "L" $0 $1 $2 $3 $4 $5 $6
    IntFmt $4 "%02d" $4
    StrCpy $R7 "$shopData\backups\before-${VERSION}-$2$1$0-$4$5$6"
    CreateDirectory "$R7"
    CopyFiles /SILENT "$shopData\local_database.sqlite*" "$R7"
    ${ifNot} ${FileExists} "$R7\local_database.sqlite"
      MessageBox MB_OK|MB_ICONEXCLAMATION "$(updBackupFailed)" /SD IDOK
    ${endif}
  ${endif}

  ; Allow phones on the shop Wi-Fi to reach the companion port (38492). Needs admin, so it only
  ; takes effect for "all users" installs; per-user installs get Windows' own prompt instead.
  nsExec::Exec 'netsh advfirewall firewall delete rule name="${PRODUCT_NAME}"'
  Pop $0
  nsExec::Exec 'netsh advfirewall firewall add rule name="${PRODUCT_NAME}" dir=in action=allow program="$INSTDIR\${APP_EXECUTABLE_FILENAME}" enable=yes profile=private,domain protocol=TCP localport=38492'
  Pop $0
!macroend

!macro customUnInstall
  nsExec::Exec 'netsh advfirewall firewall delete rule name="${PRODUCT_NAME}"'
  Pop $0
!macroend
