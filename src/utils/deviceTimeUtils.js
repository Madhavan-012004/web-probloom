/**
 * deviceTimeUtils.js — Centralized Device Clock Synchronization & Formatting Utility
 *
 * Ensures all POS order creation, UI displays, and thermal printer receipts
 * automatically synchronize with the local device system clock.
 */

const INDIAN_TIMEZONE = 'Asia/Kolkata';
const BILL_TIME_STORAGE_KEY = 'km_bill_timestamps';

/**
 * Save exact local device timestamp for a bill so reprints from Orders page always match live bill time.
 */
export function saveLocalBillTimestamp(billKey, timestampMs) {
    if (!billKey || !timestampMs) return;
    try {
        const raw = localStorage.getItem(BILL_TIME_STORAGE_KEY);
        const map = raw ? JSON.parse(raw) : {};
        map[String(billKey)] = Number(timestampMs);
        const keys = Object.keys(map);
        if (keys.length > 500) {
            keys.slice(0, keys.length - 500).forEach(k => delete map[k]);
        }
        localStorage.setItem(BILL_TIME_STORAGE_KEY, JSON.stringify(map));
    } catch (_) { }
}

/**
 * Retrieve saved local device timestamp for an order if available.
 */
export function getLocalBillTimestamp(order) {
    if (!order || typeof order !== 'object') return null;
    try {
        const raw = localStorage.getItem(BILL_TIME_STORAGE_KEY);
        if (!raw) return null;
        const map = JSON.parse(raw);
        const candidates = [order._id, order.id, order.orderNumber, order.billNumber];
        if (order.notes && typeof order.notes === 'string') {
            const m = order.notes.match(/\|\|BILLNO:(.*?)\|\|/);
            if (m && m[1]) candidates.push(m[1].trim());
        }
        for (const key of candidates) {
            if (key && map[String(key)]) return map[String(key)];
        }
    } catch (_) { }
    return null;
}

/**
 * Returns current POS device timestamp metadata (local system clock, ISO string, and timezone)
 * to be stamped directly onto every new order payload created on this POS device.
 */
export function getDeviceTimestampPayload(customDate = null) {
    const now = new Date();
    let target = now;
    if (customDate && typeof customDate === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(customDate.trim())) {
        const [y, m, d] = customDate.trim().split('-').map(Number);
        target = new Date(y, m - 1, d, now.getHours(), now.getMinutes(), now.getSeconds(), now.getMilliseconds());
    } else if (customDate instanceof Date && !isNaN(customDate.getTime())) {
        target = customDate;
    }
    const isoStr = target.toISOString();
    let tz = 'Asia/Kolkata';
    try {
        tz = Intl.DateTimeFormat().resolvedOptions().timeZone || 'Asia/Kolkata';
    } catch (_) { }

    const dateOnlyStr = customDate && typeof customDate === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(customDate.trim())
        ? customDate.trim()
        : `${target.getFullYear()}-${String(target.getMonth() + 1).padStart(2, '0')}-${String(target.getDate()).padStart(2, '0')}`;

    return {
        createdAt: isoStr,
        deviceDateTime: isoStr,
        deviceTimestamp: target.getTime(),
        deviceTimezone: tz,
        billDate: dateOnlyStr,
        orderDate: dateOnlyStr,
    };
}

/**
 * Safely parse any date input (ISO string, timestamp, Date object, order object, or null)
 * into a valid Date object.
 */
