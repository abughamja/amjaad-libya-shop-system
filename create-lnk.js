const fs = require("fs");
const { execSync } = require("child_process");

const vbsContent = `
Set oWS = WScript.CreateObject("WScript.Shell")
sLinkFile = "C:\\Users\\User\\OneDrive\\Desktop\\Amjaad Sales System (Offline).lnk"
Set oLink = oWS.CreateShortcut(sLinkFile)
oLink.TargetPath = "C:\\Users\\User\\OneDrive\\Desktop\\amjaad-libya-shop-system\\desktop-app\\dist\\Amjaad Sales System-win32-x64\\Amjaad Sales System.exe"
oLink.WorkingDirectory = "C:\\Users\\User\\OneDrive\\Desktop\\amjaad-libya-shop-system\\desktop-app\\dist\\Amjaad Sales System-win32-x64"
oLink.Description = "Amjaad Sales System (100% Offline Mode)"
oLink.Save
`;

fs.writeFileSync("temp.vbs", vbsContent.trim());
try {
  execSync("cscript //nologo temp.vbs");
  console.log("Shortcut created successfully on Desktop!");
} finally {
  if (fs.existsSync("temp.vbs")) fs.unlinkSync("temp.vbs");
}
