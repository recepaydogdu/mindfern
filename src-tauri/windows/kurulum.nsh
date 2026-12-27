; Kurulum programına eklenenler. Notlar ve ayarlar buradan silinmez.

!macro NSIS_HOOK_POSTUNINSTALL
  ; Yenisi kurulurken eskisi de kaldırılır; o sırada kayıtlar yerinde kalır.
  ${If} $UpdateMode <> 1
    ; Bildirimin açtığı adres, bildirimdeki ad ve bilgisayarla açılma ayarı.
    DeleteRegKey HKCU "Software\Classes\mindfern-notice"
    DeleteRegKey HKCU "Software\Classes\AppUserModelId\${BUNDLEID}"
    DeleteRegValue HKCU "Software\Microsoft\Windows\CurrentVersion\Explorer\StartupApproved\Run" "Mindfern"
  ${EndIf}
!macroend
