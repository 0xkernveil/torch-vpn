; Never force-kill the app or the network helper to replace installed files.
!macro customCheckAppRunning
  !insertmacro IS_POWERSHELL_AVAILABLE
  torchCheckRunning:
    !insertmacro FIND_PROCESS "${APP_EXECUTABLE_FILENAME}" $R0
    ${if} $R0 == 0
      MessageBox MB_RETRYCANCEL|MB_ICONINFORMATION "Закройте Torch VPN через значок в трее → «Выйти из Torch VPN». В версии 0.1.0 закройте окно крестиком. Затем нажмите «Повторить»." /SD IDCANCEL IDRETRY torchCheckRunning
      SetErrorLevel 1
      Quit
    ${endif}
!macroend
