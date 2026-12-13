/**
 * ProBloom Electron Preload Script
 * Exposes safe IPC methods for printer detection and silent printing.
 */
const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('electronAPI', {
    getPrinters: () => ipcRenderer.invoke('get-printers'),
    printSilent: (options) => ipcRenderer.invoke('print-silent', options),
    fixFocus: () => ipcRenderer.invoke('fix-window-focus'),
    isElectron: true,
});
