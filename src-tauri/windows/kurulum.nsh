; Kurulum programına eklenenler. Notlar ve ayarlar buradan silinmez.

; Windows, "kaydedemedim" diyen programı otuz saniye sonra zorla kapatır ve son yazılan kaybolur. O yüzden önce
; Mindfern'e kaydedip kaydedemediği sorulur; kaydedemediyse uygulamaya dokunulmaz. Yanıt veremeyen (donmuş)
; pencere beklenmez, onu kapatmak aşağıdaki olağan adıma kalır.
!macro MindfernSaved
  StrCpy $3 0
  ${Do}
    ; Hızlı not penceresinin adı da aynıdır; hepsine sorulur.
    System::Call 'user32::FindWindowExW(p 0, p r3, w "Tauri Window", w "${PRODUCTNAME}") p .r0'
    ${If} $0 = 0
      ${ExitDo}
    ${EndIf}
    StrCpy $3 $0
    ; WM_QUERYENDSESSION, ENDSESSION_CLOSEAPP
    StrCpy $1 1
    System::Call 'user32::SendMessageTimeoutW(p r0, i 0x11, p 0, p 1, i 0, i 15000, *p .r1) p .r2'
    ${If} $2 <> 0
    ${AndIf} $1 = 0
      ; WM_ENDSESSION: vazgeçildi, açık kal.
      System::Call 'user32::SendMessageTimeoutW(p r0, i 0x16, p 0, p 1, i 0, i 5000, *p .r1) p .r2'
      ${If} ${Cmd} `MessageBox MB_RETRYCANCEL|MB_ICONEXCLAMATION|MB_SETFOREGROUND|MB_TOPMOST "$(notSaved)" /SD IDCANCEL IDCANCEL`
        SetErrorLevel 1
        Abort "$(notSaved)"
      ${EndIf}
      StrCpy $3 0
    ${EndIf}
  ${Loop}
!macroend

!macro NSIS_HOOK_PREINSTALL
  !insertmacro MindfernSaved
!macroend

!macro NSIS_HOOK_PREUNINSTALL
  !insertmacro MindfernSaved
!macroend

!macro NSIS_HOOK_POSTUNINSTALL
  ; Yenisi kurulurken eskisi de kaldırılır; o sırada kayıtlar yerinde kalır.
  ${If} $UpdateMode <> 1
    ; Bildirimin açtığı adres, bildirimdeki ad ve bilgisayarla açılma ayarı.
    DeleteRegKey HKCU "Software\Classes\mindfern-notice"
    DeleteRegKey HKCU "Software\Classes\AppUserModelId\${BUNDLEID}"
    DeleteRegValue HKCU "Software\Microsoft\Windows\CurrentVersion\Explorer\StartupApproved\Run" "Mindfern"
  ${EndIf}
!macroend
