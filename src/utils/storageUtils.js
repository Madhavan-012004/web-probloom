/**
 * Safe localStorage wrapper that prevents QuotaExceededError crashes
 * and auto-prunes expendable cache items when browser storage is full.
 */

// Expendable cache keys that can safely be removed to free up quota
const EXPENDABLE_STORAGE_KEYS = [
    'km_item_images_cache',
    'km_cached_inventory',
    'master_inventory_cache',
    'km_offline_history',
    'km_detected_printers',
    'km_paired_bt_devices',
    'km_cached_customers',
    'km_raw_logs'
];

/**
 * Free up storage by purging non-critical cached blobs.
 */
export function pruneStorageCaches() {
    try {
        console.warn('[Storage] Pruning expendable caches to free storage quota...');
        for (const k of EXPENDABLE_STORAGE_KEYS) {
            try { localStorage.removeItem(k); } catch (_) { }
        }

        // Clean up temporary POS tab state keys that are not active
        try {
            const activeTabId = localStorage.getItem('sm_pos_active_tab') || '1';
            for (let i = 0; i < localStorage.length; i++) {
                const key = localStorage.key(i);
                if (key && (key.startsWith('sm_pos_rows_tab_') && !key.includes(activeTabId))) {
                    localStorage.removeItem(key);
                }
            }
        } catch (_) { }
    } catch (e) {
        console.warn('[Storage] Error during storage cache pruning:', e);
    }
}

/**
 * Safely set an item in localStorage with automatic quota recovery and size optimization.
 * @param {string} key 
 * @param {any} value 
 * @returns {boolean} True if successfully stored, false otherwise
 */
export function safeSetItem(key, value) {
    if (typeof window === 'undefined' || !window.localStorage) return false;

    // Prune oversized base64 data URLs from user/settings objects to prevent multi-megabyte duplication
    let processedValue = value;
    if (typeof value === 'object' && value !== null) {
        if (key === 'km_user' || key === 'km_user_device_config' || key === 'km_printer_settings') {
            const clone = { ...value };
            // If logo / logoDataUrl / logoUrl is a massive base64 string (> 5KB), store single copy and avoid multi-megabyte bloating
            ['logo', 'logoUrl', 'logoDataUrl'].forEach(prop => {
                if (typeof clone[prop] === 'string' && clone[prop].startsWith('data:') && clone[prop].length > 5000) {
                    try { localStorage.setItem('km_custom_logo', clone[prop]); } catch (_) { }
                    clone[prop] = '/uploads/logo.png';
                }
            });
            processedValue = clone;
        }
    }

    const strValue = typeof processedValue === 'string' ? processedValue : JSON.stringify(processedValue);

    try {
        localStorage.setItem(key, strValue);
        return true;
    } catch (err) {
        // Check for QuotaExceededError
        const isQuotaError = 
            err.name === 'QuotaExceededError' ||
            err.name === 'NS_ERROR_DOM_QUOTA_REACHED' ||
            err.code === 22 ||
            err.code === 1014 ||
            err.number === -2147024882;

        if (isQuotaError) {
            console.warn(`[Storage] QuotaExceededError while setting "${key}". Attempting cleanup...`);
            pruneStorageCaches();

            // Retry saving
            try {
                localStorage.setItem(key, strValue);
                console.log(`[Storage] Successfully saved "${key}" after storage cleanup.`);
                return true;
            } catch (retryErr) {
                console.warn(`[Storage] Storage still full after pruning. Could not store "${key}". Updating in-memory state only.`);
                return false;
            }
        } else {
            console.warn(`[Storage] Could not set item "${key}":`, err);
            return false;
        }
    }
}

/**
 * Safely parse and retrieve an item from localStorage
 * @param {string} key 
 * @param {any} fallback 
 * @returns {any}
 */
export function safeGetItem(key, fallback = null) {
    if (typeof window === 'undefined' || !window.localStorage) return fallback;
    try {
        const item = localStorage.getItem(key);
        if (item === null || item === undefined) return fallback;
        try {
            return JSON.parse(item);
        } catch (_) {
            return item;
        }
    } catch (e) {
        console.warn(`[Storage] Error reading "${key}":`, e);
        return fallback;
    }
}

/**
 * Self-healing routine to detect and sanitize any pre-existing multi-megabyte keys
 * (e.g. repeated base64 logo strings inside km_user or km_user_device_config).
 */
export function cleanOversizedStorage() {
    if (typeof window === 'undefined' || !window.localStorage) return;
    try {
        const rawUser = localStorage.getItem('km_user');
        if (rawUser && rawUser.length > 30000) {
            try {
                const u = JSON.parse(rawUser);
                let changed = false;
                ['logo', 'logoUrl', 'logoDataUrl'].forEach(prop => {
                    if (typeof u[prop] === 'string' && u[prop].startsWith('data:') && u[prop].length > 5000) {
                        try { localStorage.setItem('km_custom_logo', u[prop]); } catch (_) { }
                        u[prop] = '/uploads/logo.png';
                        changed = true;
                    }
                });
                if (changed) {
                    localStorage.setItem('km_user', JSON.stringify(u));
                    console.log('[Storage] Cleaned oversized logo strings from km_user.');
                }
            } catch (_) { }
        }

        const rawConfig = localStorage.getItem('km_user_device_config');
        if (rawConfig && rawConfig.length > 30000) {
            try {
                const c = JSON.parse(rawConfig);
                let changed = false;
                ['logo', 'logoUrl', 'logoDataUrl'].forEach(prop => {
                    if (typeof c[prop] === 'string' && c[prop].startsWith('data:') && c[prop].length > 5000) {
                        c[prop] = '/uploads/logo.png';
                        changed = true;
                    }
                });
                if (changed) {
                    localStorage.setItem('km_user_device_config', JSON.stringify(c));
                }
            } catch (_) { }
        }
    } catch (_) { }
}

// Auto-run once on bundle load
try { cleanOversizedStorage(); } catch (_) { }
