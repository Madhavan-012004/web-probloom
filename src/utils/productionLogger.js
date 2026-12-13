/**
 * ProBloom Production Diagnostic Logger
 * Safe, structured, privacy-preserving operational logger for low-resource Android POS devices.
 * Automatically retains the last 200 operational & diagnostic log entries in LocalStorage.
 */

const LOG_STORAGE_KEY = 'km_probloom_diagnostic_logs';
const MAX_LOG_ENTRIES = 200;

// Internal memory buffer
let logBuffer = null;

function loadLogBuffer() {
    if (logBuffer) return logBuffer;
    try {
        const raw = localStorage.getItem(LOG_STORAGE_KEY);
        logBuffer = raw ? JSON.parse(raw) : [];
    } catch (_) {
        logBuffer = [];
    }
    return logBuffer;
}

function saveLogBuffer() {
    try {
        if (logBuffer && logBuffer.length > MAX_LOG_ENTRIES) {
            logBuffer = logBuffer.slice(logBuffer.length - MAX_LOG_ENTRIES);
        }
        localStorage.setItem(LOG_STORAGE_KEY, JSON.stringify(logBuffer || []));
    } catch (e) {
        console.warn('[Logger] Log storage full, pruning oldest 50 entries...');
        try {
            if (logBuffer) {
                logBuffer = logBuffer.slice(50);
                localStorage.setItem(LOG_STORAGE_KEY, JSON.stringify(logBuffer));
            }
        } catch (_) { }
    }
}

/**
 * Sanitize metadata objects to remove passwords, tokens, credentials, or sensitive customer details.
 */
function sanitizeMeta(meta) {
    if (!meta || typeof meta !== 'object') return meta;
    try {
        const clean = { ...meta };
        const sensitiveKeys = ['password', 'token', 'authorization', 'secret', 'bearer', 'cvv', 'card', 'pin'];
        Object.keys(clean).forEach(k => {
            const lower = k.toLowerCase();
            if (sensitiveKeys.some(sk => lower.includes(sk))) {
                clean[k] = '[REDACTED]';
            }
        });
        return clean;
    } catch (_) {
        return meta;
    }
}

export const logger = {
    /**
     * Log an operational event.
     * @param {string} category - e.g. 'STARTUP', 'SYNC', 'PRODUCT', 'MEMORY', 'NETWORK', 'DB', 'ERROR'
     * @param {string} message - Human-readable operational description
     * @param {Object} [meta] - Non-sensitive metadata (duration, count, status code, error type)
     */
    logEvent(category, message, meta = {}) {
        const timestamp = new Date().toISOString();
        const entry = {
            ts: timestamp,
            cat: category,
            msg: message,
            meta: sanitizeMeta(meta)
        };

        const buffer = loadLogBuffer();
        buffer.push(entry);
        saveLogBuffer();

        // Print to standard browser console with category tag
        console.log(`[ProBloom][${category}] ${message}`, meta || '');
    },

    /**
     * Log an exception or error.
     */
    logError(category, message, error = null, meta = {}) {
        const timestamp = new Date().toISOString();
        const entry = {
            ts: timestamp,
            cat: category,
            msg: message,
            errName: error?.name || undefined,
            errMessage: error?.message || (typeof error === 'string' ? error : undefined),
            stack: error?.stack ? String(error.stack).slice(0, 300) : undefined,
            meta: sanitizeMeta(meta)
        };

        const buffer = loadLogBuffer();
        buffer.push(entry);
        saveLogBuffer();

        console.error(`[ProBloom][${category}][ERROR] ${message}`, error, meta);
    },

    /**
     * Retrieve all logged operational entries for physical POS device troubleshooting.
     */
    getLogs() {
        return loadLogBuffer();
    },

    /**
     * Export formatted logs string for export or screen display.
     */
    exportLogsText() {
        const logs = loadLogBuffer();
        return logs.map(l => `[${l.ts}] [${l.cat}] ${l.msg} ${l.errMessage ? 'ERROR: ' + l.errMessage : ''} ${l.meta ? JSON.stringify(l.meta) : ''}`).join('\n');
    },

    /**
     * Clear all diagnostic logs.
     */
    clearLogs() {
        logBuffer = [];
        try {
            localStorage.removeItem(LOG_STORAGE_KEY);
        } catch (_) { }
    }
};

// Expose logger on window for physical POS console / ADB logcat inspection
if (typeof window !== 'undefined') {
    window.ProBloomLogger = logger;
}

export default logger;
