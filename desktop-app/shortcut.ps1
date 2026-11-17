$WshShell = New-Object -comObject WScript.Shell
$Shortcut = $WshShell.CreateShortcut("C:\Users\User\OneDrive\Desktop\Amjaad Sales System.lnk")
$Shortcut.TargetPath = "C:\Users\User\OneDrive\Desktop\amjaad-libya-shop-system\desktop-app\dist2\Amjaad Sales System-win32-x64\Amjaad Sales System.exe"
$Shortcut.Save()
Invoke-Item "C:\Users\User\OneDrive\Desktop\amjaad-libya-shop-system\desktop-app\dist2\Amjaad Sales System-win32-x64"
