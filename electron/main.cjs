/**
 * ProBloom — Electron Main Process (Cloud API Desktop Client)
 */

'use strict';

const { app, BrowserWindow, dialog, ipcMain } = require('electron');
const path = require('path');
const fs = require('fs');
const os = require('os');
const { execFile } = require('child_process');

const isDev = !app.isPackaged;
if (process.platform === 'win32') {
  app.setAppUserModelId('com.probloom.pos');
}
let splashWindow = null;
let mainWindow = null;

// Send raw ESC/POS binary directly to Windows Spooler (RAW datatype)
function printRawViaPowerShell(printerName, rawBase64) {
  return new Promise((resolve, reject) => {
    const tmpFile = path.join(os.tmpdir(), `probloom_raw_${Date.now()}_${Math.random().toString(36).substring(7)}.bin`);
    try {
      fs.writeFileSync(tmpFile, Buffer.from(rawBase64, 'base64'));
    } catch (writeErr) {
      return reject(writeErr);
    }

    const scriptPath = path.join(__dirname, 'print_raw.ps1');
    const psArgs = [
      '-NoProfile',
      '-ExecutionPolicy', 'Bypass',
      '-File', scriptPath,
      '-PrinterName', printerName || '',
      '-FilePath', tmpFile
    ];

    execFile('powershell.exe', psArgs, (err, stdout, stderr) => {
      try { if (fs.existsSync(tmpFile)) fs.unlinkSync(tmpFile); } catch (_) {}
      if (err) {
        return reject(new Error(`PowerShell print failed: ${stderr || err.message}`));
      }
      resolve({ success: true, message: stdout.trim() || `Printed raw bytes to ${printerName}` });
    });
  });
}

// Register IPC handlers for OS printer detection & silent printing
ipcMain.handle('get-printers', async () => {
  if (!mainWindow) return [];
  try {
    const raw = await mainWindow.webContents.getPrintersAsync();
    if (!Array.isArray(raw)) return [];
    return raw.map(p => ({
      name: p.name,
      displayName: p.isDefault ? `${p.name} (Default)` : p.name,
      isDefault: !!p.isDefault
    }));
  } catch (err) {
    console.error('Failed to fetch printers:', err);
    return [];
  }
});

ipcMain.handle('print-silent', async (event, options = {}) => {
  const { deviceName, html, rawBase64 } = options;
  if (!deviceName) return { success: false, message: 'No printer device name specified' };

  // 1. If rawBase64 ESC/POS bytes are provided, send directly to Windows Spooler
  if (rawBase64) {
    try {
      const rawResult = await printRawViaPowerShell(deviceName, rawBase64);
      return rawResult;
    } catch (rawErr) {
      console.warn('Electron RAW print failed, falling back to HTML:', rawErr);
      if (!html) return { success: false, message: rawErr.message };
    }
  }

  // 2. HTML print fallback
  return new Promise((resolve) => {
    let printWin = new BrowserWindow({
      show: false,
      webPreferences: { nodeIntegration: false, contextIsolation: true }
    });

    const contentHtml = html || `<html><body style="font-family:sans-serif;padding:20px;"><h3>ProBloom Test Page</h3><p>Printer: ${deviceName}</p></body></html>`;
    printWin.loadURL(`data:text/html;charset=utf-8,${encodeURIComponent(contentHtml)}`);

    printWin.webContents.once('did-finish-load', () => {
      printWin.webContents.print(
        {
          silent: true,
          deviceName: deviceName,
          printBackground: true,
          margins: { marginType: 'none' }
        },
        (success, failureReason) => {
          if (!printWin.isDestroyed()) printWin.close();
          if (success) {
            resolve({ success: true, message: `Printed successfully to ${deviceName}` });
          } else {
            resolve({ success: false, message: failureReason || `Failed to print to ${deviceName}` });
          }
        }
      );
    });
  });
});

// IPC Handler to recover window focus on Windows after native dialogs / route switches
ipcMain.handle('fix-window-focus', () => {
  const win = mainWindow || BrowserWindow.getFocusedWindow();
  if (win && !win.isDestroyed()) {
    try {
      if (process.platform === 'win32') {
        win.blur();
        win.focus();
      }
      if (win.webContents && !win.webContents.isDestroyed()) {
        win.webContents.focus();
      }
    } catch (err) {
      console.warn('Failed to fix window focus:', err);
    }
  }
  return true;
});

function createSplash() {
  splashWindow = new BrowserWindow({
    width: 520,
    height: 420,
    frame: false,
    transparent: true,
    alwaysOnTop: true,
    resizable: false,
    icon: path.join(__dirname, 'logo.ico'),
    webPreferences: { nodeIntegration: true, contextIsolation: false },
  });
  splashWindow.loadFile(path.join(__dirname, 'splash.html'));
  splashWindow.center();
}

function updateSplash(status, progress, stage, isError) {
  if (splashWindow && !splashWindow.isDestroyed()) {
    splashWindow.webContents.send('status-update', { status, progress, stage: stage || 'app', isError: !!isError });
  }
}

function openMainWindow() {
  updateSplash('Loading ProBloom…', 100, 'app');

  mainWindow = new BrowserWindow({
    width: 1280,
    height: 820,
    title: 'ProBloom',
    show: false,
    icon: path.join(__dirname, 'logo.ico'),
    webPreferences: {
      preload: path.join(__dirname, 'preload.cjs'),
      nodeIntegration: false,
      contextIsolation: true,
      backgroundThrottling: false,
    },
  });

  if (isDev) {
    mainWindow.loadURL('http://localhost:5173/login');
    mainWindow.webContents.openDevTools();
  } else {
    mainWindow.loadFile(path.join(__dirname, '../dist/index.html'), {
      hash: '/login',
    });
  }

  mainWindow.once('ready-to-show', () => {
    if (splashWindow && !splashWindow.isDestroyed()) {
      splashWindow.destroy();
      splashWindow = null;
    }
    mainWindow.show();
    mainWindow.maximize();
    mainWindow.focus();
  });

  mainWindow.on('closed', () => { mainWindow = null; });
}

app.whenReady().then(() => {
  try {
    createSplash();
    updateSplash('Connecting to Cloud Services…', 50, 'app');
    setTimeout(() => {
      openMainWindow();
    }, 600);
  } catch (err) {
    dialog.showErrorBox('ProBloom Startup Error', String(err));
    app.quit();
  }
});

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') app.quit();
});