export function getDeviceDate(dateInput) {
    if (!dateInput) return new Date();

    if (dateInput instanceof Date) {
        return isNaN(dateInput.getTime()) ? new Date() : dateInput;
    }

    // If an object is passed (e.g. order object), extract candidate date/time fields
    if (typeof dateInput === 'object' && dateInput !== null) {
        const savedLocalTs = getLocalBillTimestamp(dateInput);
        if (savedLocalTs) {
            const dLocal = new Date(savedLocalTs);
            if (!isNaN(dLocal.getTime())) return dLocal;
        }

        let noteBillDate = null;
        if (dateInput.notes && typeof dateInput.notes === 'string') {
            const m = dateInput.notes.match(/\|\|BILLDATE:(.*?)\|\|/);
            if (m && m[1]) noteBillDate = m[1].trim();
        }

        const chosenDate = dateInput.billDate || noteBillDate || dateInput.orderDate;
        if (chosenDate && /^\d{4}-\d{2}-\d{2}$/.test(String(chosenDate).trim())) {
            const [y, mo, d] = String(chosenDate).trim().split('-').map(Number);
            const timeSource = dateInput.deviceTimestamp || dateInput.deviceDateTime || dateInput.createdAt || dateInput.timestamp;
            let hrs = 12, mins = 0, secs = 0;
            if (timeSource) {
                const timeObj = getDeviceDate(timeSource);
                if (!isNaN(timeObj.getTime())) {
                    hrs = timeObj.getHours();
                    mins = timeObj.getMinutes();
                    secs = timeObj.getSeconds();
                }
            } else {
                const now = new Date();
                hrs = now.getHours();
                mins = now.getMinutes();
                secs = now.getSeconds();
            }
            return new Date(y, mo - 1, d, hrs, mins, secs);
        }

        const rawDate = dateInput.deviceTimestamp || dateInput.deviceDateTime || dateInput.createdAt || dateInput.timestamp || dateInput.date || dateInput.updatedAt;
        const rawTime = dateInput.time || dateInput.createdTime || dateInput.billTime;

        if (rawDate) {
            const candidate = getDeviceDate(rawDate);
            if (candidate && !isNaN(candidate.getTime())) return candidate;
        }

        if (rawTime) return getDeviceDate(rawTime);
        return new Date();
    }

    try {
        let str = String(dateInput).trim();
        if (!str || str === 'null' || str === 'undefined') return new Date();

        // Handle numeric timestamps passed as strings or numbers (e.g. "1724856000000")
        if (/^\d+$/.test(str)) {
            const num = Number(str);
            if (!isNaN(num)) {
                const d = new Date(num);
                if (!isNaN(d.getTime())) return d;
            }
        }

        // Handle YYYY-MM-DD (date only)
        if (/^\d{4}-\d{2}-\d{2}$/.test(str)) {
            const parts = str.split('-');
            const year = parseInt(parts[0], 10);
            const month = parseInt(parts[1], 10) - 1;
            const day = parseInt(parts[2], 10);
            const now = new Date();
            if (year === now.getFullYear() && month === now.getMonth() && day === now.getDate()) {
                return now; // Return live current time for today's orders
            }
            return new Date(year, month, day, 12, 0, 0); // Default to noon to avoid midnight boundary shifts
        }

        // Handle DD/MM/YYYY or DD/MM/YYYY HH:MM:SS
        if (/^\d{1,2}\/\d{1,2}\/\d{4}/.test(str)) {
            const parts = str.split(/[\/\s:]/);
            const day = parseInt(parts[0], 10);
            const month = parseInt(parts[1], 10) - 1;
            const year = parseInt(parts[2], 10);
            const hrs = parts[3] ? parseInt(parts[3], 10) : 12;
            const mins = parts[4] ? parseInt(parts[4], 10) : 0;
            const secs = parts[5] ? parseInt(parts[5], 10) : 0;
            const d = new Date(year, month, day, hrs, mins, secs);
            if (!isNaN(d.getTime())) return d;
        }

        // Replace space between YYYY-MM-DD and HH:MM:SS with 'T' for standard ISO parsing
        if (/^\d{4}-\d{2}-\d{2}\s+\d{2}:\d{2}/.test(str)) {
            str = str.replace(/\s+/, 'T');
        }

        // If ISO datetime has NO timezone info (no Z, no +HH:MM, no -HH:MM),
        // treat it as UTC (backend stores LocalDateTime in UTC and serializes without 'Z').
        // Device-stamped times from getDeviceTimestampPayload() always have 'Z' already.
        if (/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(:\d{2}(\.\d+)?)?$/.test(str)) {
            str = str + 'Z';
        }

        const parsed = new Date(str);
        if (!isNaN(parsed.getTime())) {
            return parsed;
        }
    } catch {
        // Fallback to live device clock
    }

    return new Date();
}

