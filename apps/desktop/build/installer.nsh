; Harbor custom NSIS installer hooks

!macro customInstall
  ; Write install location to registry so other tools can find it
  WriteRegStr HKCU "Software\Harbor" "InstallDir" "$INSTDIR"
  WriteRegStr HKCU "Software\Harbor" "Version"    "${VERSION}"
!macroend

!macro customUnInstall
  DeleteRegKey HKCU "Software\Harbor"
!macroend
