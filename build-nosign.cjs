// build-nosign.cjs — Custom Electron build script for Cloud API standalone desktop app
const builder = require("electron-builder");
const path = require("path");
const pkg = require("./package.json");

const config = {
    appId: pkg.build?.appId || "com.probloom.pos",
    productName: pkg.build?.productName || "ProBloom",
    npmRebuild: false,
    asar: true,
    compression: "store",
    extraMetadata: {
        dependencies: {}
    },
    files: [
        "dist/**/*",
        "electron/**/*",
        "package.json"
    ],
    extraResources: [
        {
            from: "build/icon.png",
            to: "app-icon.png"
        }
    ],
    directories: {
        output: path.join(__dirname, "dist-electron"),
        buildResources: path.join(__dirname, "build")
    },
    win: {
        target: [
            {
                target: "nsis",
                arch: ["x64"]
            },
            {
                target: "dir",
                arch: ["x64"]
            }
        ],
        icon: "build/icon.ico",
        forceCodeSigning: false,
        signtoolOptions: null,
        verifyUpdateCodeSignature: false
    },
    nsis: {
        oneClick: false,
        allowToChangeInstallationDirectory: true,
        createDesktopShortcut: true,
        createStartMenuShortcut: true,
        differentialPackage: false,
        installerIcon: "build/icon.ico",
        uninstallerIcon: "build/icon.ico",
        installerHeaderIcon: "build/icon.ico",
        artifactName: "ProBloom_Setup_${version}.${ext}"
    }
};

async function main() {
    console.log("\n🚀 Packaging ProBloom Desktop Application & Setup Installer (NSIS)...");
    await builder.build({
        projectDir: __dirname,
        targets: builder.Platform.WINDOWS.createTarget(["nsis", "dir"], builder.Arch.x64),
        config: config,
        publish: "never",
    });

    console.log("\n✅ Electron Cloud API Desktop Build Complete!");
    console.log("   📦 Windows Installer: dist-electron/ProBloom_Setup_" + pkg.version + ".exe");
    console.log("   📂 Unpacked Executable: dist-electron/win-unpacked/ProBloom.exe");
}

main().catch((err) => {
    console.error("\n❌ Build failed:", err.message || err);
    process.exit(1);
});