function parseDateAndTimeString(dateInput, timeInput) {
    try {
        const baseDate = getDeviceDate(dateInput);
        if (isNaN(baseDate.getTime())) return null;

        const timeStr = String(timeInput).trim();
        const match = timeStr.match(/^(\d{1,2}):(\d{2})(?::(\d{2}))?\s*(AM|PM)?$/i);
        if (match) {
            let hrs = parseInt(match[1], 10);
            const mins = parseInt(match[2], 10);
            const secs = match[3] ? parseInt(match[3], 10) : 0;
            const ampm = match[4] ? match[4].toUpperCase() : null;
            if (ampm === 'PM' && hrs < 12) hrs += 12;
            if (ampm === 'AM' && hrs === 12) hrs = 0;

            const res = new Date(baseDate);
            res.setHours(hrs, mins, secs, 0);
            return res;
        }
    } catch (e) { }
    return null;
}

/**
 * Format date as DD/MM/YYYY (e.g. 28/08/2026) strictly in IST (Asia/Kolkata)
 */
export function formatDeviceDateShort(dateInput) {
    const d = getDeviceDate(dateInput);
    try {
        const parts = new Intl.DateTimeFormat('en-GB', {
            day: '2-digit',
            month: '2-digit',
            year: 'numeric',
            timeZone: INDIAN_TIMEZONE
        }).formatToParts(d);

        const day = parts.find(p => p.type === 'day')?.value || String(d.getDate()).padStart(2, '0');
        const month = parts.find(p => p.type === 'month')?.value || String(d.getMonth() + 1).padStart(2, '0');
        const year = parts.find(p => p.type === 'year')?.value || d.getFullYear();
        return `${day}/${month}/${year}`;
    } catch (_) {
        const day = String(d.getDate()).padStart(2, '0');
        const month = String(d.getMonth() + 1).padStart(2, '0');
        const year = d.getFullYear();
        return `${day}/${month}/${year}`;
    }
}

/**
 * Format time in 12-hour format with AM/PM (e.g. 04:49 PM) strictly in IST (Asia/Kolkata)
 */
export function formatDeviceTime12(dateInput) {
    const d = getDeviceDate(dateInput);
    try {
        return new Intl.DateTimeFormat('en-US', {
            hour: '2-digit',
            minute: '2-digit',
            hour12: true,
            timeZone: INDIAN_TIMEZONE
        }).format(d);
    } catch (_) {
        let hours = d.getHours();
        const ampm = hours >= 12 ? 'PM' : 'AM';
        hours = hours % 12 || 12;
        const hrs = String(hours).padStart(2, '0');
        const mins = String(d.getMinutes()).padStart(2, '0');
        return `${hrs}:${mins} ${ampm}`;
    }
}

/**
 * Format combined Date & Time in device local time format (e.g. 28/08/2026 04:49 PM)
 */
export function formatDeviceDateTime(dateInput) {
    const dateStr = formatDeviceDateShort(dateInput);
    const timeStr = formatDeviceTime12(dateInput);
    return `${dateStr} ${timeStr}`;
}

/**
 * Alias helper for thermal bill printers
 */
export function formatDate(dateInput) {
    return formatDeviceDateTime(dateInput);
}

/**
 * Format short date string (e.g. 28/08/2026)
 */
export function formatShortDate(dateInput) {
    return formatDeviceDateShort(dateInput);
}

/**
 * Get an ISO timestamp stamped with current local device time.
 */
export function getCurrentDeviceIsoTime() {
    return new Date().toISOString();
}
