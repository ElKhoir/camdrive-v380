$ErrorActionPreference = 'Stop'
$startupDir = [Environment]::GetFolderPath('Startup')
$shortcutPath = Join-Path $startupDir 'CamDrive-24x7.lnk'
$targetCmd = 'C:\Users\ardia\Gemini-PC-Agent\camdrive\Start-CamDrive-24x7.cmd'

$wsh = New-Object -ComObject WScript.Shell
$sc = $wsh.CreateShortcut($shortcutPath)
$sc.TargetPath = $targetCmd
$sc.WorkingDirectory = 'C:\Users\ardia\Gemini-PC-Agent\camdrive'
$sc.WindowStyle = 7 # Minimized
$sc.Description = 'CamDrive V380 Pro 24/7 NVR + TeleDrive Cloud'
$sc.Save()

Write-Output "Berhasil! CamDrive-24x7 telah ditambahkan ke Windows Startup:"
Write-Output $shortcutPath
