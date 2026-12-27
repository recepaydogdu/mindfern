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

; Programın dosyasını kullanan var mı? $0 = 0: yok, 234: var. Oturum açık kalır ($4), işi biten kapatır.
!macro MindfernUsers
  StrCpy $0 0
  !insertmacro RestartManager_StartSession $4
  ${If} $4 != ""
    !insertmacro RestartManager_RegisterFile $4 "$INSTDIR\${MAINBINARYNAME}.exe"
    ${If} $0 = 0
      System::Call 'RSTRTMGR::RmGetList(p r4, *i .r1, *i 0 .r2, p 0, *i .r3) i .r0'
    ${Else}
      StrCpy $0 0
    ${EndIf}
  ${EndIf}
!macroend

; Mindfern kaydettirilir, kapatılır ve dosyasının boşa çıkması beklenir. Tauri'nin kendi adımı dosyayı kullanan
; herkesi kapatmaya çalışır, biri kapanmazsa kurulumu bırakır. ARM işlemcili Windows'ta programı çeviren sistem
; hizmeti (XtaCache) de dosyayı tutar; onu kapatmaya izin yoktur, Windows o yüzden Mindfern'i de kapatmaz (350)
; ya da kapatıp hata verir (351). Oysa Mindfern kapanınca hizmet dosyayı bir saniyede kendisi bırakır. Buradan
; sonra o adım kimseyi bulmaz; bulursa eskisi gibi kendisi sorar.
!macro MindfernClosed
  !insertmacro MindfernUsers
  ${If} $0 = 234
    ${IfNot} ${Silent}
    ${AndIf} $PassiveMode <> 1
      nsis_tauri_utils::StrReplace "$(appRunningOkKill)" "{{product_name}}" "${PRODUCTNAME}"
      Pop $5
      ${If} ${Cmd} `MessageBox MB_OKCANCEL "$5" IDCANCEL`
        !insertmacro RestartManager_EndSession $4
        nsis_tauri_utils::StrReplace "$(appRunning)" "{{product_name}}" "${PRODUCTNAME}"
        Pop $5
        Abort "$5"
      ${EndIf}
    ${EndIf}
    ; Pencere sorusu beklerken de yazılabilir; o yüzden kayıt Tamam'dan sonra sorulur.
    !insertmacro MindfernSaved
    ; RmNoShutdown: hizmete dokunulmaz. Sonuca bakılmaz, önemli olan dosyanın boşa çıkmasıdır.
    System::Call 'RSTRTMGR::RmAddFilter(p r4, p 0, p 0, w "XtaCache", i 2)'
    System::Call 'RSTRTMGR::RmShutdown(p r4, i ${RmForceShutdown}, p 0) i .r0'
    !insertmacro RestartManager_EndSession $4
    ${For} $6 1 20
      !insertmacro MindfernUsers
      !insertmacro RestartManager_EndSession $4
      ${If} $0 <> 234
        ${ExitFor}
      ${EndIf}
      Sleep 500
    ${Next}
  ${Else}
    !insertmacro RestartManager_EndSession $4
  ${EndIf}
!macroend

!macro NSIS_HOOK_PREINSTALL
  !insertmacro MindfernClosed
!macroend

!macro NSIS_HOOK_PREUNINSTALL
  !insertmacro MindfernClosed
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
