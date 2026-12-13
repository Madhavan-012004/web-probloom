import React from 'react'
import ReactDOM from 'react-dom/client'
import App from './App.jsx'
import './index.css'
import './i18n.js'

// Electron Windows Focus recovery: prevent native dialogs (alert/confirm) from freezing keyboard input
if (typeof window !== 'undefined') {
  const origConfirm = window.confirm ? window.confirm.bind(window) : null;
  if (origConfirm) {
    window.confirm = function(...args) {
      const result = origConfirm(...args);
      setTimeout(() => {
        try { window.electronAPI?.fixFocus?.(); } catch (_) {}
        try { window.focus(); } catch (_) {}
      }, 50);
      return result;
    };
  }

  const origAlert = window.alert ? window.alert.bind(window) : null;
  if (origAlert) {
    window.alert = function(...args) {
      origAlert(...args);
      setTimeout(() => {
        try { window.electronAPI?.fixFocus?.(); } catch (_) {}
        try { window.focus(); } catch (_) {}
      }, 50);
    };
  }

  // Restore focus if window was clicked anywhere on an input
  window.addEventListener('mousedown', () => {
    if (document.activeElement && (document.activeElement.tagName === 'INPUT' || document.activeElement.tagName === 'TEXTAREA')) {
      try { window.electronAPI?.fixFocus?.(); } catch (_) {}
    }
  }, { passive: true });
}

ReactDOM.createRoot(document.getElementById('root')).render(
  <React.StrictMode>
    <App />
  </React.StrictMode>
)
