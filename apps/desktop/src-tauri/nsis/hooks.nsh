; ============================================================================
; 歌匣 · Canto — NSIS Legacy FireflyStage Silent Cleanup Hook
; ----------------------------------------------------------------------------
; When existing v0.4.x / v0.5.x users upgrade to Canto (productName = "Canto"),
; this hook detects the legacy `FireflyStage` installation (perMachine HKLM or
; perUser HKCU) and silently removes the old executable, shortcuts, and old
; Uninstall entry so Windows never shows duplicate "FireflyStage" + "Canto"
; apps side by side.
;
; DATA SAFETY GUARANTEE:
; Tauri's NSIS uninstaller NEVER deletes `%LOCALAPPDATA%` user data during `/S`
; silent uninstall unless `/DELETE_APP_DATA` is explicitly passed. All user
; playlists, rules, blacklists, OBS layouts, and login cookies stored under
; `%LOCALAPPDATA%\io.github.Morphling0717.FireflyStage` remain 100% intact.
; ============================================================================

!macro NSIS_HOOK_PREINSTALL
  Push $0
  Push $1

  ; 1. Check perMachine (HKLM) legacy FireflyStage installation first
  ReadRegStr $0 HKLM "Software\Microsoft\Windows\CurrentVersion\Uninstall\FireflyStage" "InstallLocation"
  StrCmp $0 "" 0 _canto_have_legacy_dir

  ; 2. Fallback to perUser (HKCU) legacy FireflyStage installation
  ReadRegStr $0 HKCU "Software\Microsoft\Windows\CurrentVersion\Uninstall\FireflyStage" "InstallLocation"
  StrCmp $0 "" _canto_cleanup_stray_links 0

_canto_have_legacy_dir:
  ; Safety guard: never run against our own target install directory
  StrCmp $0 "$INSTDIR" _canto_cleanup_stray_links 0

  IfFileExists "$0\uninstall.exe" 0 _canto_cleanup_stray_links
    DetailPrint "检测到旧版 萤幕 FireflyStage，正在无缝迁移并清理旧程序目录（完整保留本地歌单与配置）..."
    ; `_?=$0` ensures ExecWait blocks synchronously until legacy uninstall completes
    ; and does NOT pass /DELETE_APP_DATA so local user data is 100% preserved.
    ExecWait '"$0\uninstall.exe" /S _?=$0' $1
    Delete "$0\uninstall.exe"
    RMDir "$0"

_canto_cleanup_stray_links:
  ; Remove any stray legacy shortcuts in Desktop / Start Menu (no-op if absent)
  Delete "$DESKTOP\FireflyStage.lnk"
  Delete "$SMPROGRAMS\FireflyStage.lnk"
  Delete "$SMPROGRAMS\FireflyStage\FireflyStage.lnk"
  RMDir "$SMPROGRAMS\FireflyStage"

  Pop $1
  Pop $0
!macroend

; ============================================================================
; Windows Defender Firewall Private-Network Inbound Rule for LAN OBS & Mobile Remote
; Runs elevated (perMachine) during install and removes cleanly on uninstall.
; ============================================================================
!macro NSIS_HOOK_POSTINSTALL
  DetailPrint "正在配置 Windows 专用网络防火墙放行规则（用于局域网 OBS 与手机无线遥控）..."
  nsExec::ExecToLog 'netsh advfirewall firewall delete rule name="Canto LAN Remote"'
  nsExec::ExecToLog 'netsh advfirewall firewall add rule name="Canto LAN Remote" dir=in action=allow protocol=TCP localport=29580 profile=private'
  nsExec::ExecToLog 'netsh advfirewall firewall add rule name="Canto LAN Remote" dir=in action=allow protocol=UDP localport=29581 profile=private'
!macroend

!macro NSIS_HOOK_POSTUNINSTALL
  nsExec::ExecToLog 'netsh advfirewall firewall delete rule name="Canto LAN Remote"'
!macroend
