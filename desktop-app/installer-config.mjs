// electron-builder settings of the Windows installer, shared by build-installer.mjs and
// scripts/installer-update-test.mjs so that the test runs the installer the shop gets.
import path from "node:path";
import { fileURLToPath } from "node:url";

const here = path.dirname(fileURLToPath(import.meta.url));

export function installerConfig({ appId, productName, version, outDir }) {
  return {
    appId,
    productName,
    copyright: "Amjaad",
    directories: { output: outDir },
    win: { target: [{ target: "nsis", arch: ["x64"] }], icon: path.join(here, "icon.ico"), signAndEditExecutable: false },
    nsis: {
      oneClick: false,
      perMachine: false,
      allowElevation: true,
      allowToChangeInstallationDirectory: true,
      createDesktopShortcut: "always",
      createStartMenuShortcut: true,
      shortcutName: productName,
      menuCategory: false,
      runAfterFinish: true,
      deleteAppDataOnUninstall: false,
      installerIcon: path.join(here, "icon.ico"),
      uninstallerIcon: path.join(here, "icon.ico"),
      installerLanguages: ["ar_SA", "en_US"],
      language: "1025",
      include: path.join(here, "installer.nsh"),
      artifactName: `${productName.replaceAll(" ", "-")}-Setup-\${version}.\${ext}`,
    },
    extraMetadata: { version },
  };
}
