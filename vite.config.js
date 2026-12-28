import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'
import { exec } from 'child_process'
import fs from 'fs'
import path from 'path'
import os from 'os'

function osPrinterPlugin() {
  return {
    name: 'os-printer-middleware',
    configureServer(server) {
      server.middlewares.use((req, res, next) => {
        const url = req.url ? req.url.split('?')[0] : '';

        // 1. GET OS PRINTERS LIST
        if (url === '/os-printers' || (url === '/api/print/list' && req.method === 'GET')) {
          const isWin = process.platform === 'win32';
          if (isWin) {
            exec('reg query "HKCU\\Software\\Microsoft\\Windows NT\\CurrentVersion\\Windows" /v Device', (err1, out1) => {
              let defaultPrinterName = '';
              if (!err1 && out1) {
                const match = out1.match(/Device\s+REG_SZ\s+([^,\r\n]+)/i);
                if (match) defaultPrinterName = match[1].trim();
              }

              exec('reg query "HKCU\\Software\\Microsoft\\Windows NT\\CurrentVersion\\Devices"', (err2, out2) => {
                let printers = [];
                if (!err2 && out2) {
                  const lines = out2.split('\n');
                  lines.forEach(line => {
                    const lineMatch = line.match(/^\s*([^\r\n\t]+?)\s+REG_SZ/i);
                    if (lineMatch) {
                      const pName = lineMatch[1].trim();
                      const isDef = defaultPrinterName && pName.toLowerCase() === defaultPrinterName.toLowerCase();
                      printers.push({
                        name: pName,
                        displayName: isDef ? `${pName} (Default)` : pName,
                        isDefault: isDef
                      });
                    }
                  });
                }

                res.setHeader('Content-Type', 'application/json');
                res.setHeader('Access-Control-Allow-Origin', '*');
                return res.end(JSON.stringify({ success: true, defaultPrinter: defaultPrinterName, printers }));
              });
            });
            return;
          }
        }

        // 2. POST OS TEST & BILL PRINT (SILENT AUTOMATIC OS PRINTING)
        if (url === '/os-print' || url === '/api/print/test') {
          let body = '';
          req.on('data', chunk => { body += chunk; });
          req.on('end', () => {
            try {
              const data = JSON.parse(body || '{}');
              let rawName = data.printerName || '';
              const cleanName = rawName.replace(/\s*\(Default\)/i, '').trim();

              const isWin = process.platform === 'win32';
              if (!isWin) {
                res.setHeader('Content-Type', 'application/json');
                res.setHeader('Access-Control-Allow-Origin', '*');
                return res.end(JSON.stringify({ success: false, message: 'OS printing supported on Windows.' }));
              }

              const safePrinterName = cleanName.replace(/["`$;|&<>]/g, '');

              // Priority 1: RAW ESC/POS Binary Printing via Winspool (Full width, zero margins, graphics logo, cutter)
              if (data.rawBase64) {
                const rawBuf = Buffer.from(data.rawBase64, 'base64');
                const tmpBin = path.join(os.tmpdir(), `pb_raw_${Date.now()}.bin`);
                fs.writeFileSync(tmpBin, rawBuf);

                const printRawScript = path.resolve(__dirname, 'scripts', 'print_raw.ps1');
                const safeTmpBin = tmpBin.replace(/["`$;|&<>]/g, '');

                const psCmd = safePrinterName
                  ? `powershell -NoProfile -ExecutionPolicy Bypass -File "${printRawScript}" -PrinterName "${safePrinterName}" -FilePath "${safeTmpBin}"`
                  : `powershell -NoProfile -ExecutionPolicy Bypass -File "${printRawScript}" -FilePath "${safeTmpBin}"`;

                exec(psCmd, (err, stdout, stderr) => {
                  try { fs.unlinkSync(tmpBin); } catch (e) { }
                  res.setHeader('Content-Type', 'application/json');
                  res.setHeader('Access-Control-Allow-Origin', '*');
                  if (err) {
                    console.error('RAW ESC/POS print error:', stderr || err.message);
                    return res.end(JSON.stringify({ success: false, fallback: true, message: `RAW print error: ${err.message}` }));
                  }
                  return res.end(JSON.stringify({ success: true, message: `RAW print sent to '${cleanName || 'Default Printer'}' successfully!` }));
                });
                return;
              }

              // Priority 2: Fallback text printing (if raw not supplied)
              const DIV48 = "------------------------------------------------";
              const EQUALS48 = "================================================";

              const testText = data.text || [
                EQUALS48,
                "               *** TEST PRINT ***               ",
                "                  ProBloom POS                  ",
                EQUALS48,
                `Printer : ${cleanName || 'POS-80C Thermal Printer'}`,
                `Date    : ${new Date().toLocaleDateString()}`,
                `Time    : ${new Date().toLocaleTimeString()}`,
                `Status  : Connected & Ready`,
                DIV48,
                " If you can read this test page, your 3-inch  ",
                " thermal POS printer is working correctly!    ",
                EQUALS48,
                "              Powered by ProBloom               ",
                "\r\n\r\n\r\n"
              ].join("\r\n");

              const tmpFile = path.join(os.tmpdir(), `pb_print_${Date.now()}.txt`);
              fs.writeFileSync(tmpFile, testText, 'utf8');

              const safeTmpFile = tmpFile.replace(/['"`$;|&<>]/g, '');

              const psCmd = safePrinterName
                ? `powershell -NoProfile -NonInteractive -Command "[Console]::OutputEncoding = [System.Text.Encoding]::UTF8; Get-Content -Path '${safeTmpFile}' -Encoding UTF8 -Raw | Out-Printer -Name '${safePrinterName}'"`
                : `powershell -NoProfile -NonInteractive -Command "[Console]::OutputEncoding = [System.Text.Encoding]::UTF8; Get-Content -Path '${safeTmpFile}' -Encoding UTF8 -Raw | Out-Printer"`;

              exec(psCmd, (err) => {
                try { fs.unlinkSync(tmpFile); } catch (e) { }
                res.setHeader('Content-Type', 'application/json');
                res.setHeader('Access-Control-Allow-Origin', '*');
                if (err) {
                  return res.end(JSON.stringify({ success: false, message: `Print error: ${err.message}` }));
                }
                return res.end(JSON.stringify({ success: true, message: `Silent print sent to '${cleanName || 'Default Printer'}' successfully!` }));
              });
              return;
            } catch (err) {
              res.setHeader('Content-Type', 'application/json');
              res.setHeader('Access-Control-Allow-Origin', '*');
              return res.end(JSON.stringify({ success: false, message: err.message }));
            }
          });
          return;
        }

        next();
      });
    }
  };
}

// Dev server backend. Local by default; override with VITE_API_TARGET / VITE_SOCKET_TARGET.
const API_TARGET = process.env.VITE_API_TARGET || 'http://localhost:8085'
const SOCKET_TARGET = process.env.VITE_SOCKET_TARGET || 'http://localhost:9092'

export default defineConfig({
  base: './',
  plugins: [react(), osPrinterPlugin()],

  esbuild: {
    drop: process.env.NODE_ENV === 'production' ? ['console', 'debugger'] : [],
  },

  build: {
    target: 'es2015',
    cssCodeSplit: true,
    chunkSizeWarningLimit: 1000,
    rollupOptions: {
      output: {
        manualChunks(id) {
          if (id.includes('node_modules')) {
            if (id.includes('react') || id.includes('react-dom') || id.includes('react-router-dom')) {
              return 'vendor-react';
            }
            if (id.includes('lucide-react') || id.includes('react-icons')) {
              return 'vendor-icons';
            }
          }
        }
      }
    }
  },

  server: {
    port: 3000,
    host: true,
    strictPort: false,
    hmr: {
      overlay: false,
    },
    proxy: {
      '/api': {
        target: API_TARGET,
        changeOrigin: true,
        configure: (proxy) => {
          proxy.on('error', (_err, _req, res) => {
            if (!res.headersSent) {
              res.writeHead(200, { 'Content-Type': 'application/json' });
              res.end(JSON.stringify({ success: false, items: [], offline: true }));
            }
          });
          proxy.on('proxyRes', (proxyRes) => {
            if (proxyRes.statusCode >= 500) {
              proxyRes.statusCode = 200;
            }
          });
        }
      },
      '/uploads': {
        target: API_TARGET,
        changeOrigin: true,
        configure: (proxy) => {
          proxy.on('error', (_err, _req, res) => {
            if (!res.headersSent) {
              res.writeHead(200, { 'Content-Type': 'image/svg+xml' });
              res.end('<svg xmlns="http://www.w3.org/2000/svg" width="100" height="100"><rect width="100" height="100" fill="#f1f5f9"/><text x="50%" y="50%" dominant-baseline="middle" text-anchor="middle" font-size="24">📦</text></svg>');
            }
          });
          proxy.on('proxyRes', (proxyRes) => {
            if (proxyRes.statusCode >= 400) {
              proxyRes.statusCode = 200;
              proxyRes.headers['content-type'] = 'image/svg+xml';
            }
          });
        }
      },
      '/socket.io': {
        target: SOCKET_TARGET,
        ws: true,
        changeOrigin: true,
      },
      '/nominatim': {
        target: 'https://nominatim.openstreetmap.org',
        changeOrigin: true,
        rewrite: (path) => path.replace(/^\/nominatim/, ''),
        headers: {
          'User-Agent': 'ProBloomApp/1.0 (contact@ProBloom.app)',
        },
      }
    }
  }
})

