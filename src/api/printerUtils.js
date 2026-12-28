/**
 * printerUtils.js — Unified Printer Utility for ProBloom
 *
 * Supports ALL connection types:
 *  - "imin_builtin"  → iMin D1 built-in thermal printer via iMin JS SDK (WebView only)
 *  - "network"       → Backend TCP/IP socket to printer at port 9100 (ESC/POS)
 *  - "usb"           → Backend javax.print with USB-connected named printer
 *  - "default"       → Backend javax.print with the OS default printer
 *  - "bluetooth"     → Cordova bluetoothSerial plugin (Android APK) OR Web Bluetooth (Chrome/desktop)
 *  - "mini_bt"       → Mini 2-inch Bluetooth thermal printer (same BT stack, 32-char width template)
 */

import { getUpiPayment, upiQrEscPos, upiQrHtml, upiQrDataUrl } from '../utils/upiQr.js';
import api from './client';
import { getProcessedLogoEscPosBytes, processLogoForThermalCanvas } from '../utils/logoPrinterUtils';
import { getDeviceDate, formatDeviceDateShort, formatDeviceTime12, formatDeviceDateTime, formatDate, formatShortDate, saveLocalBillTimestamp } from '../utils/deviceTimeUtils';


// ─────────────────────────────────────────────────────────────────────────────
// DETECT: Is the iMin SDK available? (only in iMin Android WebView APK)
// iMin may inject the SDK under several names depending on SDK version.
// ─────────────────────────────────────────────────────────────────────────────
export function isIMinAvailable() {
    return !!(
        window.iMin ||
        window.imin ||
        window.iMinPrinter ||
        window.iminPrinter ||
        window.IminPrinter
    );
}

function getIMin() {
    return (
        window.iMin ||
        window.imin ||
        window.iMinPrinter ||
        window.iminPrinter ||
        window.IminPrinter ||
        null
    );
}

// ─────────────────────────────────────────────────────────────────────────────
// DETECT: Which Bluetooth backend is available?
//   1. window.BluetoothPrintBridge → Native Android JS interface (Capacitor APK) ← BEST
//   2. Cordova bluetoothSerial plugin → Android APK (Capacitor/Cordova WebView)
//   3. Web Bluetooth API             → Chrome/Edge browser on desktop or Android
// ─────────────────────────────────────────────────────────────────────────────
function getBluetoothBackend() {
    if (window.BluetoothPrintBridge) return 'native';
    if (window.bluetoothSerial) return 'cordova';
    if (navigator.bluetooth) return 'web';
    return null;
}

// ─────────────────────────────────────────────────────────────────────────────
// USB PRINTER BRIDGE — Pure JS, no backend
//   Android APK  → window.UsbPrintBridge (Java JavascriptInterface, auto-detect + auto-connect)
//   Web/Desktop  → navigator.usb  (WebUSB API, Chrome/Edge)
// Connection is kept alive across prints (persistent singleton).
// ─────────────────────────────────────────────────────────────────────────────

// ESC/POS command constants
const ESC = 0x1B;
const GS = 0x1D;
const ESC_INIT = [ESC, 0x40];          // Initialize printer
const ESC_BOLD = [ESC, 0x45, 0x01];    // Bold ON
const ESC_UNBOLD = [ESC, 0x45, 0x00];   // Bold OFF
const ESC_CENTER = [ESC, 0x61, 0x01];   // Align center
const ESC_LEFT = [ESC, 0x61, 0x00];   // Align left
const ESC_CUT = [GS, 0x56, 0x41, 0x10]; // Cut paper
const ESC_FEED = [ESC, 0x64, 0x04];   // Feed 4 lines

function textToBytes(text) {
    return new TextEncoder().encode(text);
}

function mergeBytes(...arrays) {
    const parts = arrays.map(a => a instanceof Uint8Array ? a : new Uint8Array(a));
    const total = parts.reduce((s, p) => s + p.length, 0);
    const out = new Uint8Array(total);
    let offset = 0;
    for (const p of parts) { out.set(p, offset); offset += p.length; }
    return out;
}

export function bytesToBase64(uint8Array) {
    if (!uint8Array || uint8Array.length === 0) return '';
    const chunkSize = 0x8000;
    const parts = [];
    for (let i = 0; i < uint8Array.length; i += chunkSize) {
        parts.push(String.fromCharCode.apply(null, uint8Array.subarray(i, i + chunkSize)));
    }
    return btoa(parts.join(''));
}

// Persistent USB state
let _usbDevice = null;         // WebUSB UsbDevice
let _usbEndpoint = null;       // bulk-OUT endpoint number
let _usbInterface = null;      // claimed interface number
let _nativeUsbConnected = false; // Android UsbPrintBridge connected flag

/**
 * Intercepts raw Java / Android exceptions (e.g. Android 14 PendingIntent FLAG_MUTABLE)
 * and formats them into clean, helpful, user-friendly messages in JavaScript.
 */
export function formatUsbErrorInJs(rawMessage) {
    if (!rawMessage) return 'USB Printer connection failed.';
    const msg = String(rawMessage);

    if (
        msg.includes('Targeting U+') ||
        msg.includes('FLAG_MUTABLE') ||
        msg.includes('PendingIntent') ||
        msg.includes('FLAG_ALLOW_UNSAFE_IMPLICIT_INTENT')
    ) {
        return 'Android 14 System Restriction: USB direct OTG printer permission request is restricted on Android 14 (API 34+) by system security rules. Please switch Connection Type to "Bluetooth", "Built-in (iMin D1)", or "Network IP" in Printer Settings.';
    }

    if (msg.includes('Requesting USB Permissions')) {
        return 'Requesting USB Permissions. Please accept the system prompt on screen and try printing again.';
    }

    return msg.replace(/^error:\s*/i, '');
}

/**
 * Returns true if a native Android USB printer bridge is available
 */
function hasNativeUsbBridge() {
    return !!(window.UsbPrintBridge && typeof window.UsbPrintBridge.getConnectedDevices === 'function');
}

/**
 * Auto-connect to the first detected USB printer on Android.
 * Idempotent — safe to call before every print.
 */
function ensureNativeUsbConnected() {
    if (!hasNativeUsbBridge()) throw new Error('UsbPrintBridge not available in this environment.');
    if (_nativeUsbConnected && window.UsbPrintBridge.isConnected()) return;

    let devices;
    try {
        devices = JSON.parse(window.UsbPrintBridge.getConnectedDevices());
    } catch (e) {
        throw new Error('Could not list USB devices: ' + formatUsbErrorInJs(e.message));
    }

    if (!devices || devices.length === 0) {
        throw new Error('No USB Printer detected. Please connect a thermal printer via OTG cable and try again.');
    }

    // Auto-pick: prefer saved name, else first device
    const settings = getPrinterSettings();
    const target = devices.find(d => d.name === settings.billPrinterName) || devices[0];
    const result = window.UsbPrintBridge.connect(target.address);

    if (result && result.startsWith('error:')) {
        throw new Error(formatUsbErrorInJs(result));
    }

    _nativeUsbConnected = true;
}

/**
 * Send raw bytes to the native Android USB printer (UsbPrintBridge).
 * Accepts Uint8Array or string.
 */
function nativeUsbWrite(data) {
    ensureNativeUsbConnected();
    let result;
    if (typeof data === 'string') {
        result = window.UsbPrintBridge.print(data);
    } else {
        // Convert Uint8Array → hex string for printHex
        const hex = Array.from(data).map(b => b.toString(16).padStart(2, '0')).join(' ');
        result = window.UsbPrintBridge.printHex(hex);
    }
    if (result && result.startsWith('error:')) {
        _nativeUsbConnected = false;
        throw new Error(formatUsbErrorInJs(result));
    }
}

// WebUSB — ESC/POS printer vendor class is 7 (PRINTER)
const WEBUSB_PRINTER_CLASS = 7;

async function getWebUsbDevice(allowPrompt = false) {
    if (_usbDevice && _usbDevice.opened) return _usbDevice;

    // Try previously granted devices first (no popup needed)
    if (navigator.usb) {
        try {
            const granted = await navigator.usb.getDevices();
            const thermal = granted.find(d => {
                for (let c = 0; c < d.configurations.length; c++) {
                    for (const intf of d.configurations[c].interfaces) {
                        if (intf.alternates.some(a => a.interfaceClass === WEBUSB_PRINTER_CLASS)) return true;
                    }
                }
                return true; // accept any USB device if no class info available
            });
            if (thermal) {
                _usbDevice = thermal;
            }
        } catch (e) {
            console.warn('navigator.usb.getDevices error:', e);
        }
    }

    if (!_usbDevice && allowPrompt) {
        // Show device picker only when explicitly requested (e.g. from Pair button)
        _usbDevice = await navigator.usb.requestDevice({ filters: [] });
    }

    if (!_usbDevice) {
        throw new Error('No paired USB printer found.');
    }

    if (!_usbDevice.opened) await _usbDevice.open();
    if (_usbDevice.configuration === null) await _usbDevice.selectConfiguration(1);

    // Find bulk-OUT endpoint
    _usbEndpoint = null;
    _usbInterface = null;
    outer:
    for (const intf of _usbDevice.configuration.interfaces) {
        for (const alt of intf.alternates) {
            for (const ep of alt.endpoints) {
                if (ep.direction === 'out' && ep.type === 'bulk') {
                    _usbInterface = intf.interfaceNumber;
                    _usbEndpoint = ep.endpointNumber;
                    break outer;
                }
            }
        }
    }

    if (_usbEndpoint === null) throw new Error('No bulk-OUT endpoint found on this USB device. Is it an ESC/POS compatible printer?');

    try { await _usbDevice.claimInterface(_usbInterface); } catch (e) { /* already claimed */ }
    return _usbDevice;
}

/**
 * Prompts user to select a USB device via WebUSB in JavaScript.
 * MUST be invoked directly within a user click gesture (e.g. button onClick).
 */
export async function pairWebUsbPrinter() {
    if (!navigator.usb) {
        throw new Error('WebUSB (navigator.usb) is not supported by your Android WebView version. Please switch Connection Type to Bluetooth or Built-in Printer.');
    }
    _usbDevice = await getWebUsbDevice(true);
    return { success: true, message: `Paired WebUSB Printer: ${_usbDevice.productName || 'USB Printer'}` };
}

async function webUsbWrite(data) {
    const device = await getWebUsbDevice();
    const bytes = data instanceof Uint8Array ? data : textToBytes(data);
    const result = await device.transferOut(_usbEndpoint, bytes);
    if (result.status !== 'ok') throw new Error('WebUSB transferOut status: ' + result.status);
}

/**
 * Universal USB write — picks the right backend automatically.
 * Android APK → UsbPrintBridge  |  Desktop/Web → WebUSB
 */
async function usbWrite(data) {
    if (hasNativeUsbBridge()) {
        try {
            nativeUsbWrite(data);
            return;
        } catch (nativeErr) {
            console.warn('Native USB write failed:', nativeErr);
            if (navigator.usb) {
                try {
                    await webUsbWrite(data);
                    return;
                } catch (webUsbErr) {
                    console.warn('WebUSB fallback also failed:', webUsbErr);
                }
            }
            throw new Error(formatUsbErrorInJs(nativeErr.message || nativeErr));
        }
    } else if (navigator.usb) {
        await webUsbWrite(data);
    } else {
        throw new Error('USB printing is not supported in this environment. On desktop, use Chrome or Edge. On Android, use the ProBloom APK.');
    }
}

/**
 * Calculate total Free Qty and Return Qty for an order
 */
export function getFreeAndReturnQty(order) {
    let freeQty = 0;
    let returnQty = 0;
    let returnTotalAmount = 0;
    const items = order?.items || [];
    items.forEach(item => {
        const qty = Math.abs(parseFloat(item.quantity || item.qty || 0));
        const price = parseFloat(item.price || item.rate || 0);
        const name = String(item.name || item.itemName || '');
        const isFr = item.itemType === 'FREE' || item.isFree || item.type === 'FREE' || name.toLowerCase().includes('(free)');
        const isRet = item.itemType === 'RETURN' || item.isReturn || item.type === 'RETURN' || name.toLowerCase().includes('(return)') || (Number(item.quantity || item.qty || 0) < 0);
        if (isFr) {
            freeQty += qty;
        } else if (isRet) {
            returnQty += qty;
            returnTotalAmount += (qty * price);
        }
    });
    const format = (q) => (q > 0 && q < 1 ? `${Math.round(q * 1000)} G` : (q % 1 === 0 ? Math.round(q) : String(q)));
    return {
        freeQty,
        returnQty,
        returnTotalAmount,
        freeQtyStr: format(freeQty),
        returnQtyStr: format(returnQty),
        returnTotalAmountStr: returnTotalAmount.toFixed(2),
    };
}

/**
 * Wraps long text across multiple lines for thermal receipts with optional label prefix and line indentation.
 */
export function wrapTextLines(label, value, width = 48, indentSpaces = null) {
    const strLabel = String(label || '');
    const strVal = String(value || '').trim();
    if (!strVal) return [];

    const indentLength = indentSpaces !== null ? indentSpaces : strLabel.length;
    const indentStr = ' '.repeat(indentLength);
    const maxFirstLineVal = Math.max(1, width - strLabel.length);
    const maxSubsequentLineVal = Math.max(1, width - indentLength);

    const words = strVal.split(/\s+/);
    const resultLines = [];
    let currentLine = '';
    let isFirst = true;

    for (const word of words) {
        const maxLen = isFirst ? maxFirstLineVal : maxSubsequentLineVal;
        if ((currentLine + (currentLine ? ' ' : '') + word).length <= maxLen) {
            currentLine += (currentLine ? ' ' : '') + word;
        } else {
            if (currentLine) {
                resultLines.push(isFirst ? (strLabel + currentLine) : (indentStr + currentLine));
                isFirst = false;
            }
            let remWord = word;
            while (remWord.length > (isFirst ? maxFirstLineVal : maxSubsequentLineVal)) {
                const limit = isFirst ? maxFirstLineVal : maxSubsequentLineVal;
                const chunk = remWord.substring(0, limit);
                resultLines.push(isFirst ? (strLabel + chunk) : (indentStr + chunk));
                remWord = remWord.substring(limit);
                isFirst = false;
            }
            currentLine = remWord;
        }
    }
    if (currentLine) {
        resultLines.push(isFirst ? (strLabel + currentLine) : (indentStr + currentLine));
    }
    return resultLines.map(l => l + '\n');
}

/**
 * Build a full ESC/POS bill receipt as Uint8Array from an order object.
 * Matches the 3-inch (48-char) reference bill design:
 *   CUSTOMER COPY banner → Shop Name (bold) → Address → Bill No / Date →
 *   Item | Qty | Rate | Amount columns → Subtotal → Total (bold+tall) →
 *   Items count → Thank You → Powered by ProBloom
 */
async function buildUsbBillBytes(order) {
    const user = JSON.parse(localStorage.getItem('km_user') || '{}');
    const settings = getPrinterSettings();
    const gstDetails = getEffectiveGstDetails(order);
    const printGst = gstDetails.isGstActive;
    const shopName = settings.shopName || user.restaurantName || user.shopName || 'ProBloom';
    const subName = settings.shopSubName || user.subName || user.shopSubName || '';
    const template = order.billTemplate || user.basicBillTemplate || 'standard';
    const is2Inch = template === '2inch';

    // 3-inch = 48 chars (576 dots), 2-inch = 32 chars (384 dots)
    const W = is2Inch ? 32 : 48;
    const dotsWidth = is2Inch ? 384 : 576;
    const DIV = '-'.repeat(W);
    const ESC_SIZE_NORMAL = [ESC, 0x21, 0x00];
    const GS_SIZE_NORMAL = [0x1D, 0x21, 0x00];
    const GS_SIZE_DOUBLE = [0x1D, 0x21, 0x11];
    const GS_SIZE_HEIGHT = [0x1D, 0x21, 0x01];

    function splitLayout(left, right, width = W) {
        const l = String(left || '');
        const r = String(right || '');
        const spaces = Math.max(1, width - l.length - r.length);
        return l + ' '.repeat(spaces) + r + '\n';
    }

    function billRowVerbose(name, qty, rate, total, forceWrap = false) {
        const strName = String(name || '');
        const strQty = String(qty || '');
        const strRate = String(rate || '');
        const strTotal = String(total || '');

        if (is2Inch) {
            if (strName === 'ITEM_NAME' || strName === 'ITEM NAME') {
                const c1 = strName.padEnd(12);
                const c2 = strQty.padStart(4);
                const c3 = strRate.padStart(7);
                const c4 = strTotal.padStart(9);
                return c1 + c2 + c3 + c4 + '\n';
            }
            if (strName.length <= 12 && !forceWrap) {
                const c1 = strName.padEnd(12);
                const c2 = strQty.padStart(4);
                const c3 = strRate.padStart(7);
                const c4 = strTotal.padStart(9);
                return c1 + c2 + c3 + c4 + '\n';
            }
            const line1 = strName + '\n';
            const c1 = ''.padEnd(12);
            const c2 = strQty.padStart(4);
            const c3 = strRate.padStart(7);
            const c4 = strTotal.padStart(9);
            return line1 + c1 + c2 + c3 + c4 + '\n';
        }

        if (strName === 'ITEM_NAME' || strName === 'ITEM NAME') {
            const c1 = strName.padEnd(22);
            const c2 = strQty.padStart(6);
            const c3 = strRate.padStart(9);
            const c4 = strTotal.padStart(11);
            return c1 + c2 + c3 + c4 + '\n';
        }

        // Single straight line print if item name fits within column width (<= 22 chars)
        if (strName.length <= 22 && !forceWrap) {
            const c1 = strName.padEnd(22);
            const c2 = strQty.padStart(6);
            const c3 = strRate.padStart(9);
            const c4 = strTotal.padStart(11);
            return c1 + c2 + c3 + c4 + '\n';
        }

        // 2-line print ONLY for extra-long names (> 22 chars)
        const line1 = strName + '\n';
        const c1 = ''.padEnd(22);
        const c2 = strQty.padStart(6);
        const c3 = strRate.padStart(9);
        const c4 = strTotal.padStart(11);
        return line1 + c1 + c2 + c3 + c4 + '\n';
    }

    function itemsSummaryRow(count, q, label, val) {
        if (is2Inch) {
            const c1 = `Items:${count}`.padEnd(8);
            const c2 = `Qty:${Number(q).toFixed(1)}`.padEnd(9);
            const c3 = String(label).padStart(7);
            const c4 = String(val).padStart(8);
            return c1 + c2 + c3 + c4 + '\n';
        }
        const c1 = `Items: ${count}`.padEnd(12);
        const c2 = `Qty: ${Number(q).toFixed(2)}`.padEnd(14);
        const c3 = String(label).padStart(11);
        const c4 = String(val).padStart(11);
        return c1 + c2 + c3 + c4 + '\n';
    }

    // Use device local time if stamped; fall back to stored order creation date
    const _printDateSrc = order.deviceTimestamp || order.deviceDateTime || order.createdAt || order.date || order.orderDate || order;
    const d = getDeviceDate(_printDateSrc);
    if (order.deviceTimestamp || order.deviceDateTime) {
        const ts = d.getTime();
        saveLocalBillTimestamp(order._id || order.id, ts);
        saveLocalBillTimestamp(order.orderNumber || order.billNumber, ts);
    }
    const dateStr = formatDeviceDateShort(d);
    const timeStr = formatDeviceTime12(d);
    const billNoVal = order.orderNumber || order.billNo || order._id || 'N/A';

    const serialNo = order.serialNumber || order.receiptNumber || '1';

    const bytes = [];

    // ── Insert Centered Thermal Logo if Enabled ──
    const logoSource = (settings?.printLogoOnBill !== false)
        ? (settings.logoUrl || settings.logoDataUrl || user.logoDataUrl || user.logoUrl || user.logo || user.restaurantLogo)
        : null;
    if (logoSource) {
        try {
            const logoBytes = await getProcessedLogoEscPosBytes(logoSource, dotsWidth);
            if (logoBytes && logoBytes.length > 0) {
                bytes.push(...ESC_CENTER, ...logoBytes, ...ESC_LEFT);
            }
        } catch (e) {
            console.warn('USB Logo print failed:', e);
        }
    }

    const tableStr = order.tableNumber || order.tableName || order.table || '';
    const isSupermarketOrTakeaway = order.source === 'supermarket' ||
        !tableStr ||
        tableStr.toLowerCase() === 'takeaway' ||
        order.type === 'TAKEAWAY';

    const showTableLine = !isSupermarketOrTakeaway && tableStr;
    const customerVal = order.shopName || order.customerName || order.partyName || order.shop?.name || order.customer || '';
    const isGenericCustomer = !customerVal || customerVal === 'A' || customerVal.toLowerCase() === 'walkin' || customerVal.toLowerCase() === 'customer';

    const payLabelTop = (order.selectedPaymentLabel || order.paymentMethod || order.payment || 'CASH').toUpperCase();

    bytes.push(
        // ── Logo area / Shop Name (Big Font)
        ...ESC_CENTER,
        ...(shopName.length <= (is2Inch ? 14 : 22) ? GS_SIZE_DOUBLE : GS_SIZE_HEIGHT),
        ...ESC_BOLD,
        ...textToBytes(shopName + '\n'),
        ...GS_SIZE_NORMAL,
        ...ESC_UNBOLD,
        ...(subName ? textToBytes(subName + '\n') : []),
        ...(settings.showContact !== false && user.address ? textToBytes(user.address + '\n') : []),
        ...(settings.showContact !== false && (user.phone || user.mobile) ? textToBytes('Ph: ' + (user.phone || user.mobile) + '\n') : []),
        ...(settings.showGstNumber !== false && (user.gstNumber || user.gstin) ? textToBytes('GSTIN: ' + (user.gstNumber || user.gstin) + '\n') : []),
        ...textToBytes(resolveBillTitle(order, printGst) + '\n'),
        ...(showTableLine ? textToBytes((tableStr.includes('Table') ? tableStr : ('Table No : ' + tableStr)) + '\n\n') : textToBytes('\n')),
        ...ESC_LEFT,

        // ── Headers Left / Right (Full Width Split)
        ...textToBytes(splitLayout('BILL NO: ' + billNoVal, 'DATE: ' + dateStr, W)),
        ...textToBytes(splitLayout('TIME: ' + timeStr, 'PAYMENT: ' + payLabelTop, W)),
        ...(!isGenericCustomer && settings.showCustomerDetails !== false
            ? (hasTamilText(customerVal)
                ? (() => {
                    try {
                        return generateRowBitmapBytes([
                            { text: 'SHOP / CUST: ' + customerVal, x: 0, align: 'left', font: 'bold 22px "Noto Sans Tamil", "Mukta Malar", "Latha", sans-serif' }
                        ], 576);
                    } catch {
                        return textToBytes(wrapTextLines('SHOP / CUST: ', safeText(customerVal), W).join(''));
                    }
                })()
                : textToBytes(wrapTextLines('SHOP / CUST: ', customerVal, W).join('')))
            : []),
        ...((order.billerName || order.employeeName || order.serverName || order.cashierName || order.biller || user.name || user.username) && settings.showBillerName !== false
            ? textToBytes(splitLayout('BILLER', String(order.billerName || order.employeeName || order.serverName || order.cashierName || order.biller || user.name || user.username).substring(0, 30)))
            : []),
        ...textToBytes(DIV + '\n'),

        // ── Columns
        ...textToBytes(billRowVerbose('ITEM NAME', 'QTY', 'RATE', 'TOTAL')),
        ...textToBytes(DIV + '\n')
    );


    let itemCount = 0;
    let totalQty = 0;
    (order.items || []).forEach(item => {
        const rawName = item.name || item.itemName || '';
        const isFree = item.itemType === 'FREE' || item.isFree || item.type === 'FREE' || rawName.toLowerCase().includes('(free)');
        const isReturn = item.itemType === 'RETURN' || item.isReturn || item.type === 'RETURN' || rawName.toLowerCase().includes('(return)') || (Number(item.quantity || item.qty || 0) < 0);

        let displayName = rawName;
        const printLang = settings.printLanguage || user.printLanguage || 'en';
        if (printLang === 'ta' && item.tamilName) {
            displayName = item.tamilName;
        }

        if (isReturn && !displayName.toLowerCase().includes('(return)')) {
            displayName += ' (RETURN)';
        } else if (isFree && !displayName.toLowerCase().includes('(free)')) {
            displayName += ' (FREE)';
        }

        const rawQty = Math.abs(parseFloat(item.quantity || item.qty || 1));
        const rate = parseFloat(item.price || 0);

        let fQty = formatBillQuantity(rawQty, item);
        if (isReturn) fQty = `-${fQty}`;

        let amtVal = isFree ? 0 : (rawQty * rate);
        const amt = isReturn ? `-${amtVal.toFixed(2)}` : amtVal.toFixed(2);

        // Check if item contains Tamil Unicode text
        if (hasTamilText(displayName) || (printLang === 'ta' && item.tamilName)) {
            try {
                // Render Tamil item name as a 3-inch ESC/POS bitmap (576 dots width)
                const nameBitmap = generateRowBitmapBytes([
                    { text: displayName, x: 0, align: 'left', font: 'bold 22px "Noto Sans Tamil", "Mukta Malar", "Latha", sans-serif' }
                ], 576);
                bytes.push(...nameBitmap);
                // Line 2: Qty, Rate, Total
                bytes.push(...textToBytes(billRowVerbose('', fQty, rate.toFixed(2), amt, true)));
            } catch (err) {
                console.warn('Tamil 3-inch bitmap generation fallback:', err);
                bytes.push(...textToBytes(billRowVerbose(sanitizeAscii(displayName), fQty, rate.toFixed(2), amt, false)));
            }
        } else {
            // Single straight line format for items
            bytes.push(...textToBytes(billRowVerbose(displayName, fQty, rate.toFixed(2), amt, false)));
        }

        if (item.notes) {
            if (hasTamilText(item.notes)) {
                try {
                    const notesBitmap = generateRowBitmapBytes([
                        { text: '  * ' + item.notes, x: 0, align: 'left', font: '18px "Noto Sans Tamil", sans-serif' }
                    ], 576);
                    bytes.push(...notesBitmap);
                } catch {
                    bytes.push(...textToBytes('  * ' + sanitizeAscii(item.notes) + '\n'));
                }
            } else {
                bytes.push(...textToBytes('  * ' + item.notes + '\n'));
            }
        }

        itemCount++;
        totalQty += (isReturn ? -rawQty : rawQty);
    });

    // ── Subtotal: always recalculate from item prices so it's not affected by stored pre-tax base
    let computedSubtotal = 0;
    (order.items || []).forEach(item => {
        const isFree2 = item.itemType === 'FREE' || item.isFree || item.type === 'FREE' || (item.name || '').toLowerCase().includes('(free)');
        const isReturn2 = item.itemType === 'RETURN' || item.isReturn || item.type === 'RETURN' || (Number(item.quantity || item.qty || 0) < 0);
        const qty2 = Math.abs(parseFloat(item.quantity || item.qty || 1));
        const rate2 = parseFloat(item.price || 0);
        const amt2 = isFree2 ? 0 : qty2 * rate2;
        if (isReturn2) computedSubtotal -= amt2;
        else computedSubtotal += amt2;
    });

    const discount = parseFloat(order.discountAmount || 0);
    const tax = printGst ? gstDetails.taxAmount : 0;
    const subtotalForDisplay = computedSubtotal;
    const total = computedSubtotal + tax - discount;

    bytes.push(
        ...textToBytes(DIV + '\n'),
        ...textToBytes(itemsSummaryRow(itemCount, totalQty, 'SUB TTL', subtotalForDisplay.toFixed(2)))
    );

    if (discount > 0) {
        bytes.push(...textToBytes(splitLayout('DISCOUNT', '(-)      ' + discount.toFixed(2))));
    }
    if (printGst && tax > 0) {
        const halfTax = (tax / 2).toFixed(2);
        bytes.push(
            ...textToBytes(splitLayout(gstDetails.sgstLabel3Inch, '(+)      ' + halfTax)),
            ...textToBytes(splitLayout(gstDetails.cgstLabel3Inch, '(+)      ' + halfTax))
        );
    }

    // Round off only if needed
    const roundedTotal = Math.round(total);
    const roundOff = roundedTotal - total;
    if (Math.abs(roundOff) > 0.001) {
        const sign = roundOff > 0 ? '(+)      ' : '(-)      ';
        bytes.push(...textToBytes(splitLayout('ROUND OFF', sign + Math.abs(roundOff).toFixed(2))));
    }

    bytes.push(
        ...textToBytes(DIV + '\n'),
        ...GS_SIZE_DOUBLE,
        ...ESC_BOLD,
        ...textToBytes(splitLayout('NET TOTAL', roundedTotal.toFixed(2), is2Inch ? 16 : 24)),
        ...GS_SIZE_NORMAL,
        ...ESC_UNBOLD,
        ...textToBytes(DIV + '\n'),
    );

    const { freeQty, returnQty, returnTotalAmountStr, freeQtyStr, returnQtyStr } = getFreeAndReturnQty(order);
    if (freeQty > 0) {
        bytes.push(...textToBytes(splitLayout('FREE QTY', freeQtyStr, W)));
    }
    if (returnQty > 0) {
        bytes.push(...textToBytes(splitLayout('RETURN QTY', returnQtyStr, W)));
        bytes.push(...textToBytes(splitLayout('RETURN TOTAL', '(-) ' + returnTotalAmountStr, W)));
    }
    if (freeQty > 0 || returnQty > 0) {
        bytes.push(...textToBytes(DIV + '\n'));
    }

    const payLabel = (order.selectedPaymentLabel || order.paymentMethod || order.payment || 'CASH').toUpperCase();
    if (settings.showPaymentMode !== false) {
        bytes.push(
            ...ESC_CENTER,
            ...textToBytes('PAYMENT MODE : ' + payLabel + '\n'),
            ...textToBytes(DIV + '\n')
        );
    }

    const rawCName = order.customerName || order.shopName || order.partyName || order.shop?.name || order.customer || '';
    const cName = safeText(rawCName);
    const cPhone = order.customerPhone || order.shopPhone || order.phone || order.mobile || '';
    const tot = Number(order.total ?? order.grandTotal ?? 0);
    const isPaidStatus = (order.paymentStatus || '').toUpperCase() === 'PAID' || payLabel !== 'CREDIT';

    const paid = (order.paidAmount !== undefined && order.paidAmount !== null && Number(order.paidAmount) > 0)
        ? Number(order.paidAmount)
        : ((order.amountPaid !== undefined && order.amountPaid !== null && Number(order.amountPaid) > 0)
            ? Number(order.amountPaid)
            : (isPaidStatus ? tot : 0));

    const due = (order.balanceAmount !== undefined && order.balanceAmount !== null && !isPaidStatus)
        ? Number(order.balanceAmount)
        : Math.max(0, tot - paid);

    const oldCredit = Number(order.oldCredit ?? order.previousBalance ?? 0);
    const totalCredit = due + oldCredit;

    const hasCustInfo = settings.showCustomerDetails && (cName || cPhone);
    const hasCreditInfo = settings.showCreditInfo || due > 0 || oldCredit > 0 || payLabel === 'CREDIT';

    if (hasCustInfo || hasCreditInfo) {
        bytes.push(...textToBytes('Customer Details\n'));
        if (settings.showCustomerDetails && rawCName) {
            if (hasTamilText(rawCName)) {
                try {
                    const cBitmap = generateRowBitmapBytes([
                        { text: 'Name         : ' + rawCName, x: 0, align: 'left', font: 'bold 20px "Noto Sans Tamil", "Mukta Malar", sans-serif' }
                    ], 576);
                    bytes.push(...cBitmap);
                } catch {
                    bytes.push(...textToBytes(wrapTextLines('Name         : ', safeText(rawCName), W).join('')));
                }
            } else {
                bytes.push(...textToBytes(wrapTextLines('Name         : ', rawCName, W).join('')));
            }
        }
        if (settings.showContact !== false && cPhone) bytes.push(...textToBytes(`Contact      : ${cPhone}\n`));
        bytes.push(...textToBytes(`Paid Amount  : ${paid.toFixed(2)}\n`));
        if (due > 0) {
            bytes.push(...textToBytes(`Pending Due  : ${due.toFixed(2)}\n`));
        }
        if (oldCredit > 0 || settings.showCreditInfo) {
            bytes.push(...textToBytes(`Old Credit   : ${oldCredit.toFixed(2)}\n`));
        }
        if (totalCredit > 0 || oldCredit > 0 || settings.showCreditInfo) {
            bytes.push(...textToBytes(`Total Credit : ${totalCredit.toFixed(2)}\n`));
        }
        bytes.push(...textToBytes(DIV + '\n'));
    }

    bytes.push(...upiQrEscPos(getUpiPayment(roundedTotal, order.orderNumber || order.billNo, order.paidAmount ?? order.amountPaid), dotsWidth));

    bytes.push(...ESC_CENTER);
    if (settings.showThankYou !== false) {
        bytes.push(...textToBytes('THANK YOU ! VISIT AGAIN\n'));
    }
    bytes.push(
        ...ESC_LEFT,
        ...ESC_FEED,
        ...ESC_CUT,
    );

    return new Uint8Array(bytes);
}

/**
 * Build ESC/POS test page bytes — matches the same 3-inch design style.
 */
async function buildUsbTestBytes() {
    const user = JSON.parse(localStorage.getItem('km_user') || '{}');
    const settings = getPrinterSettings();
    const shopName = user.restaurantName || user.shopName || 'SHOP';
    const address = user.address || '';
    const phone = user.phone || '';
    const W = 48;
    const DIV = '-'.repeat(W);

    function center(str) {
        str = String(str);
        const pad = Math.max(0, Math.floor((W - str.length) / 2));
        return ' '.repeat(pad) + str + '\n';
    }

    const bytes = [
        ...ESC_INIT,
    ];

    const logoSource = (settings.printLogoOnBill !== false)
        ? (settings.logoUrl || settings.logoDataUrl || user.logoDataUrl || user.logoUrl || user.logo || user.restaurantLogo)
        : null;
    if (logoSource) {
        try {
            const logoBytes = await getProcessedLogoEscPosBytes(logoSource, 576);
            if (logoBytes && logoBytes.length > 0) {
                bytes.push(...ESC_CENTER, ...logoBytes, ...ESC_LEFT);
            }
        } catch (e) {
            console.warn('USB test logo error:', e);
        }
    }

    bytes.push(
        ...ESC_CENTER, ...ESC_BOLD,
        ...textToBytes('** TEST PRINT **\n'),
        ...ESC_UNBOLD,
        ...ESC_BOLD, ...textToBytes(center(shopName)), ...ESC_UNBOLD,
        ...ESC_CENTER,

        ...(address ? textToBytes(address + '\n') : []),
        ...(phone ? textToBytes('Ph: ' + phone + '\n') : []),
        ...ESC_LEFT,
        ...textToBytes(DIV + '\n'),
        ...textToBytes('ProBloom USB Printer Ready\n'),
        ...textToBytes('If you can read this, your\n'),
        ...textToBytes('printer is working correctly!\n'),
        ...textToBytes(DIV + '\n'),
        ...ESC_CENTER,
        ...textToBytes('Thank You! Visit Again!\n'),
        ...textToBytes('Powered by ProBloom\n'),
        ...ESC_LEFT,
        ...ESC_FEED,
        ...ESC_CUT
    );
    return new Uint8Array(bytes);

}

// ─────────────────────────────────────────────────────────────────────────────
// Cordova bluetoothSerial helpers
// Wraps the Cordova callback-based API in Promises
// ─────────────────────────────────────────────────────────────────────────────
function btSerialConnect(address) {
    return new Promise((resolve, reject) => {
        window.bluetoothSerial.connect(address, resolve, reject);
    });
}

function btSerialWrite(data) {
    return new Promise((resolve, reject) => {
        let payload = data;
        if (data instanceof Uint8Array) {
            payload = data.buffer.slice(data.byteOffset, data.byteOffset + data.byteLength);
        } else if (Array.isArray(data)) {
            payload = new Uint8Array(data).buffer;
        }
        window.bluetoothSerial.write(payload, resolve, reject);
    });
}

function btSerialDisconnect() {
    return new Promise((resolve) => {
        // window.bluetoothSerial.disconnect(resolve, resolve); // Disabled: keep connection permanently open as requested
        resolve();
    });
}

function btSerialIsConnected() {
    return new Promise((resolve) => {
        window.bluetoothSerial.isConnected(
            () => resolve(true),
            () => resolve(false)
        );
    });
}

async function ensureCordovaBtConnected(address) {
    const connected = await btSerialIsConnected();
    if (!connected) {
        if (!address) throw new Error('No Bluetooth device address saved. Please set the device address in Printer Settings.');
        await btSerialConnect(address);
    }
}

// Write raw bytes via Cordova bluetoothSerial
async function btSerialWriteRaw(dataOrString) {
    if (typeof dataOrString === 'string') {
        const encoder = new TextEncoder();
        await btSerialWrite(encoder.encode(dataOrString));
    } else {
        await btSerialWrite(dataOrString);
    }
}

// ─────────────────────────────────────────────────────────────────────────────
// GET PRINTER SETTINGS from current user session
// ─────────────────────────────────────────────────────────────────────────────
export function getPrinterSettings() {
    try {
        const user = JSON.parse(localStorage.getItem('km_user') || '{}');
        const local = JSON.parse(localStorage.getItem('km_printer_settings') || '{}');

        return {
            connectionType: local.printerConnectionType || user.printerConnectionType || 'network',
            billPrinterName: local.billPrinterName || user.billPrinterName || '',
            kotPrinterName: local.kotPrinterName || user.kotPrinterName || '',
            iminPaperWidth: local.iminPaperWidth || user.iminPaperWidth || 58,
            btPrinterAddress: local.btPrinterAddress || user.btPrinterAddress || '',
            kitchenPrinterIp: local.kitchenPrinterIp || user.kitchenPrinterIp || '',
            counterPrinterIp: local.counterPrinterIp || user.counterPrinterIp || '',
            printLogoOnBill: local.printLogoOnBill !== undefined ? local.printLogoOnBill : (user.printLogoOnBill !== undefined ? user.printLogoOnBill : true),
            logoUrl: local.logoUrl || local.logoDataUrl || user.logoUrl || user.logoDataUrl || user.logo || user.restaurantLogo || '',

            // Content Customization Toggles
            showCustomerDetails: local.billShowCustomerDetails !== undefined ? local.billShowCustomerDetails !== false : (user.billShowCustomerDetails !== false),
            showCreditInfo: local.billShowCreditInfo !== undefined ? local.billShowCreditInfo !== false : (user.billShowCreditInfo !== false),
            showPaymentMode: local.billShowPaymentMode !== undefined ? local.billShowPaymentMode !== false : (user.billShowPaymentMode !== false),
            showBillerName: local.billShowBillerName !== undefined ? local.billShowBillerName !== false : (user.billShowBillerName !== false),
            showGstNumber: local.billShowGstNumber !== undefined ? local.billShowGstNumber !== false : (user.billShowGstNumber !== false),
            showContact: local.billShowContact !== undefined ? local.billShowContact !== false : (user.billShowContact !== false),
            showThankYou: local.billShowThankYou !== undefined ? local.billShowThankYou !== false : (user.billShowThankYou !== false),

            // Printer Darkness Level (25, 50, 75, 100)
            printerDarkness: local.printerDarkness !== undefined ? local.printerDarkness : (user.printerDarkness !== undefined ? user.printerDarkness : 50),
        };
    } catch (e) {
        return { connectionType: 'network', printLogoOnBill: true, printerDarkness: 50 };
    }
}

/**
 * Resolves the invoice header title (TAX INVOICE vs BILL OF SUPPLY vs STITCHING BILL)
 * ensuring explicit overrides, unregistered status, and bill type configurations are strictly honored.
 */
export function resolveBillTitle(order = {}, printGst = false) {
    if (order.billTitle) return order.billTitle;
    if (order.invoiceTitle) return order.invoiceTitle;
    if (order.isStitchingBill) return 'STITCHING BILL';

    const billTypeStr = String(order.billType || '').trim().toLowerCase();
    if (billTypeStr === 'bill of supply' || billTypeStr === 'billofsupply') {
        return 'BILL OF SUPPLY';
    }
    if (billTypeStr === 'tax invoice' || billTypeStr === 'taxinvoice') {
        return 'TAX INVOICE';
    }

    const dealerStr = String(order.dealer || order.dealerType || '').trim().toLowerCase();
    if (dealerStr === 'unregistered' || dealerStr === 'composition') {
        return 'BILL OF SUPPLY';
    }

    if (order.printWithGst === false || order.taxType === 'No Tax' || (order.taxRate !== undefined && Number(order.taxRate) === 0) || (order.gstPercentage !== undefined && Number(order.gstPercentage) === 0)) {
        return 'BILL OF SUPPLY';
    }

    return printGst ? 'TAX INVOICE' : 'BILL OF SUPPLY';
}

/**
 * Resolves effective GST details (total rate, half rate, split labels, and active status)
 * for bill generation across all printer templates.
 */
export function getEffectiveGstDetails(order = {}) {
    const user = JSON.parse(localStorage.getItem('km_user') || '{}');

    // Read configured GST rate from km_user profile
    const rawConfigGst = user.gstPercentage !== undefined && user.gstPercentage !== null && user.gstPercentage !== ''
        ? user.gstPercentage
        : (user.taxRate !== undefined && user.taxRate !== null && user.taxRate !== '' ? user.taxRate : null);

    const configGstRate = rawConfigGst !== null ? Number(rawConfigGst) : null;

    const dealerStr = String(order.dealer || order.dealerType || '').trim().toLowerCase();
    const billTypeStr = String(order.billType || '').trim().toLowerCase();
    const isExplicitBillOfSupply =
        order.billTitle === 'BILL OF SUPPLY' ||
        order.invoiceTitle === 'BILL OF SUPPLY' ||
        billTypeStr === 'bill of supply' ||
        billTypeStr === 'billofsupply' ||
        dealerStr === 'unregistered' ||
        dealerStr === 'composition' ||
        order.taxType === 'No Tax' ||
        order.printWithGst === false;

    // Check if GST is 0% anywhere in configuration or order
    const isZeroGst =
        (configGstRate !== null && configGstRate === 0) ||
        (order.taxRate !== undefined && order.taxRate !== null && Number(order.taxRate) === 0) ||
        (order.gstPercentage !== undefined && order.gstPercentage !== null && Number(order.gstPercentage) === 0) ||
        order.taxType === 'No Tax' ||
        order.taxType === 'NO_TAX';

    // If GST is turned off, 0%, or Bill of Supply is requested, NEVER print GST details
    if (isExplicitBillOfSupply || isZeroGst) {
        return {
            isGstActive: false,
            totalGstRate: 0,
            halfRate: 0,
            halfRateStr: '',
            sgstLabel3Inch: 'SGST',
            cgstLabel3Inch: 'CGST',
            sgstLabel2Inch: 'SGST',
            cgstLabel2Inch: 'CGST',
            taxAmount: 0,
        };
    }

    const hasGstin = Boolean((user.gstNumber && String(user.gstNumber).trim()) || (user.gstin && String(user.gstin).trim()));
    // If shop does not have a GSTIN configured and printWithGst wasn't explicitly enabled
    if (!hasGstin && order.printWithGst !== true) {
        return {
            isGstActive: false,
            totalGstRate: 0,
            halfRate: 0,
            halfRateStr: '',
            sgstLabel3Inch: 'SGST',
            cgstLabel3Inch: 'CGST',
            sgstLabel2Inch: 'SGST',
            cgstLabel2Inch: 'CGST',
            taxAmount: 0,
        };
    }

    const subtotal = Number(order.subtotal || 0);
    const tax = Number(order.taxAmount || order.totalTax || 0);

    let totalGstRate = 0;
    if (order.taxRate !== undefined && order.taxRate !== null && Number(order.taxRate) > 0) {
        totalGstRate = Number(order.taxRate);
    } else if (order.gstPercentage !== undefined && order.gstPercentage !== null && Number(order.gstPercentage) > 0) {
        totalGstRate = Number(order.gstPercentage);
    } else if (configGstRate !== null && configGstRate > 0) {
        totalGstRate = configGstRate;
    } else if (tax > 0 && subtotal > 0 && order.printWithGst) {
        totalGstRate = (tax / subtotal) * 100;
    }

    const items = order.items || [];
    let hasItemGst = false;
    items.forEach(item => {
        const itemGst = Number(item.gst || item.taxRate || item.gstPercentage || 0);
        if (itemGst > 0) {
            hasItemGst = true;
            if (totalGstRate === 0) totalGstRate = itemGst;
        }
    });

    const isGstActive = Boolean(
        order.printWithGst === true &&
        !isZeroGst &&
        (tax > 0 || (order.printWithGst && totalGstRate > 0) || (hasGstin && hasItemGst)) &&
        (totalGstRate > 0 || tax > 0)
    );
    const halfRate = isGstActive && totalGstRate > 0 ? (totalGstRate / 2) : 0;
    const halfRateStr = halfRate > 0 ? (halfRate % 1 === 0 ? String(halfRate) : halfRate.toFixed(1).replace(/\.0$/, '')) : '';

    return {
        isGstActive,
        totalGstRate: isGstActive ? totalGstRate : 0,
        halfRate,
        halfRateStr,
        sgstLabel3Inch: halfRateStr ? `SGST (${halfRateStr}%)` : 'SGST',
        cgstLabel3Inch: halfRateStr ? `CGST (${halfRateStr}%)` : 'CGST',
        sgstLabel2Inch: halfRateStr ? `SGST ${halfRateStr}%` : 'SGST',
        cgstLabel2Inch: halfRateStr ? `CGST ${halfRateStr}%` : 'CGST',
        taxAmount: isGstActive ? tax : 0,
    };
}


/**
 * Returns raw ESC/POS byte sequence for printer darkness / heating density level:
 * 25%  = Light (Density 1, low heating, normal font)
 * 50%  = Normal (Density 2, standard heating)
 * 75%  = Bold (Density 4, high heating, Emphasized Bold ON)
 * 100% = Extra Dark (Density 8 - Max, high heating, Bold + Double-Strike ON)
 */
export function getEscPosDarknessCommands(darkness) {
    const level = Number(darkness || 50);
    if (level <= 25) {
        return new Uint8Array([
            0x1D, 0x7C, 0x01,       // GS | 1 (Light density)
            0x1B, 0x37, 3, 40, 2,   // ESC 7 (Max heating dots 3, heating time 40ms - light contrast)
            0x1B, 0x45, 0x00,       // ESC E 0 (Bold OFF)
            0x1B, 0x47, 0x00        // ESC G 0 (Double Strike OFF)
        ]);
    } else if (level >= 100) {
        return new Uint8Array([
            0x1D, 0x7C, 0x08,       // GS | 8 (Extra Dark - Max density)
            0x1B, 0x37, 15, 240, 2, // ESC 7 (Max heating dots 15, heating time 240)
            0x1B, 0x45, 0x01,       // ESC E 1 (Bold ON)
            0x1B, 0x47, 0x01        // ESC G 1 (Double Strike ON)
        ]);
    } else if (level >= 75) {
        return new Uint8Array([
            0x1D, 0x7C, 0x04,       // GS | 4 (Bold density)
            0x1B, 0x37, 12, 180, 2, // ESC 7 (Max heating dots 12, heating time 180)
            0x1B, 0x45, 0x01,       // ESC E 1 (Bold ON)
            0x1B, 0x47, 0x01        // ESC G 1 (Double Strike ON)
        ]);
    } else {
        return new Uint8Array([
            0x1D, 0x7C, 0x02,       // GS | 2 (Normal density)
            0x1B, 0x37, 8, 120, 2,  // ESC 7 (Max heating dots 8, heating time 120)
            0x1B, 0x45, 0x00,       // ESC E 0 (Bold OFF)
            0x1B, 0x47, 0x00        // ESC G 0 (Double Strike OFF)
        ]);
    }
}

export function getBoldCommand(darkness) {
    const level = Number(darkness || 50);
    if (level <= 25) {
        return new Uint8Array([0x1B, 0x45, 0x00]);
    }
    return new Uint8Array([0x1B, 0x45, 0x01]);
}


// ─────────────────────────────────────────────────────────────────────────────
// INITIALIZE PRINTER ON APP LOAD (keeps connection persistent)
// ─────────────────────────────────────────────────────────────────────────────
export async function initBluetoothPrinters() {
    try {
        const settings = getPrinterSettings();
        if (!settings || !settings.btPrinterAddress) return;

        const backend = getBluetoothBackend();
        if (backend === 'native') {
            if (window.BluetoothPrintBridge && !window.BluetoothPrintBridge.isConnected()) {
                window.BluetoothPrintBridge.connect(settings.btPrinterAddress);
            }
        } else if (backend === 'cordova') {
            await ensureCordovaBtConnected(settings.btPrinterAddress);
        }
    } catch (e) {
        console.warn('Silent print init fail:', e);
    }
}

// ─────────────────────────────────────────────────────────────────────────────
// PRINT BILL — called from POS / SupermarketPOS on bill finalization
// orderId: number — the order's DB ID
// options: { connectionType?, printerIp?, printerName?, printWithGst? }
// ─────────────────────────────────────────────────────────────────────────────
export async function printBill(orderIdOrObject, options = {}) {
    const settings = getPrinterSettings();
    const connectionType = options.connectionType || settings.connectionType;

    // IMPORTANT: Device setting (basicBillTemplate) always takes priority for routing.
    // order.billTemplate from DB may be stale and should not override current device config.
    const getBillTemplate = (order) => {
        const user = JSON.parse(localStorage.getItem('km_user') || '{}');
        // Always prefer the device-level setting first
        return user.basicBillTemplate || order.billTemplate || 'standard';
    };

    const getOrderDetails = async () => {
        let order;
        if (typeof orderIdOrObject === 'object' && orderIdOrObject !== null) {
            order = { ...orderIdOrObject };
        } else {
            const res = await api.get(`orders/${orderIdOrObject}`);
            order = res.data?.data;
            if (!order) throw new Error('Order not found');
        }

        // Ensure order has explicit creation date/time stamped if missing
        if (!order.createdAt && !order.timestamp) {
            order.createdAt = new Date().toISOString();
        }
        return order;
    };

    // iMin built-in: frontend generates ESC/POS and sends via iMin SDK
    if (connectionType === 'imin_builtin') {
        try {
            const order = await getOrderDetails();
            return await iMinPrintBill(order, settings.iminPaperWidth);
        } catch (e) {
            console.error('iMin bill print error:', e);
            return { success: false, message: e.message };
        }
    }

    // Bluetooth: handled fully on frontend
    if (connectionType === 'bluetooth') {
        try {
            const order = await getOrderDetails();
            const template = getBillTemplate(order);
            const enrichedOrder = { ...order, ...options };

            if (template === '2inch') {
                return await miniBluetoothPrintBill(enrichedOrder);
            }
            return await bluetoothPrintBill(enrichedOrder);
        } catch (e) {
            return { success: false, message: e.message };
        }
    }

    // Mini Bluetooth (2-inch): always uses 2-inch template
    if (connectionType === 'mini_bt') {
        try {
            const order = await getOrderDetails();
            const enrichedOrder = { ...order, ...options };
            return await miniBluetoothPrintBill(enrichedOrder);
        } catch (e) {
            return { success: false, message: e.message };
        }
    }

    function buildPlainBillText(order, settings = {}) {
        const user = JSON.parse(localStorage.getItem('km_user') || '{}');
        const shopName = settings.shopName || user.restaurantName || user.shopName || 'ProBloom';
        const address = settings.shopAddress || user.address || '';
        const phone = settings.shopPhone || user.phone || user.mobile || '';
        const items = order.items || [];

        const template = getBillTemplate(order);
        const is2Inch = template === '2inch';
        const W = is2Inch ? 32 : 48; // 32 for 2-inch (58mm), 48 for 3-inch (80mm)
        const DIV_DOUBLE = "=".repeat(W);
        const DIV_SINGLE = "-".repeat(W);
        let lines = [];

        function center(str) {
            str = String(str || '').trim();
            if (str.length >= W) return str;
            const pad = Math.floor((W - str.length) / 2);
            return ' '.repeat(pad) + str;
        }

        function splitLR(left, right) {
            const l = String(left || '');
            const r = String(right || '');
            const spaces = Math.max(1, W - l.length - r.length);
            return l + ' '.repeat(spaces) + r;
        }

        function itemRow(name, qty, rate, total) {
            if (is2Inch) {
                const c1 = String(name).substring(0, 12).padEnd(12);
                const c2 = String(qty).padStart(4);
                const c3 = String(rate).padStart(7);
                const c4 = String(total).padStart(9);
                return c1 + c2 + c3 + c4;
            }
            const c1 = String(name).substring(0, 24).padEnd(24);
            const c2 = String(qty).padStart(5);
            const c3 = String(rate).padStart(8);
            const c4 = String(total).padStart(11);
            return c1 + c2 + c3 + c4;
        }


        lines.push(center(shopName));
        const subNameNet = settings.shopSubName || user.subName || user.shopSubName || '';
        if (subNameNet) lines.push(center(subNameNet));
        if (address) lines.push(center(address));
        if (phone) lines.push(center(`Ph: ${phone}`));
        if (user.gstNumber || user.gstin) lines.push(center(`GSTIN: ${user.gstNumber || user.gstin}`));
        lines.push(center(resolveBillTitle(order, order.printWithGst)));


        const billNo = order.orderNumber || order._id || 'N/A';
        const d = getDeviceDate(order.deviceTimestamp || order.deviceDateTime || order.createdAt || order.date || order.orderDate || order);
        const dateStr = formatDeviceDateShort(d);
        const timeStr = formatDeviceTime12(d);

        lines.push(splitLR(`BILL NO: ${billNo}`, `DATE: ${dateStr}`));
        lines.push(splitLR(`TIME: ${timeStr}`, `PAYMENT: ${(order.paymentMethod || order.payment || 'CASH').toUpperCase()}`));

        const custName = safeText(order.customerName || order.shopName || order.partyName || order.shop?.name || order.customer || '');
        if (custName) {
            const cLines = wrapTextLines('CUSTOMER: ', custName, W);
            cLines.forEach(cl => lines.push(cl.trimEnd()));
        }

        lines.push(DIV_SINGLE);
        lines.push(itemRow("ITEM NAME", "QTY", "RATE", "TOTAL"));
        lines.push(DIV_SINGLE);

        let subtotal = 0;
        let totalItems = 0;
        let totalQtySum = 0;

        items.forEach(item => {
            const name = String(item.name || item.itemName || '');
            const qtyNum = Number(item.quantity || item.qty || 1);
            const priceNum = Number(item.price || item.rate || 0);
            const amtNum = qtyNum * priceNum;
            subtotal += amtNum;
            totalItems++;
            totalQtySum += qtyNum;

            lines.push(itemRow(name, qtyNum.toString(), priceNum.toFixed(2), amtNum.toFixed(2)));
        });

        lines.push(DIV_SINGLE);
        lines.push(splitLR(`Items: ${totalItems}  Qty: ${totalQtySum}`, `SUB TOTAL: ${subtotal.toFixed(2)}`));

        const discount = Number(order.discountAmount || order.discount || 0);
        if (discount > 0) {
            lines.push(splitLR("DISCOUNT", `(-) ${discount.toFixed(2)}`));
        }

        const tax = order.printWithGst ? Number(order.taxAmount || 0) : 0;
        if (tax > 0) {
            lines.push(splitLR("SGST", `(+) ${(tax / 2).toFixed(2)}`));
            lines.push(splitLR("CGST", `(+) ${(tax / 2).toFixed(2)}`));
        }

        const netTotal = Number(order.totalAmount || order.grandTotal || (subtotal + tax - discount));
        lines.push(DIV_SINGLE);
        lines.push(splitLR("NET TOTAL", `Rs. ${netTotal.toFixed(2)}`));
        lines.push(DIV_DOUBLE);

        lines.push(center("THANK YOU ! VISIT AGAIN"));
        lines.push(center("Powered by ProBloom"));
        lines.push("\r\n\r\n\r\n");

        return lines.join("\r\n");
    }

    // USB / Default OS Printer — handled in browser / Electron
    if (connectionType === 'usb' || connectionType === 'default') {
        try {
            const order = await getOrderDetails();
            const template = getBillTemplate(order);
            const enrichedOrder = { ...order, ...options };

            const rawTargetPrinter = options.printerName || settings.billPrinterName || '';
            const targetPrinter = rawTargetPrinter.replace(/\s*\(Default\)/i, '').trim();

            // 1. Generate RAW ESC/POS bytes with Logo & 3-inch/2-inch Formatting
            let rawBytes = null;
            let rawBase64 = null;
            try {
                rawBytes = await buildUsbBillBytes(enrichedOrder);
                if (rawBytes && rawBytes.length > 0) {
                    rawBase64 = bytesToBase64(rawBytes);
                }
            } catch (errBytes) {
                console.warn('Error generating raw USB bill bytes:', errBytes);
            }

            // 2. Electron Native RAW / Silent Print
            if (window.electronAPI && typeof window.electronAPI.printSilent === 'function') {
                const billHtml = buildBillHtml(enrichedOrder, settings);
                const res = await window.electronAPI.printSilent({
                    deviceName: targetPrinter,
                    html: billHtml,
                    rawBase64: rawBase64,
                });
                if (res && res.success) return res;
            }

            // 3. Local OS Print Handler (/os-print) - RAW ESC/POS to Winspool
            if (rawBase64) {
                try {
                    const resp = await fetch('/os-print', {
                        method: 'POST',
                        headers: { 'Content-Type': 'application/json' },
                        body: JSON.stringify({
                            printerName: targetPrinter,
                            rawBase64: rawBase64
                        })
                    });
                    if (resp.ok) {
                        const data = await resp.json();
                        if (data && data.success) return data;
                    }
                } catch (e) {
                    console.warn('Local /os-print bill fetch notice:', e);
                }
            }

            // 4. USB device write fallback (native Android OTG or WebUSB)
            if (rawBytes) {
                try {
                    await usbWrite(rawBytes);
                    return { success: true, message: 'Bill sent to USB printer.' };
                } catch (e) {
                    console.warn('USB bill write error:', e);
                    if (hasNativeUsbBridge()) {
                        return { success: false, message: formatUsbErrorInJs(e?.message || e) };
                    }
                }
            }

            // 5. Browser IFrame Print Fallback (Desktop Browser ONLY)
            const billHtml = buildBillHtml(enrichedOrder, settings);
            printViaBrowserIframe(billHtml);
            return { success: true, message: 'Bill sent to browser print dialog.' };
        } catch (e) {
            console.error('USB print error:', e);
            return { success: false, message: e.message };
        }
    }



    // Network / Default — send to backend
    try {
        const orderIdVal = typeof orderIdOrObject === 'string' ? orderIdOrObject : (orderIdOrObject._id || orderIdOrObject.id);
        const isOfflineId = typeof orderIdVal === 'string' && (orderIdVal.startsWith('OFFLINE-') || orderIdVal.startsWith('OFF-') || orderIdOrObject?.isOffline);

        if (isOfflineId) {
            console.log('[PrinterUtils] Order is offline. Network printer request skipped until sync.');
            return { success: true, message: 'Bill saved offline. Thermal network print queued upon cloud sync.' };
        }

        const payload = {
            orderId: orderIdVal,
            connectionType,
            printerIp: options.printerIp || settings.counterPrinterIp,
            printerName: options.printerName || settings.billPrinterName,
        };
        // Fallback for passing raw offline object: Backend CANNOT print offline bills it doesn't know about over network. 
        if (options.printWithGst !== undefined) payload.printWithGst = options.printWithGst;
        const res = await api.post('print/bill', payload);
        return res.data;
    } catch (e) {
        return { success: false, message: e.response?.data?.message || e.message };
    }
}

// ─────────────────────────────────────────────────────────────────────────────
// PRINT KOT — called from POS on order creation / acknowledgement
// ─────────────────────────────────────────────────────────────────────────────
export async function printKOT(orderId, options = {}) {
    const settings = getPrinterSettings();
    const connectionType = options.connectionType || settings.connectionType;

    const applyDelta = (order) => {
        if (options.itemsToPrint && options.itemsToPrint.length > 0) {
            order.items = order.items.map(dbItem => {
                const diffItem = options.itemsToPrint.find(d =>
                    (d._id && dbItem._id && String(d._id) === String(dbItem._id)) ||
                    (dbItem.menuItemId && (String(d.menuItemId?._id || d.menuItemId) === String(dbItem.menuItemId)))
                );
                if (diffItem) return { ...dbItem, quantity: diffItem.quantity };
                return null;
            }).filter(Boolean);
        }
    };

    if (connectionType === 'imin_builtin') {
        try {
            const res = await api.get(`orders/${orderId}`);
            const order = res.data?.data;
            if (!order) throw new Error('Order not found');
            applyDelta(order);
            if (options.itemsToPrint && order.items.length === 0) return { success: true, message: 'Nothing to print' };
            return await iMinPrintKOT(order);
        } catch (e) {
            return { success: false, message: e.message };
        }
    }

    if (connectionType === 'bluetooth') {
        try {
            const res = await api.get(`orders/${orderId}`);
            const order = res.data?.data;
            if (!order) throw new Error('Order not found');
            applyDelta(order);
            if (options.itemsToPrint && order.items.length === 0) return { success: true, message: 'Nothing to print' };

            const enrichedOrder = { ...order, ...options };
            const user = JSON.parse(localStorage.getItem('km_user') || '{}');
            const template = order.billTemplate || user.basicBillTemplate || 'standard';
            if (template === '2inch') {
                return await miniBluetoothPrintKOT(enrichedOrder);
            }
            return await bluetoothPrintKOT(enrichedOrder);
        } catch (e) {
            return { success: false, message: e.message };
        }
    }

    if (connectionType === 'mini_bt') {
        try {
            const res = await api.get(`orders/${orderId}`);
            const order = res.data?.data;
            if (!order) throw new Error('Order not found');
            applyDelta(order);
            if (options.itemsToPrint && order.items.length === 0) return { success: true, message: 'Nothing to print' };
            const enrichedOrder = { ...order, ...options };
            return await miniBluetoothPrintKOT(enrichedOrder);
        } catch (e) {
            return { success: false, message: e.message };
        }
    }

    // USB — handled fully in browser
    if (connectionType === 'usb') {
        try {
            // For KOT, just print a simple text receipt
            const res = await api.get(`orders/${orderId}`);
            const order = res.data?.data;
            if (!order) throw new Error('Order not found');
            applyDelta(order);
            if (options.itemsToPrint && order.items.length === 0) return { success: true, message: 'Nothing to print' };

            const user = JSON.parse(localStorage.getItem('km_user') || '{}');
            const W = 32;
            const line = '-'.repeat(W);
            const kotLines = [
                ...ESC_INIT,
                ...ESC_CENTER, ...ESC_BOLD, ...textToBytes('KOT\n'), ...ESC_UNBOLD,
                ...ESC_LEFT,
                ...textToBytes(line + '\n'),
                ...textToBytes('Order: ' + (order.orderNumber || order._id || 'N/A') + '\n'),
                ...textToBytes('Date : ' + formatDeviceDateTime(order) + '\n'),
                ...textToBytes((order.waiterName ? 'Staff: ' + order.waiterName + '\n' : '')),
                ...textToBytes(line + '\n'),
            ];
            (order.items || []).forEach(item => {
                const qty = Math.round(item.quantity || 1);
                kotLines.push(...textToBytes((item.name || '').substring(0, 24).padEnd(24) + ' x' + qty + '\n'));
                if (item.notes) kotLines.push(...textToBytes('  *' + item.notes + '\n'));
            });
            kotLines.push(...textToBytes(line + '\n'), ...ESC_FEED, ...ESC_CUT);
            await usbWrite(new Uint8Array(kotLines));
            return { success: true, message: 'KOT sent to USB printer.' };
        } catch (e) {
            return { success: false, message: e.message };
        }
    }

    // Network / Default
    try {
        const res = await api.post('print/kot', {
            orderId,
            connectionType,
            printerIp: options.printerIp || settings.kitchenPrinterIp,
            printerName: options.printerName || settings.kotPrinterName,
        });
        return res.data;
    } catch (e) {
        return { success: false, message: e.response?.data?.message || e.message };
    }
}

// ─────────────────────────────────────────────────────────────────────────────
// HTML BILL GENERATOR (For Electron Silent Printing & Browser IFrame Print)
// ─────────────────────────────────────────────────────────────────────────────
function buildBillHtml(order, settings = {}) {
    const user = JSON.parse(localStorage.getItem('km_user') || '{}');
    const shopName = settings.shopName || user.restaurantName || user.shopName || 'SHOP';
    const subName = settings.shopSubName || user.subName || user.shopSubName || '';
    const address = settings.shopAddress || user.address || '';
    const phone = settings.shopPhone || user.phone || user.mobile || '';
    const gstin = user.gstNumber || user.gstin || '';
    const gstDetails = getEffectiveGstDetails(order);
    const printGst = gstDetails.isGstActive;

    const template = order.billTemplate || user.basicBillTemplate || 'standard';
    const is2Inch = template === '2inch';
    // 3-inch roll uses 70mm with 1mm padding to center perfectly and prevent right-edge clipping
    const billWidth = is2Inch ? '46mm' : '64mm';
    const fontSize = is2Inch ? '10px' : '11px';
    const billNo = order.orderNumber || order.billNo || order._id || 'N/A';
    const paymentMode = (order.selectedPaymentLabel || order.paymentMethod || order.payment || 'CASH').toUpperCase();
    const logoSource = (settings?.printLogoOnBill !== false) ? (settings?.logoUrl || user.logoDataUrl || user.logoUrl || user.logo || user.restaurantLogo) : null;

    const items = order.items || [];
    let computedSubtotal = 0;
    let totalItemsCount = 0;
    let totalQtyCount = 0;
    items.forEach(item => {
        const qty = Math.abs(Number(item.quantity || item.qty || 1));
        const rate = Number(item.price || item.rate || 0);
        computedSubtotal += (qty * rate);
        totalItemsCount++;
        totalQtyCount += qty;
    });

    const subtotal = Number(order.subtotal || computedSubtotal || 0);
    const discount = Number(order.discountAmount || order.discount || 0);
    const tax = printGst ? Number(order.taxAmount || gstDetails.taxAmount || 0) : 0;
    const total = Number(order.total || order.totalAmount || order.grandTotal || (subtotal + tax - discount));
    const paidAmount = Number(order.paidAmount || order.amountPaid || (order.paymentStatus === 'PAID' ? total : 0));
    const balanceAmount = Number(order.balanceAmount !== undefined ? order.balanceAmount : Math.max(0, total - paidAmount));

    let itemsHtml = items.map(item => {
        const qty = Math.abs(Number(item.quantity || item.qty || 1));
        const rate = Number(item.price || item.rate || 0);
        const amt = (qty * rate).toFixed(2);
        return `
            <tr>
                <td style="width: 38%; text-align:left; padding: 2px 1px; word-break: break-word;">${item.name || item.itemName || ''}</td>
                <td style="width: 12%; text-align:center; padding: 2px 1px;">${qty}</td>
                <td style="width: 25%; text-align:right; padding: 2px 0 2px 2px; white-space: nowrap;">${rate.toFixed(2)}</td>
                <td style="width: 25%; text-align:right; padding: 2px 0 2px 2px; white-space: nowrap;">${amt}</td>
            </tr>
        `;
    }).join('');

    return `
        <!DOCTYPE html>
        <html>
        <head>
            <meta charset="utf-8"/>
            <title>Bill #${billNo}</title>
            <style>
                * { box-sizing: border-box; margin: 0; padding: 0; }
                @page { margin: 0; size: ${is2Inch ? '58mm' : '80mm'} auto; }
                html { width: ${billWidth}; }
                body {
                    font-family: Arial, "Segoe UI", Helvetica, sans-serif;
                    font-weight: 600;
                    line-height: 1.3;
                    width: ${billWidth};
                    max-width: ${billWidth};
                    margin: 0;
                    padding: 2mm 0 3mm 0;
                    font-size: ${fontSize};
                    color: #000;
                    background: #fff;
                    word-break: break-word;
                    overflow: visible;
                    box-sizing: border-box;
                    -webkit-print-color-adjust: exact;
                }
                img { display: block; margin-left: auto; margin-right: auto; }
                .center { text-align: center; }
                .bold { font-weight: bold; }
                .divider { border-top: 1px dashed #000; margin: 5px 0; width: 100%; }
                table { width: 100%; table-layout: fixed; border-collapse: collapse; font-size: ${is2Inch ? '9.5px' : '10.5px'}; font-weight: 600; }
                th, td { padding: 2px 1px; word-break: break-word; }
                @media print {
                    @page { margin: 0; size: ${is2Inch ? '58mm' : '80mm'} auto; }
                    html, body {
                        width: ${billWidth} !important;
                        max-width: ${billWidth} !important;
                        margin: 0 !important;
                        padding: 2mm 0 3mm 0 !important;
                        overflow: visible !important;
                        box-sizing: border-box !important;
                    }
                }
            </style>
        </head>
        <body>
            <div class="center">
                ${logoSource ? `<img src="${logoSource}" style="max-width: ${is2Inch ? '140px' : '180px'}; max-height: 70px; margin-bottom: 4px; object-fit: contain;" alt="Logo" /><br/>` : ''}
                <div class="bold" style="font-size: ${is2Inch ? '15px' : '19px'}; font-weight: 800; letter-spacing: 0.5px; margin-bottom: 2px;">${shopName}</div>
                ${subName ? `<div style="font-size: ${is2Inch ? '10px' : '12px'}; font-weight: normal; margin-bottom: 2px; color: #000;">${subName}</div>` : ''}
                ${settings?.showContact !== false && address ? `<div>${address}</div>` : ''}
                ${settings?.showContact !== false && phone ? `<div>Ph: ${phone}</div>` : ''}
                ${settings?.showGstNumber !== false && gstin ? `<div>GSTIN: ${gstin}</div>` : ''}
                <div class="bold" style="margin-top: 4px;">${resolveBillTitle(order, printGst)}</div>
            </div>
            <div class="divider"></div>
            <div>
                <div style="display: flex; flex-wrap: wrap; justify-content: space-between; column-gap: 6px; width: 100%;">
                    <span>Bill No: <strong>${billNo}</strong></span>
                    <span style="white-space: nowrap;">Date: ${formatDate(order)}</span>
                </div>
                ${(order.customerName || order.shopName || order.partyName || order.customer) && settings?.showCustomerDetails !== false
            ? `<div>Customer: <strong>${order.customerName || order.shopName || order.partyName || order.customer}</strong></div>`
            : ''}
                ${order.customerPhone && settings?.showContact !== false
            ? `<div>Contact : ${order.customerPhone}</div>`
            : ''}
                ${settings?.showPaymentMode !== false
            ? `<div>Payment: <strong>${paymentMode}</strong></div>`
            : ''}
            </div>
            <div class="divider"></div>
            <table>
                <thead>
                    <tr style="border-bottom: 1px solid #000;">
                        <th style="width: 38%; text-align:left; padding: 2px 1px;">Item</th>
                        <th style="width: 12%; text-align:center; padding: 2px 1px;">Qty</th>
                        <th style="width: 25%; text-align:right; padding: 2px 0 2px 2px; white-space: nowrap;">Rate</th>
                        <th style="width: 25%; text-align:right; padding: 2px 0 2px 2px; white-space: nowrap;">Amt</th>
                    </tr>
                </thead>
                <tbody>
                    ${itemsHtml}
                </tbody>
            </table>
            <div class="divider"></div>
            <div style="text-align: right; width: 100%;">
                <div style="display: flex; flex-wrap: wrap; justify-content: space-between; column-gap: 6px; width: 100%;">
                    <span style="white-space: nowrap;">Items: ${totalItemsCount} (Qty: ${totalQtyCount})</span>
                    <span style="white-space: nowrap;">Subtotal: ${subtotal.toFixed(2)}</span>
                </div>
                ${discount > 0 ? `<div>Discount: -${discount.toFixed(2)}</div>` : ''}
                ${printGst && tax > 0 ? `<div>${gstDetails.sgstLabel3Inch}: ${(tax / 2).toFixed(2)}</div><div>${gstDetails.cgstLabel3Inch}: ${(tax / 2).toFixed(2)}</div>` : ''}
                <div class="bold" style="font-size: ${is2Inch ? '12px' : '14px'}; font-weight: 800; margin-top: 4px;">NET TOTAL: Rs. ${total.toFixed(2)}</div>
                ${paidAmount > 0 ? `<div>Paid: ${paidAmount.toFixed(2)}</div>` : ''}
                ${balanceAmount > 0 ? `<div class="bold">Balance Due: ${balanceAmount.toFixed(2)}</div>` : ''}
            </div>
            <div class="divider"></div>
            ${upiQrHtml(getUpiPayment(total, order.orderNumber || order.billNo, order.paidAmount ?? order.amountPaid), is2Inch ? 32 : 38)}
            ${settings?.showThankYou !== false ? `
                <div class="center" style="font-size: 11px;">
                    <div>THANK YOU ! VISIT AGAIN</div>
                    <div>Powered by ProBloom</div>
                </div>
            ` : ''}
        </body>
        </html>
    `;
}

function buildStitchingBillHtml(order, settings = {}) {
    const user = JSON.parse(localStorage.getItem('km_user') || '{}');
    const shopName = settings.shopName || user.restaurantName || user.shopName || 'SHOP';
    const subName = settings.shopSubName || user.subName || user.shopSubName || '';
    const address = settings.shopAddress || user.address || '';
    const phone = settings.shopPhone || user.phone || user.mobile || '';
    const gstin = user.gstNumber || user.gstin || '';

    const template = order.billTemplate || user.basicBillTemplate || 'standard';
    const is2Inch = template === '2inch';
    // 3-inch roll uses 70mm with 1mm padding to center perfectly and prevent right-edge clipping
    const billWidth = is2Inch ? '46mm' : '64mm';
    const fontSize = is2Inch ? '10px' : '11px';
    const billNo = order.orderNumber || order.tokenNumber || order.billNo || order._id || 'N/A';
    const paymentMode = (order.selectedPaymentLabel || order.paymentType || order.paymentMethod || order.payment || 'CASH').toUpperCase();
    const logoSource = (settings?.printLogoOnBill !== false) ? (settings?.logoUrl || user.logoDataUrl || user.logoUrl || user.logo || user.restaurantLogo) : null;

    let items = order.items || [];
    const total = parseFloat(order.total || order.totalAmount || order.subtotal || 0);
    const advancePaid = parseFloat(order.advancePaid !== undefined ? order.advancePaid : (order.amountPaid || order.paidAmount || 0));
    const balanceAmount = parseFloat(order.balanceAmount !== undefined ? order.balanceAmount : Math.max(0, total - advancePaid));
    const deliveryDate = order.deliveryDate || order.dueDate || '';
    const customerName = order.customerName || order.customer || order.clientName || '';
    const customerPhone = order.customerPhone || order.phone || order.mobile || '';
    const masterTailor = order.assignedTailor || order.masterTailor || '';
    const masterCutter = order.assignedCutter || order.masterCutter || '';
    const remarks = (order.remarks || order.notes || '')
        .replace(/\[Payment:[^\]]+\]/g, '')
        .replace(/\[Due:[^\]]+\]/g, '')
        .trim();

    let totalItemsCount = 0;
    let totalQtyCount = 0;

    let itemsHtml = (items && items.length > 0) ? items.map(item => {
        const qty = Math.abs(Number(item.quantity || item.qty || item.pieces || 1));
        let rate = Number(item.price || item.rate || 0);
        if (rate === 0 && items.length === 1 && total > 0) {
            rate = total / qty;
        }
        const amt = (qty * rate).toFixed(2);
        totalItemsCount++;
        totalQtyCount += qty;
        return `
            <tr>
                <td style="width: 38%; text-align:left; padding: 2px 1px; word-break: break-word;">${item.name || item.itemName || item.dressType || item.workType || 'Custom Stitch'}</td>
                <td style="width: 12%; text-align:center; padding: 2px 1px;">${qty}</td>
                <td style="width: 25%; text-align:right; padding: 2px 0 2px 2px; white-space: nowrap;">${rate.toFixed(2)}</td>
                <td style="width: 25%; text-align:right; padding: 2px 0 2px 2px; white-space: nowrap;">${amt}</td>
            </tr>
        `;
    }).join('') : '';

    if (!itemsHtml) {
        itemsHtml = `
            <tr>
                <td style="width: 38%; text-align:left; padding: 2px 1px; word-break: break-word;">${order.workType || 'Stitching Work'}</td>
                <td style="width: 12%; text-align:center; padding: 2px 1px;">1</td>
                <td style="width: 25%; text-align:right; padding: 2px 0 2px 2px; white-space: nowrap;">${total.toFixed(2)}</td>
                <td style="width: 25%; text-align:right; padding: 2px 0 2px 2px; white-space: nowrap;">${total.toFixed(2)}</td>
            </tr>
        `;
        totalItemsCount = 1;
        totalQtyCount = 1;
    }

    return `
        <!DOCTYPE html>
        <html>
        <head>
            <meta charset="utf-8"/>
            <title>Stitching Bill #${billNo}</title>
            <style>
                * { box-sizing: border-box; margin: 0; padding: 0; }
                @page { margin: 0; size: ${is2Inch ? '58mm' : '80mm'} auto; }
                html { width: ${billWidth}; }
                body {
                    font-family: Arial, "Segoe UI", Helvetica, sans-serif;
                    font-weight: 600;
                    line-height: 1.3;
                    width: ${billWidth};
                    max-width: ${billWidth};
                    margin: 0;
                    padding: 2mm 0 3mm 0;
                    font-size: ${fontSize};
                    color: #000;
                    background: #fff;
                    word-break: break-word;
                    overflow: visible;
                    box-sizing: border-box;
                    -webkit-print-color-adjust: exact;
                }
                img { display: block; margin-left: auto; margin-right: auto; }
                .center { text-align: center; }
                .bold { font-weight: bold; }
                .divider { border-top: 1px dashed #000; margin: 5px 0; width: 100%; }
                table { width: 100%; table-layout: fixed; border-collapse: collapse; font-size: ${is2Inch ? '9.5px' : '10.5px'}; font-weight: 600; }
                th, td { padding: 2px 1px; word-break: break-word; }
                @media print {
                    @page { margin: 0; size: ${is2Inch ? '58mm' : '80mm'} auto; }
                    html, body {
                        width: ${billWidth} !important;
                        max-width: ${billWidth} !important;
                        margin: 0 !important;
                        padding: 2mm 0 3mm 0 !important;
                        overflow: visible !important;
                        box-sizing: border-box !important;
                    }
                }
            </style>
        </head>
        <body>
            <div class="center">
                ${logoSource ? `<img src="${logoSource}" style="max-width: ${is2Inch ? '140px' : '180px'}; max-height: 70px; margin-bottom: 4px; object-fit: contain;" alt="Logo" /><br/>` : ''}
                <div class="bold" style="font-size: ${is2Inch ? '15px' : '19px'}; font-weight: 800; letter-spacing: 0.5px; margin-bottom: 2px;">${shopName}</div>
                ${subName ? `<div style="font-size: ${is2Inch ? '10px' : '12px'}; font-weight: normal; margin-bottom: 2px; color: #000;">${subName}</div>` : ''}
                ${settings?.showContact !== false && address ? `<div>${address}</div>` : ''}
                ${settings?.showContact !== false && phone ? `<div>Ph: ${phone}</div>` : ''}
                ${settings?.showGstNumber !== false && gstin ? `<div>GSTIN: ${gstin}</div>` : ''}
                <div class="bold" style="margin-top: 4px;">STITCHING BILL</div>
            </div>
            <div class="divider"></div>
            <div>
                <div style="display: flex; flex-wrap: wrap; justify-content: space-between; column-gap: 6px; width: 100%;">
                    <span>Bill No: <strong>${billNo}</strong></span>
                    <span style="white-space: nowrap;">Date: ${formatDate(order)}</span>
                </div>
                ${settings?.showPaymentMode !== false ? `<div>Payment: <strong>${paymentMode}</strong></div>` : ''}
                ${customerName && settings?.showCustomerDetails !== false ? `<div>Customer: <strong>${customerName}</strong></div>` : ''}
                ${customerPhone && settings?.showContact !== false ? `<div>Contact : ${customerPhone}</div>` : ''}
                ${deliveryDate ? `<div>Due Date: <strong>${formatShortDate(deliveryDate)}</strong></div>` : ''}
                ${masterTailor ? `<div>Tailor: ${masterTailor}</div>` : ''}
                ${masterCutter ? `<div>Cutter: ${masterCutter}</div>` : ''}
                ${remarks ? `<div>Remarks: <strong>${remarks}</strong></div>` : ''}
            </div>
            <div class="divider"></div>
            <table>
                <thead>
                    <tr style="border-bottom: 1px solid #000;">
                        <th style="width: 38%; text-align:left; padding: 2px 1px;">Item</th>
                        <th style="width: 12%; text-align:center; padding: 2px 1px;">Qty</th>
                        <th style="width: 25%; text-align:right; padding: 2px 0 2px 2px; white-space: nowrap;">Rate</th>
                        <th style="width: 25%; text-align:right; padding: 2px 0 2px 2px; white-space: nowrap;">Amt</th>
                    </tr>
                </thead>
                <tbody>
                    ${itemsHtml}
                </tbody>
            </table>
            <div class="divider"></div>
            <div style="text-align: right; width: 100%;">
                <div style="display: flex; flex-wrap: wrap; justify-content: space-between; column-gap: 6px; width: 100%;">
                    <span style="white-space: nowrap;">Items: ${totalItemsCount} (Qty: ${totalQtyCount})</span>
                    <span style="white-space: nowrap;">Subtotal: ${total.toFixed(2)}</span>
                </div>
                <div class="bold" style="font-size: ${is2Inch ? '12px' : '14px'}; font-weight: 800; margin-top: 4px;">NET TOTAL: Rs. ${total.toFixed(2)}</div>
                <div>Advance Paid: ${advancePaid.toFixed(2)}</div>
                <div class="bold" style="color: #000; margin-top: 2px;">Balance Due: Rs. ${balanceAmount.toFixed(2)}</div>
            </div>
            <div class="divider"></div>
            ${upiQrHtml(getUpiPayment(balanceAmount, order.tokenNumber || order.orderNumber || order.billNo), is2Inch ? 32 : 38)}
            ${settings?.showThankYou !== false ? `
                <div class="center" style="font-size: 11px;">
                    <div>THANK YOU ! VISIT AGAIN</div>
                    <div>Powered by ProBloom</div>
                </div>
            ` : ''}
        </body>
        </html>
    `;
}

function printViaBrowserIframe(htmlContent) {
    const iframe = document.createElement('iframe');
    iframe.style.position = 'fixed';
    iframe.style.right = '0';
    iframe.style.bottom = '0';
    iframe.style.width = '0px';
    iframe.style.height = '0px';
    iframe.style.border = 'none';
    document.body.appendChild(iframe);

    const doc = iframe.contentWindow.document;
    doc.open();
    doc.write(htmlContent);
    doc.close();

    let printed = false;
    const triggerPrint = () => {
        if (printed) return;
        printed = true;
        try {
            iframe.contentWindow.focus();
            iframe.contentWindow.print();
        } catch (err) {
            console.warn('Iframe print failed:', err);
        }
        setTimeout(() => {
            try { document.body.removeChild(iframe); } catch (e) { }
        }, 3000);
    };

    iframe.onload = triggerPrint;
    setTimeout(triggerPrint, 350);
}

// ─────────────────────────────────────────────────────────────────────────────
// TEST PRINT — from PrinterSettingsModal "Test" button
// ─────────────────────────────────────────────────────────────────────────────
export async function testPrint(connectionType, options = {}) {
    const settings = getPrinterSettings();

    if (connectionType === 'imin_builtin') return await iMinTestPrint();
    if (connectionType === 'bluetooth') return await bluetoothTestPrint(options.btAddress || settings.btPrinterAddress);
    if (connectionType === 'mini_bt') return await miniBluetoothTestPrint(options.btAddress || settings.btPrinterAddress);

    // USB / OS Default — handled in JS / Electron
    if (connectionType === 'usb' || connectionType === 'default') {
        const rawTargetPrinter = options.printerName || settings.billPrinterName || '';
        const targetPrinter = rawTargetPrinter.replace(/\s*\(Default\)/i, '').trim();

        // 1. Generate RAW ESC/POS test page bytes
        let testBytes = null;
        let rawBase64 = null;
        try {
            testBytes = await buildUsbTestBytes();
            if (testBytes && testBytes.length > 0) {
                rawBase64 = bytesToBase64(testBytes);
            }
        } catch (errBytes) {
            console.warn('Error generating test bytes:', errBytes);
        }

        // 2. Electron Silent Print (supports RAW Base64 spooling + HTML fallback)
        if (window.electronAPI && typeof window.electronAPI.printSilent === 'function') {
            try {
                const res = await window.electronAPI.printSilent({
                    deviceName: targetPrinter,
                    rawBase64: rawBase64,
                    html: `
                        <div style="font-family: monospace, sans-serif; width: 280px; padding: 15px; margin: 0 auto; text-align: center;">
                            <h2 style="margin: 0 0 5px 0;">** TEST PRINT **</h2>
                            <h3 style="margin: 0 0 10px 0;">ProBloom Thermal POS</h3>
                            <p style="margin: 8px 0; border-top: 1px dashed #000; border-bottom: 1px dashed #000; padding: 8px 0;">
                                Printer: <strong>${targetPrinter || 'Default OS Printer'}</strong><br/>
                                Connection: <strong>USB / OS Spooler</strong>
                            </p>
                            <p style="font-size: 12px; margin-top: 10px;">
                                If you can read this test page, your USB / OS printer is working correctly!
                            </p>
                            <p style="font-size: 11px; margin-top: 15px;">Powered by ProBloom</p>
                        </div>
                    `
                });
                if (res && res.success) return res;
            } catch (e) {
                console.warn('Electron silent test print notice:', e);
            }
        }

        // 3. Direct Local OS Print Handler (/os-print) - RAW ESC/POS via Winspool
        if (rawBase64) {
            try {
                const resp = await fetch('/os-print', {
                    method: 'POST',
                    headers: { 'Content-Type': 'application/json' },
                    body: JSON.stringify({
                        printerName: targetPrinter,
                        rawBase64: rawBase64
                    })
                });
                if (resp.ok) {
                    const data = await resp.json();
                    if (data && data.success) return data;
                }
            } catch (e) {
                console.warn('Local /os-print fetch notice:', e);
            }
        }

        // 4. USB device write fallback (native Android OTG or WebUSB)
        if (testBytes) {
            try {
                await usbWrite(testBytes);
                return { success: true, message: 'Test page sent to USB printer successfully!' };
            } catch (e) {
                console.warn('USB test print failed:', e);
                if (hasNativeUsbBridge()) {
                    return { success: false, message: formatUsbErrorInJs(e.message || e) };
                }
            }
        }

        // 4. Browser IFrame Print Fallback (Desktop Browser ONLY)
        try {
            printViaBrowserIframe(`
                <div style="font-family: monospace, sans-serif; width: 280px; padding: 15px; margin: 0 auto; text-align: center;">
                    <h2 style="margin: 0 0 5px 0;">** TEST PRINT **</h2>
                    <h3 style="margin: 0 0 10px 0;">ProBloom Thermal POS</h3>
                    <p style="margin: 8px 0; border-top: 1px dashed #000; border-bottom: 1px dashed #000; padding: 8px 0;">
                        Printer: <strong>${targetPrinter || 'Default Printer'}</strong>
                    </p>
                    <p style="font-size: 12px; margin-top: 10px;">If you can read this test page, your printer is working correctly!</p>
                    <p style="font-size: 11px; margin-top: 15px;">Powered by ProBloom</p>
                </div>
            `);
            return { success: true, message: 'Test print sent to browser print dialog.' };
        } catch (e) {
            return { success: false, message: e.message };
        }
    }

    try {
        const res = await api.post('print/test', {
            connectionType,
            printerIp: options.printerIp || settings.counterPrinterIp || settings.kitchenPrinterIp,
            printerName: options.printerName || settings.billPrinterName || '',
        });
        return res.data;
    } catch (e) {
        return { success: false, message: e.response?.data?.message || e.message };
    }
}

// ─────────────────────────────────────────────────────────────────────────────
// LIST OS PRINTERS (USB / Default) — JS-only OS & WebUSB printer detection
// ─────────────────────────────────────────────────────────────────────────────
export async function listOsPrinters() {
    const printerMap = new Map(); // key: printer name, value: { name, displayName, isDefault }

    const addPrinter = (name, displayName, isDefault = false) => {
        if (!name) return;
        const cleanName = String(name).trim();
        if (!cleanName) return;

        const existing = printerMap.get(cleanName);
        if (!existing || isDefault) {
            printerMap.set(cleanName, {
                name: cleanName,
                displayName: displayName || (isDefault ? `${cleanName} (Default)` : cleanName),
                isDefault: isDefault || (existing ? existing.isDefault : false)
            });
        }
    };

    // 1. Electron IPC Detection (Native OS Printers in Desktop App)
    if (window.electronAPI && typeof window.electronAPI.getPrinters === 'function') {
        try {
            const rawPrinters = await window.electronAPI.getPrinters();
            if (Array.isArray(rawPrinters)) {
                rawPrinters.forEach(p => {
                    if (typeof p === 'string') {
                        addPrinter(p, p, false);
                    } else if (p && p.name) {
                        addPrinter(p.name, p.displayName || (p.isDefault ? `${p.name} (Default)` : p.name), !!p.isDefault);
                    }
                });
            }
        } catch (e) {
            console.warn('Electron API printer fetch error:', e);
        }
    }

    // 2. Direct Local OS Printers Endpoint (/os-printers)
    try {
        const response = await fetch('/os-printers');
        if (response.ok) {
            const data = await response.json();
            if (data && Array.isArray(data.printers)) {
                data.printers.forEach(p => {
                    if (typeof p === 'string') {
                        addPrinter(p, p, false);
                    } else if (p && p.name) {
                        addPrinter(p.name, p.displayName || (p.isDefault ? `${p.name} (Default)` : p.name), !!p.isDefault);
                    }
                });
            }
        }
    } catch (e) {
        // Ignored safely
    }

    // Backend printer list endpoint is omitted to avoid 404 console errors on hosts without /api/print/list

    // 3. WebUSB API Detection (Connected raw USB devices in Chrome/Edge)
    if (navigator.usb && typeof navigator.usb.getDevices === 'function') {
        try {
            const usbDevices = await navigator.usb.getDevices();
            usbDevices.forEach(d => {
                const name = d.productName || d.manufacturerName || (d.vendorId ? `USB Printer (${d.vendorId}:${d.productId})` : null);
                if (name) addPrinter(name, name, false);
            });
        } catch (e) {
            console.warn('WebUSB device list error:', e);
        }
    }

    // 4. Web Serial API Detection
    if (navigator.serial && typeof navigator.serial.getPorts === 'function') {
        try {
            const serialPorts = await navigator.serial.getPorts();
            serialPorts.forEach((p, idx) => {
                const info = p.getInfo ? p.getInfo() : {};
                const name = info.usbVendorId ? `USB Serial Printer (${info.usbVendorId}:${info.usbProductId || ''})` : `Serial Port ${idx + 1}`;
                addPrinter(name, name, false);
            });
        } catch (e) {
            console.warn('Web Serial port list error:', e);
        }
    }

    // 5. Saved & Cached Printers in LocalStorage
    try {
        const storedSettings = JSON.parse(localStorage.getItem('km_printer_settings') || '{}');
        if (storedSettings.billPrinterName) addPrinter(storedSettings.billPrinterName, storedSettings.billPrinterName, false);
        if (storedSettings.kotPrinterName) addPrinter(storedSettings.kotPrinterName, storedSettings.kotPrinterName, false);
        const cached = JSON.parse(localStorage.getItem('km_detected_printers') || '[]');
        if (Array.isArray(cached)) {
            cached.forEach(p => {
                if (typeof p === 'string') addPrinter(p, p, false);
                else if (p && p.name) addPrinter(p.name, p.displayName, p.isDefault);
            });
        }
    } catch (e) { }

    const finalList = Array.from(printerMap.values());
    if (finalList.length > 0) {
        try {
            localStorage.setItem('km_detected_printers', JSON.stringify(finalList));
        } catch (e) { }
    }
    return finalList;
}



// ─────────────────────────────────────────────────────────────────────────────
// iMIN BUILT-IN PRINTER HELPERS (iMin D1 — WebView SDK)
// Docs: https://developer.imin.sg/en/resource/api
// ─────────────────────────────────────────────────────────────────────────────

async function iMinPrintKOT(order) {
    const sdk = getIMin();
    if (!sdk) return { success: false, message: 'iMin SDK not available. Are you running on the iMin device APK?' };

    try {
        sdk.printerInit();
        sdk.setAlignment(1); // center
        sdk.setTextSizeMultiple(1, 1);
        sdk.printText('KOT\n');
        sdk.setAlignment(0); // left
        sdk.printText('--------------------------------\n');
        sdk.printText(`Order: ${order.orderNumber || order._id || 'N/A'}\n`);
        sdk.printText(`Loc  : ${getDisplayName(order)}\n`);
        sdk.printText(`Date : ${formatDeviceDateTime(order)}\n`);
        if (order.waiterName) sdk.printText(`Staff: ${order.waiterName}\n`);
        sdk.printText('--------------------------------\n');
        sdk.setTextSizeMultiple(1, 1);

        const user = JSON.parse(localStorage.getItem('km_user') || '{}');
        const printLang = order.printLang || localStorage.getItem('printLanguage') || user.printLanguage || 'en';

        (order.items || []).forEach(item => {
            const qty = Math.round(item.quantity || 1);
            const tName = item.tamilName || null;
            const displayName = (printLang === 'ta' && tName) ? tName : (item.name || '');
            sdk.printText(`${displayName.substring(0, 24).padEnd(24)} x${qty}\n`);
            if (item.notes) sdk.printText(`  *${item.notes}\n`);
        });

        sdk.printText('--------------------------------\n');
        sdk.printAndFeedPaper(100);
        sdk.cutPaper(1);
        return { success: true, message: 'KOT printed on iMin built-in printer' };
    } catch (e) {
        return { success: false, message: `iMin KOT error: ${e.message}` };
    }
}

async function iMinPrintBill(order, paperWidth = 58) {
    const sdk = getIMin();
    if (!sdk) return { success: false, message: 'iMin SDK not available. Are you running on the iMin device APK?' };

    try {
        const user = JSON.parse(localStorage.getItem('km_user') || '{}');
        const gstDetails = getEffectiveGstDetails(order);
        const printGst = gstDetails.isGstActive;

        sdk.printerInit();
        const settings = getPrinterSettings();
        if (settings.printLogoOnBill && settings.logoUrl) {
            try {
                sdk.setAlignment(1);
                const pWidth = paperWidth === 80 ? 576 : 384;
                const processed = await processLogoForThermalCanvas(settings.logoUrl, pWidth);
                if (typeof sdk.printSingleBitmap === 'function') {
                    sdk.printSingleBitmap(processed.dataUrl);
                }
            } catch (e) {
                console.warn('iMin logo print error:', e);
            }
        }
        sdk.setAlignment(1); // center
        sdk.setTextSizeMultiple(1, 1);
        sdk.printText((user.restaurantName || 'RESTAURANT') + '\n');
        const subNameImin = settings.shopSubName || user.subName || user.shopSubName || '';
        if (subNameImin) {
            sdk.setTextSizeMultiple(0, 0); // normal size
            sdk.printText(subNameImin + '\n');
        }

        sdk.setAlignment(0);
        if (settings.showContact !== false) {
            if (user.address) sdk.printText(user.address + '\n');
            if (user.phone || user.mobile) sdk.printText('Ph: ' + (user.phone || user.mobile) + '\n');
        }
        const gstinVal = user.gstNumber || user.gstin || user.gstNo || '';
        if (settings.showGstNumber !== false && gstinVal) sdk.printText('GSTIN: ' + gstinVal + '\n');
        sdk.printText('--------------------------------\n');
        sdk.setAlignment(1);
        sdk.printText(resolveBillTitle(order, printGst) + '\n');
        sdk.setAlignment(0);
        sdk.printText('--------------------------------\n');
        sdk.printText(`Bill   : ${order.orderNumber || order.billNo || order._id}\n`);
        sdk.printText(`Date   : ${formatDeviceDateTime(order)}\n`);
        const targetShopName = order.shopName || order.customerName || order.partyName || order.shop?.name || order.customer || '';
        if (targetShopName && settings.showCustomerDetails !== false) {
            const w = paperWidth === 80 ? 48 : 32;
            const shopLines = wrapTextLines('Shop   : ', targetShopName, w);
            shopLines.forEach(line => sdk.printText(line));
        }
        const billerName = order.billerName || order.employeeName || order.serverName || order.cashierName || order.biller || user.name || user.username || 'Admin';
        if (billerName && settings.showBillerName !== false) {
            sdk.printText(`Biller : ${String(billerName).substring(0, 24)}\n`);
        }
        sdk.printText('--------------------------------\n');
        sdk.printText(`${'Item'.padEnd(19)} ${'Qty'.padStart(4)} ${'Amt'.padStart(8)}\n`);
        sdk.printText('--------------------------------\n');

        const printLang = order.printLang || localStorage.getItem('printLanguage') || user.printLanguage || 'en';

        (order.items || []).forEach(item => {
            const rawQty = Math.abs(item.quantity || item.qty || 1);
            const isRet = item.itemType === 'RETURN' || item.isReturn || item.type === 'RETURN' || (item.name && item.name.toLowerCase().includes('(return)')) || (Number(item.quantity || item.qty || 0) < 0);
            const isFr = item.itemType === 'FREE' || item.isFree || item.type === 'FREE' || (item.name && item.name.toLowerCase().includes('(free)'));
            const price = item.price || 0;
            const amtVal = isFr ? 0 : (isRet ? -(rawQty * price) : (rawQty * price));

            const tName = item.tamilName || null;
            let displayName = (printLang === 'ta' && tName) ? tName : (item.name || '');
            if (isRet && !displayName.toLowerCase().includes('(return)')) {
                displayName += printLang === 'ta' ? ' (திரும்ப பெறப்பட்டது)' : ' (RETURN)';
            }
            const name = displayName.substring(0, 16).padEnd(16);

            let fQty = formatBillQuantity(rawQty, item);
            if (isRet) fQty = `-${fQty}`;
            const qtyStr = fQty.padStart(7);
            sdk.printText(`${name}${qtyStr} ${String(amtVal.toFixed(2)).padStart(8)}\n`);
        });

        sdk.printText('--------------------------------\n');
        sdk.setAlignment(2); // right
        const subtotal = order.subtotal || 0;
        const discount = order.discountAmount || 0;
        const tax = printGst ? (order.taxAmount || 0) : 0;
        const total = subtotal + tax - discount;
        sdk.printText(`Subtotal: ${subtotal.toFixed(2)}\n`);
        if (printGst && tax > 0) {
            const halfTax = (tax / 2).toFixed(2);
            const sgstLbl = paperWidth === 58 ? gstDetails.sgstLabel2Inch : gstDetails.sgstLabel3Inch;
            const cgstLbl = paperWidth === 58 ? gstDetails.cgstLabel2Inch : gstDetails.cgstLabel3Inch;
            sdk.printText(`${sgstLbl}:  ${halfTax}\n`);
            sdk.printText(`${cgstLbl}:  ${halfTax}\n`);
        }
        if (discount > 0) sdk.printText(`Discount: -${discount.toFixed(2)}\n`);
        sdk.printText('--------------------------------\n');
        sdk.setTextSizeMultiple(1, 1);
        sdk.printText(`TOTAL: ${total.toFixed(2)}\n`);
        sdk.printText('--------------------------------\n');
        const { freeQty, returnQty, returnTotalAmountStr, freeQtyStr, returnQtyStr } = getFreeAndReturnQty(order);
        if (freeQty > 0) sdk.printText(`Free Qty    : ${freeQtyStr}\n`);
        if (returnQty > 0) {
            sdk.printText(`Return Qty  : ${returnQtyStr}\n`);
            sdk.printText(`Return Total: (-) ${returnTotalAmountStr}\n`);
        }
        if (freeQty > 0 || returnQty > 0) sdk.printText('--------------------------------\n');
        sdk.setAlignment(1);
        const payLabel = (order.paymentMethod || order.payment || 'CASH').toUpperCase();
        if (settings.showPaymentMode !== false) {
            sdk.printText(`PAYMENT MODE : ${payLabel}\n`);
            sdk.printText('--------------------------------\n');
        }

        const cName = order.customerName || order.shopName || order.partyName || order.shop?.name || order.customer || '';
        const cPhone = order.customerPhone || order.shopPhone || '';
        const tot = Number(order.total ?? order.grandTotal ?? 0);
        const isPaidStatusIMin = (order.paymentStatus || '').toUpperCase() === 'PAID' || payLabel !== 'CREDIT';

        const paid = (order.paidAmount !== undefined && order.paidAmount !== null && Number(order.paidAmount) > 0)
            ? Number(order.paidAmount)
            : ((order.amountPaid !== undefined && order.amountPaid !== null && Number(order.amountPaid) > 0)
                ? Number(order.amountPaid)
                : (isPaidStatusIMin ? tot : 0));

        const due = (order.balanceAmount !== undefined && order.balanceAmount !== null && !isPaidStatusIMin)
            ? Number(order.balanceAmount)
            : Math.max(0, tot - paid);

        const oldCredit = Number(order.oldCredit ?? order.previousBalance ?? 0);
        const totalCredit = due + oldCredit;

        const hasCustInfoIMin = settings.showCustomerDetails && (cName || cPhone);
        const hasCreditInfoIMin = settings.showCreditInfo || due > 0 || oldCredit > 0 || payLabel === 'CREDIT';

        if (hasCustInfoIMin || hasCreditInfoIMin) {
            sdk.printText('Customer Details\n');
            if (settings.showCustomerDetails) {
                const w = paperWidth === 80 ? 48 : 32;
                const cNameLines = wrapTextLines('Name         : ', cName || 'Customer', w);
                cNameLines.forEach(line => sdk.printText(line));
                if (settings.showContact !== false) sdk.printText(`Contact      : ${cPhone || 'N/A'}\n`);
            }
            sdk.printText(`Paid Amount  : ${paid.toFixed(2)}\n`);
            sdk.printText(`Pending Due  : ${due.toFixed(2)}\n`);
            if (oldCredit > 0 || settings.showCreditInfo) {
                sdk.printText(`Old Credit   : ${oldCredit.toFixed(2)}\n`);
            }
            if (totalCredit > 0 || oldCredit > 0 || settings.showCreditInfo) {
                sdk.printText(`Total Credit : ${totalCredit.toFixed(2)}\n`);
            }
            sdk.printText('--------------------------------\n');
        }

        const upi = getUpiPayment(total, order.orderNumber || order.billNo, order.paidAmount ?? order.amountPaid);
        if (upi) {
            sdk.setAlignment(1);
            sdk.printText(`SCAN & PAY Rs. ${upi.amount.toFixed(2)}\n`);
            if (typeof sdk.printSingleBitmap === 'function') sdk.printSingleBitmap(upiQrDataUrl(upi.uri, paperWidth === 80 ? 340 : 270));
            else if (typeof sdk.printQrCode === 'function') sdk.printQrCode(upi.uri);
            sdk.printText(`\nUPI ID: ${upi.upiId}\n`);
            if (upi.mobile) sdk.printText(`UPI Mobile: ${upi.mobile}\n`);
        }
        if (settings.showThankYou !== false) {
            sdk.printText('\nTHANK YOU ! VISIT AGAIN\n');
        }
        sdk.printAndFeedPaper(100);
        sdk.cutPaper(1);
        return { success: true, message: 'Bill printed on iMin built-in printer' };
    } catch (e) {
        return { success: false, message: `iMin Bill error: ${e.message}` };
    }
}

async function iMinTestPrint() {
    const sdk = getIMin();
    if (!sdk) return { success: false, message: 'iMin SDK not available. Are you running on the iMin device APK?' };
    try {
        sdk.printerInit();
        sdk.setAlignment(1);
        sdk.setTextSizeMultiple(1, 1);
        sdk.printText('TEST PRINT\n');
        sdk.setAlignment(0);
        sdk.printText('--------------------------------\n');
        sdk.printText('ProBloom POS System\n');
        sdk.printText('iMin D1 Built-in Printer\n');
        sdk.printText('--------------------------------\n');
        sdk.printText('If you can read this,\nyour printer is working!\n');
        sdk.printText('--------------------------------\n');
        sdk.printAndFeedPaper(100);
        sdk.cutPaper(1);
        return { success: true, message: 'Test print sent to iMin built-in printer' };
    } catch (e) {
        return { success: false, message: `iMin test error: ${e.message}` };
    }
}

// ─────────────────────────────────────────────────────────────────────────────
// BLUETOOTH PRINTER HELPERS (Web Bluetooth API)
// ─────────────────────────────────────────────────────────────────────────────

// ─────────────────────────────────────────────────────────────────────────────
// Web Bluetooth helpers (Chrome/Edge on desktop or Android browser)
// ─────────────────────────────────────────────────────────────────────────────
let _btDevice = null;
let _btCharacteristic = null;

// BT printer service/char UUIDs for common ESC/POS printers
const BT_SERVICE_UUID = '000018f0-0000-1000-8000-00805f9b34fb';
const BT_CHAR_UUID = '00002af1-0000-1000-8000-00805f9b34fb';

export const COMMON_BT_SERVICES = [
    '000018f0-0000-1000-8000-00805f9b34fb', // Standard thermal printer service
    '49535343-fe7d-4ae5-8fa9-9fafd205e455', // ISSC transparent UART service
    '0000e781-0000-1000-8000-00805f9b34fb',
    '0000ff00-0000-1000-8000-00805f9b34fb',
    '0000fee7-0000-1000-8000-00805f9b34fb',
    '0000ae00-0000-1000-8000-00805f9b34fb',
    '0000af00-0000-1000-8000-00805f9b34fb',
];

export async function pairWebBluetoothPrinter() {
    if (!navigator.bluetooth) throw new Error('Bluetooth not supported in this browser. Use Chrome or Edge.');
    const device = await navigator.bluetooth.requestDevice({
        acceptAllDevices: true,
        optionalServices: COMMON_BT_SERVICES,
    });
    if (device) {
        _btDevice = device;
        const entry = {
            name: device.name || 'Bluetooth Printer',
            address: device.name || device.id,
            id: device.id,
        };
        try {
            const stored = JSON.parse(localStorage.getItem('km_paired_bt_devices') || '[]');
            const updated = [entry, ...stored.filter(s => s.address !== entry.address && s.id !== entry.id)];
            localStorage.setItem('km_paired_bt_devices', JSON.stringify(updated));
        } catch (_) {}
        return entry;
    }
    return null;
}

async function getBtCharacteristic() {
    if (_btCharacteristic && _btDevice?.gatt?.connected) return _btCharacteristic;
    if (!navigator.bluetooth) throw new Error('Bluetooth not supported in this browser. Use the ProBloom APK on the iMin device.');

    const settings = getPrinterSettings();
    const targetAddress = settings.btPrinterAddress;

    // Check if we can reuse an already permitted device without prompt
    if (!_btDevice && navigator.bluetooth.getDevices && targetAddress) {
        try {
            const devices = await navigator.bluetooth.getDevices();
            const matched = devices.find(d => d.id === targetAddress || d.name === targetAddress);
            if (matched) _btDevice = matched;
        } catch (_) {}
    }

    if (!_btDevice) {
        _btDevice = await navigator.bluetooth.requestDevice({
            acceptAllDevices: true,
            optionalServices: COMMON_BT_SERVICES,
        });
    }

    if (!_btDevice.gatt.connected) {
        await _btDevice.gatt.connect();
    }
    const server = _btDevice.gatt;

    _btDevice.addEventListener('gattserverdisconnected', () => {
        _btCharacteristic = null;
    });

    // Iterate through common thermal printer services to find writable characteristic
    for (const sUuid of COMMON_BT_SERVICES) {
        try {
            const service = await server.getPrimaryService(sUuid);
            const chars = await service.getCharacteristics();
            const writeChar = chars.find(c => c.properties.write || c.properties.writeWithoutResponse);
            if (writeChar) {
                _btCharacteristic = writeChar;
                return _btCharacteristic;
            }
        } catch (_) {}
    }

    // Default fallback
    const service = await server.getPrimaryService(BT_SERVICE_UUID);
    _btCharacteristic = await service.getCharacteristic(BT_CHAR_UUID);
    return _btCharacteristic;
}

async function webBtWrite(data) {
    const char = await getBtCharacteristic();
    const bytes = typeof data === 'string'
        ? new TextEncoder().encode(data)
        : data;
    // Web BT has 512-byte MTU limit — chunk it
    const CHUNK = 200;
    for (let i = 0; i < bytes.length; i += CHUNK) {
        await char.writeValue(bytes.slice(i, i + CHUNK));
    }
}

/** Check if a string contains Tamil Unicode characters (U+0B80 to U+0BFF) */
export function hasTamilText(str) {
    if (!str || typeof str !== 'string') return false;
    return /[\u0B80-\u0BFF]/.test(str);
}

/** Check if a string contains non-ASCII characters */
export function hasNonAsciiText(str) {
    if (!str || typeof str !== 'string') return false;
    return /[^\x00-\x7F]/.test(str);
}

/** Clean/sanitize non-ASCII characters to safe ASCII for raw ESC/POS text mode */
export function sanitizeAscii(str) {
    if (!str || typeof str !== 'string') return '';
    return str.replace(/[^\x00-\x7F]/g, ' ').replace(/\s+/g, ' ').trim();
}

/**
 * Transliterate Tamil Unicode text into English phonetics.
 * Used when the ESC/POS printer cannot render Tamil Unicode glyphs.
 */
function tamilToEnglish(str) {
    if (!str) return '';
    const map = {
        'அ': 'a', 'ஆ': 'aa', 'இ': 'i', 'ஈ': 'ee', 'உ': 'u', 'ஊ': 'oo', 'எ': 'e', 'ஏ': 'ae',
        'ஐ': 'ai', 'ஒ': 'o', 'ஓ': 'oh', 'ஔ': 'au', 'ஃ': 'ah',
        'க்': 'k', 'ங்': 'ng', 'ச்': 'ch', 'ஞ்': 'nj', 'ட்': 't', 'ண்': 'n', 'த்': 'th',
        'ந்': 'n', 'ப்': 'p', 'ம்': 'm', 'ய்': 'y', 'ர்': 'r', 'ல்': 'l', 'வ்': 'v',
        'ழ்': 'zh', 'ள்': 'l', 'ற்': 'tr', 'ன்': 'n', 'ஜ்': 'j', 'ஷ்': 'sh', 'ஸ்': 's', 'ஹ்': 'h',
        'க': 'ka', 'கா': 'kaa', 'கி': 'ki', 'கீ': 'kee', 'கு': 'ku', 'கூ': 'koo', 'கெ': 'ke', 'கே': 'kae', 'கை': 'kai', 'கொ': 'ko', 'கோ': 'koh', 'கௌ': 'kau',
        'ங': 'nga', 'ச': 'sa', 'சா': 'saa', 'சி': 'si', 'சீ': 'see', 'சு': 'su', 'சூ': 'soo', 'செ': 'se', 'சே': 'sae', 'சை': 'sai', 'சொ': 'so', 'சோ': 'soh',
        'ஞ': 'nya', 'ட': 'da', 'டா': 'daa', 'டி': 'di', 'டீ': 'dee', 'டு': 'du', 'டூ': 'doo', 'டெ': 'de', 'டே': 'dae', 'டை': 'dai', 'டொ': 'do', 'டோ': 'doh',
        'ண': 'na', 'த': 'tha', 'தா': 'thaa', 'தி': 'thi', 'தீ': 'thee', 'து': 'thu', 'தூ': 'thoo', 'தெ': 'the', 'தே': 'thae', 'தை': 'thai', 'தொ': 'tho', 'தோ': 'thoh',
        'ந': 'na', 'ப': 'pa', 'பா': 'paa', 'பி': 'pi', 'பீ': 'pee', 'பு': 'pu', 'பூ': 'poo', 'பெ': 'pe', 'பே': 'pae', 'பை': 'pai', 'பொ': 'po', 'போ': 'poh',
        'ம': 'ma', 'மா': 'maa', 'மி': 'mi', 'மீ': 'mee', 'மு': 'mu', 'மூ': 'moo', 'மெ': 'me', 'மே': 'mae', 'மை': 'mai', 'மொ': 'mo', 'மோ': 'moh',
        'ய': 'ya', 'யா': 'yaa', 'யி': 'yi', 'யீ': 'yee', 'யு': 'yu', 'யூ': 'yoo', 'யெ': 'ye', 'யே': 'yae', 'யொ': 'yo', 'யோ': 'yoh',
        'ர': 'ra', 'ரா': 'raa', 'ரி': 'ri', 'ரீ': 'ree', 'ரு': 'ru', 'ரூ': 'roo', 'ரெ': 're', 'ரே': 'rae', 'ரை': 'rai', 'ரொ': 'ro', 'ரோ': 'roh',
        'ல': 'la', 'லா': 'laa', 'லி': 'li', 'லீ': 'lee', 'லு': 'lu', 'லூ': 'loo', 'லெ': 'le', 'லே': 'lae', 'லை': 'lai', 'லொ': 'lo', 'லோ': 'loh',
        'வ': 'va', 'வா': 'vaa', 'வி': 'vi', 'வீ': 'vee', 'வு': 'vu', 'வூ': 'voo', 'வெ': 've', 'வே': 'vae', 'வை': 'vai', 'வொ': 'vo', 'வோ': 'voh',
        'ழ': 'zha', 'ழா': 'zhaa', 'ழி': 'zhi', 'ழீ': 'zhee', 'ழு': 'zhu', 'ழூ': 'zhoo', 'ழெ': 'zhe', 'ழே': 'zhae', 'ழை': 'zhai', 'ழொ': 'zho', 'ழோ': 'zhoh',
        'ள': 'la', 'ளா': 'laa', 'ளி': 'li', 'ளீ': 'lee', 'ளு': 'lu', 'ளூ': 'loo', 'ளெ': 'le', 'ளே': 'lae', 'ளை': 'lai', 'ளொ': 'lo', 'ளோ': 'loh',
        'ற': 'tra', 'றா': 'traa', 'றி': 'tri', 'றீ': 'tree', 'று': 'tru', 'றூ': 'troo', 'றெ': 'tre', 'றே': 'trae', 'றை': 'trai', 'றொ': 'tro', 'றோ': 'troh',
        'ன': 'na', 'னா': 'naa', 'னி': 'ni', 'னீ': 'nee', 'னு': 'nu', 'னூ': 'noo', 'னெ': 'ne', 'னே': 'nae', 'னை': 'nai', 'னொ': 'no', 'னோ': 'noh',
        'ஜ': 'ja', 'ஷ': 'sha', 'ஸ': 'sa', 'ஹ': 'ha',
        '்': '', ' ': ' ', '\n': '\n', ',': ', ', '।': '.',
    };
    // Sort keys by length descending so longer sequences match first
    const keys = Object.keys(map).sort((a, b) => b.length - a.length);
    let result = '';
    let i = 0;
    while (i < str.length) {
        let matched = false;
        for (const key of keys) {
            if (str.startsWith(key, i)) {
                result += map[key];
                i += key.length;
                matched = true;
                break;
            }
        }
        if (!matched) {
            const code = str.charCodeAt(i);
            // Keep ASCII characters as-is; skip other non-ASCII silently
            if (code < 128) result += str[i];
            i++;
        }
    }
    return result.replace(/\s+/g, ' ').trim();
}

/**
 * Safe text for ESC/POS receipts: transliterates Tamil to English phonetics,
 * strips other non-ASCII. Use instead of sanitizeAscii() for user-facing strings
 * like customer names that may contain Tamil characters.
 */
export function safeText(str) {
    if (!str || typeof str !== 'string') return '';
    // Check if string contains Tamil Unicode range (U+0B80–U+0BFF)
    if (/[\u0B80-\u0BFF]/.test(str)) {
        return tamilToEnglish(str);
    }
    return sanitizeAscii(str);
}


// ─────────────────────────────────────────────────────────────────────────────
// ESC/POS RASTER IMAGE GENERATOR (TEXT TO BITMAP)
// ─────────────────────────────────────────────────────────────────────────────
function generateRowBitmapBytes(textObjList, paperWidthDots = 384, darknessLevel = 50) {
    const canvas = document.createElement('canvas');
    canvas.width = paperWidthDots || 384;
    canvas.height = 38;
    const ctx = canvas.getContext('2d', { willReadFrequently: true });

    // Fill crisp white background
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, 0, canvas.width, canvas.height);

    ctx.fillStyle = '#000000';
    ctx.strokeStyle = '#000000';

    const strokeWidth = darknessLevel >= 100 ? 2.2 : (darknessLevel >= 75 ? 1.6 : (darknessLevel <= 25 ? 0 : 1.1));
    const fontWeight = darknessLevel >= 100 ? '900' : (darknessLevel >= 75 ? '800' : (darknessLevel <= 25 ? '400' : '700'));
    ctx.lineWidth = strokeWidth;
    ctx.textBaseline = 'middle';

    for (const item of textObjList) {
        ctx.font = item.font || `${fontWeight} 24px "Noto Sans Tamil", "Mukta Malar", "Latha", "Segoe UI", sans-serif`;
        ctx.textAlign = item.align || 'left';
        ctx.fillStyle = darknessLevel <= 25 ? '#333333' : '#000000';
        ctx.fillText(item.text, item.x, canvas.height / 2 + 2);
        if (darknessLevel > 25 && strokeWidth > 0) {
            ctx.strokeStyle = '#000000';
            ctx.strokeText(item.text, item.x, canvas.height / 2 + 2);
        }
    }

    const imgData = ctx.getImageData(0, 0, canvas.width, canvas.height).data;
    const bytesWidth = Math.ceil(canvas.width / 8);
    const darkThreshold = darknessLevel <= 25 ? 90 : 128;

    // ESC/POS GS v 0 command: GS v 0 0 pL pH yL yH
    const payload = [0x1D, 0x76, 0x30, 0];
    payload.push(bytesWidth & 0xFF);
    payload.push((bytesWidth >> 8) & 0xFF);
    payload.push(canvas.height & 0xFF);
    payload.push((canvas.height >> 8) & 0xFF);

    for (let y = 0; y < canvas.height; y++) {
        for (let xBytes = 0; xBytes < bytesWidth; xBytes++) {
            let b = 0;
            for (let bit = 0; bit < 8; bit++) {
                const x = xBytes * 8 + bit;
                if (x < canvas.width) {
                    const idx = (y * canvas.width + x) * 4;
                    // Check if pixel is dark
                    if (imgData[idx] < darkThreshold) {
                        b |= (1 << (7 - bit));
                    }
                }
            }
            payload.push(b);
        }
    }

    return payload;
}

async function printRowAsImage(textObjList, paperWidthDots, btAddress, darknessLevel = 50) {
    const payload = generateRowBitmapBytes(textObjList, paperWidthDots, darknessLevel);
    await btWrite(new Uint8Array(payload), btAddress);
}

// ─────────────────────────────────────────────────────────────────────────────
// Unified btWrite — routes to: Native Bridge → Cordova → Web Bluetooth
// ─────────────────────────────────────────────────────────────────────────────
let _cordovaBtAddress = null;
let _nativeBtAddress = null;

async function btWrite(data, btAddress) {
    const backend = getBluetoothBackend();

    // Convert any array or Uint8Array or string into a Uint8Array to ensure binary hex sending
    const uint8Data = (data instanceof Uint8Array)
        ? data
        : (Array.isArray(data) ? new Uint8Array(data) : (typeof data === 'string' ? new TextEncoder().encode(data) : new Uint8Array(data || [])));

    if (backend === 'native') {
        // Android APK: use window.BluetoothPrintBridge (RFCOMM/SPP — most reliable)
        const address = btAddress || _nativeBtAddress || getPrinterSettings().btPrinterAddress;
        if (!address) throw new Error('No Bluetooth device address saved. Please enter the printer\'s MAC address in Printer Settings.');
        if (address !== _nativeBtAddress || !window.BluetoothPrintBridge.isConnected()) {
            const result = window.BluetoothPrintBridge.connect(address);
            if (result && result.startsWith('error:')) throw new Error(result.substring(6));
            _nativeBtAddress = address;
        }
        // Always send as hex string to preserve binary ESC/POS byte values
        const hex = Array.from(uint8Data).map(b => b.toString(16).padStart(2, '0').toUpperCase()).join(' ');
        const writeResult = window.BluetoothPrintBridge.printHex(hex);
        if (writeResult && writeResult.startsWith('error:')) throw new Error(writeResult.substring(6));
        return;
    }

    if (backend === 'cordova') {
        // Android APK: use cordova-plugin-bluetooth-serial
        const address = btAddress || _cordovaBtAddress || getPrinterSettings().btPrinterAddress;
        if (address) _cordovaBtAddress = address;
        await ensureCordovaBtConnected(address);
        await btSerialWriteRaw(uint8Data);
        return;
    }

    if (backend === 'web') {
        await webBtWrite(data);
        return;
    }

    throw new Error('Bluetooth adapter not available. On the iMin tablet, make sure the ProBloom APK has Bluetooth permission granted in Settings.');
}

async function bluetoothTestPrint(btAddress) {
    try {
        const ESC_INIT = new Uint8Array([0x1b, 0x40]);
        const CUT = new Uint8Array([0x1d, 0x56, 0x41, 0x10]);
        const backend = getBluetoothBackend();
        if (!backend) throw new Error('No Bluetooth backend available. Bluetooth adapter not found or permission denied.');
        await btWrite(ESC_INIT, btAddress);
        await btWrite('TEST PRINT\n--------------------------------\nProBloom Bluetooth Printer\nIf you can read this, BT works!\n--------------------------------\n\n\n\n', btAddress);
        await btWrite(CUT, btAddress);
        if (backend === 'cordova') await btSerialDisconnect();
        return { success: true, message: 'Bluetooth test print sent successfully!' };
    } catch (e) {
        return { success: false, message: `Bluetooth error: ${e.message}` };
    }
}

async function bluetoothPrintBill(order) {
    const settings = getPrinterSettings();
    const btAddress = settings.btPrinterAddress;
    try {
        const bytes = await buildUsbBillBytes(order);
        await btWrite(bytes, btAddress);

        if (getBluetoothBackend() === 'cordova') await btSerialDisconnect();
        return { success: true, message: 'Bill printed via Bluetooth' };
    } catch (e) {
        if (e.name === 'NotFoundError' || e.message?.includes('User cancelled')) {
            console.warn('Bluetooth pairing cancelled by user.');
            return { success: false, cancelled: true, message: 'Bluetooth pairing cancelled by user.' };
        }
        console.error('Bluetooth Bill error:', e);
        return { success: false, message: `Bluetooth Bill error: ${e.message}` };
    }
}

// ─────────────────────────────────────────────────────────────────────────────
// MINI BLUETOOTH (2-inch) PRINTER HELPERS
// 32-character width template, no staff name, shop info from company profile
// ─────────────────────────────────────────────────────────────────────────────

const MINI_SEP = '--------------------------------\n'; // 32 dashes

async function miniBluetoothTestPrint(btAddress) {
    const settings = getPrinterSettings();
    try {
        const ESC_INIT = new Uint8Array([0x1b, 0x40]);
        const ESC_ALIGN_CENTER = new Uint8Array([0x1b, 0x61, 0x01]);
        const ESC_ALIGN_LEFT = new Uint8Array([0x1b, 0x61, 0x00]);
        const CUT = new Uint8Array([0x1d, 0x56, 0x41, 0x10]);
        const backend = getBluetoothBackend();
        if (!backend) throw new Error('No Bluetooth backend available.');
        await btWrite(ESC_INIT, btAddress);
        if (settings.printLogoOnBill && settings.logoUrl) {
            try {
                const logoBytes = await getProcessedLogoEscPosBytes(settings.logoUrl, 384);
                if (logoBytes) await btWrite(logoBytes, btAddress);
            } catch (e) { console.warn('Mini test print logo error:', e); }
        }
        await btWrite(ESC_ALIGN_CENTER, btAddress);
        await btWrite('TEST PRINT\n', btAddress);
        await btWrite(ESC_ALIGN_LEFT, btAddress);
        await btWrite(MINI_SEP, btAddress);
        await btWrite('ProBloom Mini BT Printer\n', btAddress);
        await btWrite('2-inch thermal — 32 chars/line\n', btAddress);
        await btWrite(MINI_SEP, btAddress);
        await btWrite('If you can read this, BT works!\n', btAddress);
        await btWrite(MINI_SEP, btAddress);
        await btWrite('\n\n\n\n', btAddress);
        await btWrite(CUT, btAddress);
        if (backend === 'cordova') await btSerialDisconnect();
        return { success: true, message: 'Mini BT test print sent!' };
    } catch (e) {
        return { success: false, message: `Mini BT error: ${e.message}` };
    }
}

async function miniBluetoothPrintBill(order) {
    // ── 2-inch Mini Bluetooth Bill Printer ──
    // Uses direct btWrite(Uint8Array) for ESC/POS commands and btWrite(string) for text.
    // Paper Width: 58mm / 56mm — 32 characters per line max width.
    const settings = getPrinterSettings();
    const btAddress = settings.btPrinterAddress;

    // ESC/POS commands as Uint8Array
    const ESC_INIT = new Uint8Array([0x1b, 0x40]);
    const ALIGN_LEFT = new Uint8Array([0x1b, 0x61, 0x00]);
    const ALIGN_CENTER = new Uint8Array([0x1b, 0x61, 0x01]);
    const BOLD_ON = new Uint8Array([0x1b, 0x45, 0x01]);
    const BOLD_OFF = new Uint8Array([0x1b, 0x45, 0x00]);
    const SIZE_NORMAL = new Uint8Array([0x1d, 0x21, 0x00]); // Normal font
    const CUT = new Uint8Array([0x1d, 0x56, 0x41, 0x10]);

    const W = 32;
    const DIV = '-'.repeat(W) + '\n';

    function splitLine(left, right, width = W) {
        const l = String(left || '');
        const r = String(right || '');
        const spaces = Math.max(1, width - l.length - r.length);
        return l + ' '.repeat(spaces) + r + '\n';
    }

    function itemRow(name, qty, rate, total, forceWrap = false) {
        const strName = String(name || '');
        const strQty = String(qty || '');
        const strRate = String(rate || '');
        const strTotal = String(total || '');

        if (strName === 'ITEM_NAME') {
            const c1 = strName.padEnd(12);
            const c2 = strQty.padStart(4);
            const c3 = strRate.padStart(7);
            const c4 = strTotal.padStart(9);
            return c1 + c2 + c3 + c4 + '\n';
        }

        // Single line print if item name fits within column width (<= 12 chars) and wrap is not forced
        if (strName.length <= 12 && !forceWrap) {
            const c1 = strName.padEnd(12);
            const c2 = strQty.padStart(4);
            const c3 = strRate.padStart(7);
            const c4 = strTotal.padStart(9);
            return c1 + c2 + c3 + c4 + '\n';
        }

        // 2-line print for longer names (> 12 chars)
        const line1 = strName + '\n';
        const c1 = ''.padEnd(12);
        const c2 = strQty.padStart(4);
        const c3 = strRate.padStart(7);
        const c4 = strTotal.padStart(9);
        return line1 + c1 + c2 + c3 + c4 + '\n';
    }

    function summaryRow(count, qty, label, val) {
        const c1 = `Items:${count}`.padEnd(8);
        const c2 = `Qty:${Number(qty).toFixed(1)}`.padEnd(9);
        const c3 = String(label).padStart(7);
        const c4 = String(val).padStart(8);
        return c1 + c2 + c3 + c4 + '\n';
    }

    try {
        const user = JSON.parse(localStorage.getItem('km_user') || '{}');
        const gstDetails = getEffectiveGstDetails(order);
        const printGst = gstDetails.isGstActive;

        await btWrite(SIZE_NORMAL, btAddress);

        // ── Logo (384 dots width for 2-inch paper) ──
        const logoSource = settings.logoUrl || user.logoDataUrl || user.logoUrl || user.logo;
        if (settings.printLogoOnBill !== false && logoSource) {
            try {
                const logoBytes = await getProcessedLogoEscPosBytes(logoSource, 384);
                if (logoBytes && logoBytes.length > 0) {
                    await btWrite(ALIGN_CENTER, btAddress);
                    await btWrite(new Uint8Array(logoBytes), btAddress);
                }
            } catch (e) { console.warn('BT 2-inch logo error:', e); }
        }

        // ── Shop Name (centered, bold, normal size, 32 chars max width) ──
        function centerPad(text, width = W) {
            const t = String(text || '');
            const pad = Math.max(0, Math.floor((width - t.length) / 2));
            return ' '.repeat(pad) + t + '\n';
        }

        await btWrite(ALIGN_CENTER, btAddress);
        await btWrite(BOLD_ON, btAddress);
        const shopName = user.restaurantName || user.shopName || 'SHOP';
        await btWrite(centerPad(sanitizeAscii(shopName)), btAddress);
        await btWrite(BOLD_OFF, btAddress);
        const subNameBt = settings.shopSubName || user.subName || user.shopSubName || '';
        if (subNameBt) {
            await btWrite(centerPad(sanitizeAscii(subNameBt)), btAddress);
        }

        // Address / Phone / GSTIN (all centered)
        if (settings.showContact !== false && user.address) {
            await btWrite(centerPad(sanitizeAscii(user.address)), btAddress);
        }
        if (settings.showContact !== false && (user.phone || user.mobile)) {
            await btWrite(centerPad('Ph: ' + sanitizeAscii(user.phone || user.mobile)), btAddress);
        }
        const gstin = user.gstNumber || user.gstin || '';
        if (settings.showGstNumber !== false && gstin) {
            await btWrite(centerPad('GSTIN: ' + gstin), btAddress);
        }

        // Invoice type (centered)
        await btWrite(centerPad(resolveBillTitle(order, printGst)), btAddress);
        await btWrite(ALIGN_LEFT, btAddress);

        // ── Bill Metadata: use device-stamped time; fall back to stored order creation date ──
        const d = getDeviceDate(order.deviceTimestamp || order.deviceDateTime || order.createdAt || order.date || order.orderDate || order);
        const dateStr = formatDeviceDateShort(d);
        const timeStr = formatDeviceTime12(d);
        const billNo = order.orderNumber || order.billNo || order._id || 'N/A';
        const serialNo = order.serialNumber || order.receiptNumber || '1';

        await btWrite(splitLine('SERIAL NO ' + serialNo, dateStr), btAddress);
        await btWrite(splitLine('BILL NO ' + billNo, timeStr), btAddress);

        const rawCustName = order.customerName || order.shopName || order.partyName || order.customer || '';
        if (rawCustName && settings.showCustomerDetails !== false) {
            if (hasTamilText(rawCustName)) {
                try {
                    await printRowAsImage([
                        { text: 'CUSTOMER: ' + rawCustName, x: 0, align: 'left', font: 'bold 20px "Noto Sans Tamil", "Mukta Malar", sans-serif' }
                    ], 384, btAddress);
                } catch (e) {
                    const custLines = wrapTextLines('CUSTOMER: ', safeText(rawCustName), W);
                    for (const cLine of custLines) {
                        await btWrite(cLine, btAddress);
                    }
                }
            } else {
                const custLines = wrapTextLines('CUSTOMER: ', rawCustName, W);
                for (const cLine of custLines) {
                    await btWrite(cLine, btAddress);
                }
            }
        }
        const billerName = order.billerName || order.employeeName || order.serverName || order.cashierName || user.name || user.username || '';
        if (billerName && settings.showBillerName !== false) {
            await btWrite('BILLER: ' + sanitizeAscii(billerName).substring(0, 24) + '\n', btAddress);
        }

        await btWrite(DIV, btAddress);

        // ── Items Header (32-character 12-4-7-9 layout) ──
        await btWrite(BOLD_ON, btAddress);
        const hdr = 'ITEM_NAME'.padEnd(12) + 'QTY'.padStart(4) + 'RATE'.padStart(7) + 'TOTAL'.padStart(9) + '\n';
        await btWrite(hdr, btAddress);
        await btWrite(BOLD_OFF, btAddress);
        await btWrite(DIV, btAddress);

        // ── Items ──
        let itemCount = 0;
        let totalQty = 0;
        const printLang = order.printLang || localStorage.getItem('printLanguage') || user.printLanguage || 'en';

        for (const item of (order.items || [])) {
            const rawName = item.name || item.itemName || '';
            const isFree = item.isFree || item.itemType === 'FREE';
            const isReturn = item.isReturn || item.itemType === 'RETURN' || item.type === 'RETURN' || (Number(item.quantity || item.qty || 0) < 0);
            const rawQty = Math.abs(parseFloat(item.quantity || item.qty || 1));
            const price = parseFloat(item.price || 0);
            const amtVal = isFree ? 0 : rawQty * price;
            let fQty = formatBillQuantity(rawQty, item);
            if (isReturn) fQty = '-' + fQty;
            const amt = isReturn ? '-' + amtVal.toFixed(2) : amtVal.toFixed(2);

            let displayName = rawName;
            if (isFree && !displayName.toLowerCase().includes('(free)')) displayName += ' (FREE)';
            if (isReturn && !displayName.toLowerCase().includes('(return)')) displayName += ' (RETURN)';

            // Tamil items: attempt bitmap canvas image (384-dot 2-inch width), fallback to ASCII row
            if (hasTamilText(displayName) || (printLang === 'ta' && item.tamilName)) {
                const tName = (printLang === 'ta' && item.tamilName) ? item.tamilName : displayName;
                let bitmapOk = false;
                try {
                    await printRowAsImage([
                        { text: tName, x: 0, align: 'left', font: 'bold 20px "Noto Sans Tamil", "Mukta Malar", sans-serif' }
                    ], 384, btAddress);
                    await printRowAsImage([
                        { text: fQty, x: 200, align: 'right', font: 'bold 18px monospace' },
                        { text: price.toFixed(2), x: 290, align: 'right', font: 'bold 18px monospace' },
                        { text: amt, x: 384, align: 'right', font: 'bold 18px monospace' }
                    ], 384, btAddress);
                    bitmapOk = true;
                } catch (bitmapErr) {
                    console.warn('Tamil bitmap print failed, using ASCII fallback:', bitmapErr);
                }
                if (!bitmapOk) {
                    await btWrite(itemRow(sanitizeAscii(tName), fQty, price.toFixed(2), amt), btAddress);
                }
            } else {
                await btWrite(itemRow(sanitizeAscii(displayName), fQty, price.toFixed(2), amt), btAddress);
            }

            if (item.notes) await btWrite('  * ' + sanitizeAscii(item.notes) + '\n', btAddress);
            itemCount++;
            totalQty += isReturn ? -rawQty : rawQty;
        }

        await btWrite(DIV, btAddress);

        // ── Summary: recalculate subtotal from item prices (order.subtotal from DB is pre-tax base) ──
        let computedSubtotal = 0;
        (order.items || []).forEach(item => {
            const isFree2 = item.itemType === 'FREE' || item.isFree || item.type === 'FREE' || (item.name || '').toLowerCase().includes('(free)');
            const isReturn2 = item.itemType === 'RETURN' || item.isReturn || item.type === 'RETURN' || (Number(item.quantity || item.qty || 0) < 0);
            const qty2 = Math.abs(parseFloat(item.quantity || item.qty || 1));
            const rate2 = parseFloat(item.price || 0);
            const amt2 = isFree2 ? 0 : qty2 * rate2;
            if (isReturn2) computedSubtotal -= amt2;
            else computedSubtotal += amt2;
        });
        const discount = parseFloat(order.discountAmount || 0);
        const tax = printGst ? gstDetails.taxAmount : 0;
        const grandTotal = computedSubtotal + tax - discount;
        const roundedTotal = Math.round(grandTotal);
        const roundOff = roundedTotal - grandTotal;

        await btWrite(summaryRow(itemCount, totalQty, 'SUB TTL', computedSubtotal.toFixed(2)), btAddress);

        if (discount > 0) await btWrite(splitLine('DISCOUNT', '(-) ' + discount.toFixed(2)), btAddress);
        if (printGst && tax > 0) {
            const halfTax = (tax / 2).toFixed(2);
            await btWrite(splitLine(gstDetails.sgstLabel2Inch, '(+) ' + halfTax), btAddress);
            await btWrite(splitLine(gstDetails.cgstLabel2Inch, '(+) ' + halfTax), btAddress);
        }
        if (Math.abs(roundOff) > 0.001) {
            const sign = roundOff > 0 ? '(+) ' : '(-) ';
            await btWrite(splitLine('ROUND OFF', sign + Math.abs(roundOff).toFixed(2)), btAddress);
        }

        await btWrite(DIV, btAddress);

        // ── NET TOTAL (bold, 32 chars) ──
        await btWrite(BOLD_ON, btAddress);
        await btWrite(splitLine('NET TOTAL', roundedTotal.toFixed(2)), btAddress);
        await btWrite(BOLD_OFF, btAddress);
        await btWrite(DIV, btAddress);


        // ── Payment Mode (manual center on 32-char width) ──
        const payLabel = (order.selectedPaymentLabel || order.paymentMethod || order.payment || 'CASH').toUpperCase();
        if (settings.showPaymentMode !== false) {
            await btWrite(centerPad('PAYMENT MODE : ' + payLabel), btAddress);
            await btWrite(DIV, btAddress);
        }

        // ── Customer / Credit Block ──
        const cName = order.customerName || order.shopName || order.partyName || order.customer || '';
        const cPhone = order.customerPhone || order.shopPhone || '';
        const tot = Number(order.total ?? order.grandTotal ?? roundedTotal);
        const isPaidStatusBT = (order.paymentStatus || '').toUpperCase() === 'PAID' || payLabel !== 'CREDIT';

        const paid = (order.paidAmount !== undefined && order.paidAmount !== null && Number(order.paidAmount) > 0)
            ? Number(order.paidAmount)
            : ((order.amountPaid !== undefined && order.amountPaid !== null && Number(order.amountPaid) > 0)
                ? Number(order.amountPaid)
                : (isPaidStatusBT ? tot : 0));

        const due = (order.balanceAmount !== undefined && order.balanceAmount !== null && !isPaidStatusBT)
            ? Number(order.balanceAmount)
            : Math.max(0, tot - paid);

        const oldCredit = Number(order.oldCredit ?? order.previousBalance ?? 0);
        const totalCredit = due + oldCredit;

        if ((settings.showCustomerDetails && (cName || cPhone)) || due > 0 || oldCredit > 0 || payLabel === 'CREDIT') {
            await btWrite('Customer Details\n', btAddress);
            if (settings.showCustomerDetails) {
                if (cName) {
                    if (hasTamilText(cName)) {
                        try {
                            await printRowAsImage([
                                { text: 'Name    : ' + cName, x: 0, align: 'left', font: 'bold 20px "Noto Sans Tamil", "Mukta Malar", sans-serif' }
                            ], 384, btAddress);
                        } catch (e) {
                            const cNameLines = wrapTextLines('Name    : ', safeText(cName), W);
                            for (const nl of cNameLines) {
                                await btWrite(nl, btAddress);
                            }
                        }
                    } else {
                        const cNameLines = wrapTextLines('Name    : ', cName, W);
                        for (const nl of cNameLines) {
                            await btWrite(nl, btAddress);
                        }
                    }
                }
                if (settings.showContact !== false && cPhone) await btWrite('Contact : ' + cPhone + '\n', btAddress);
            }
            await btWrite('Paid Amount  : ' + paid.toFixed(2) + '\n', btAddress);
            if (due > 0) await btWrite('Pending Due  : ' + due.toFixed(2) + '\n', btAddress);
            if (oldCredit > 0 || settings.showCreditInfo) await btWrite('Old Credit   : ' + oldCredit.toFixed(2) + '\n', btAddress);
            if (totalCredit > 0 || settings.showCreditInfo) await btWrite('Total Credit : ' + totalCredit.toFixed(2) + '\n', btAddress);
            await btWrite(DIV, btAddress);
        }

        const upiBytes = upiQrEscPos(getUpiPayment(roundedTotal, order.orderNumber || order.billNo, order.paidAmount ?? order.amountPaid), 384);
        if (upiBytes.length) {
            await btWrite(new Uint8Array(upiBytes), btAddress);
            await btWrite(ALIGN_LEFT, btAddress);
        }

        // ── Footer (manual center on 32-char width) ──
        if (settings.showThankYou !== false) {
            await btWrite(centerPad('THANK YOU ! VISIT AGAIN'), btAddress);
            await btWrite(centerPad('Powered by ProBloom'), btAddress);
        }
        await btWrite('\n\n\n\n', btAddress);
        await btWrite(CUT, btAddress);

        if (getBluetoothBackend() === 'cordova') await btSerialDisconnect();
        return { success: true, message: 'Bill printed via 2-inch Bluetooth' };
    } catch (e) {
        if (e.name === 'NotFoundError' || e.message?.includes('User cancelled')) {
            console.warn('miniBluetoothPrintBill: Bluetooth pairing cancelled by user.');
            return { success: false, cancelled: true, message: 'Bluetooth pairing cancelled by user.' };
        }
        console.error('miniBluetoothPrintBill error:', e);
        return { success: false, message: `2-inch BT Bill error: ${e.message}` };
    }
}

/**
 * Formats quantity with smart unit display:
 *  - e.g. 0.5 kg -> 500 G
 *  - e.g. 1.5 kg -> 1.5 KG
 *  - e.g. 2 pcs -> 2 PCS
 *  - e.g. 1 m -> 1 M
 */
export function formatBillQuantity(qtyInput, itemOrUnit = '') {
    const qty = Number(qtyInput) || 0;
    if (qty === 0) return '0';

    let unit = '';

    if (typeof itemOrUnit === 'string') {
        unit = itemOrUnit;
    } else if (typeof itemOrUnit === 'object' && itemOrUnit !== null) {
        unit = itemOrUnit.unit || itemOrUnit.quantityType || itemOrUnit.unitType || itemOrUnit.uom || itemOrUnit.unitName || itemOrUnit.qtyType || '';

        // Dynamic Tenant-Scoped Inventory Cache Lookup Fallback if unit missing on item object
        if (!unit) {
            try {
                let cachedItems = null;
                for (let k = 0; k < localStorage.length; k++) {
                    const key = localStorage.key(k);
                    if (key && (key.includes('km_cached_inventory') || key.includes('km_master_INVENTORY'))) {
                        const raw = localStorage.getItem(key);
                        if (raw) {
                            const parsed = JSON.parse(raw);
                            const arr = Array.isArray(parsed) ? parsed : (parsed?.data || []);
                            if (Array.isArray(arr) && arr.length > 0) {
                                cachedItems = arr;
                                break;
                            }
                        }
                    }
                }
                if (cachedItems && Array.isArray(cachedItems)) {
                    const found = cachedItems.find(i =>
                        (i._id && (String(i._id) === String(itemOrUnit._id) || String(i._id) === String(itemOrUnit.id) || String(i._id) === String(itemOrUnit.itemId))) ||
                        (i.id && (String(i.id) === String(itemOrUnit._id) || String(i.id) === String(itemOrUnit.id) || String(i.id) === String(itemOrUnit.itemId))) ||
                        (i.name && itemOrUnit.name && i.name.trim().toLowerCase() === itemOrUnit.name.trim().toLowerCase())
                    );
                    if (found) {
                        unit = found.unit || found.quantityType || found.unitType || found.uom || found.unitName || found.qtyType || '';
                    }
                }
            } catch (_) { }
        }
    }

    const u = String(unit || '').toLowerCase().trim();

    // 1. Explicit Kilograms (KG)
    if (u.includes('kg') || u === 'kilogram' || u === 'kilograms') {
        if (qty < 1 && qty > 0) {
            return `${Math.round(qty * 1000)} G`;
        }
        return qty % 1 === 0 ? `${qty} KG` : `${qty.toFixed(3).replace(/\.?0+$/, '')} KG`;
    }

    // 2. Explicit Grams
    if (u === 'g' || u === 'gm' || u === 'gms' || u.includes('gram')) {
        return `${qty} G`;
    }

    // 3. Explicit non-weight / discrete unit types (PCS, PKT, PACK, BOX, BOTTLE, NOS, DOZEN, SET, ROLL)
    if (u.includes('pc') || u.includes('pkt') || u.includes('pack') || u.includes('box') || u.includes('bottle') || u.includes('nos') || u.includes('dozen') || u.includes('set') || u.includes('roll')) {
        let uLabel = 'PCS';
        if (u.includes('pkt') || u.includes('pack')) uLabel = 'PKT';
        else if (u.includes('box')) uLabel = 'BOX';
        else if (u.includes('bottle')) uLabel = 'BTL';
        else if (u.includes('dozen')) uLabel = 'DOZ';
        else if (u.includes('set')) uLabel = 'SET';
        else if (u.includes('roll')) uLabel = 'ROLL';
        const formattedNum = qty % 1 === 0 ? qty : qty.toFixed(2);
        return `${formattedNum} ${uLabel}`;
    }

    // 4. Meters / Length
    if (u.includes('meter') || u.includes('mtr') || u === 'm') {
        const formattedNum = qty % 1 === 0 ? qty : qty.toFixed(2);
        return `${formattedNum} METER`;
    }

    // 5. Liquids (Litre / ML)
    if (u.includes('litre') || u === 'l' || u.includes('ml')) {
        if (u.includes('ml')) return `${qty} ML`;
        if (qty < 1 && qty > 0) {
            return `${Math.round(qty * 1000)} ML`;
        }
        return `${qty % 1 === 0 ? qty : qty.toFixed(2)} L`;
    }

    // 6. Other explicit unit string provided
    if (u) {
        const formattedNum = qty % 1 === 0 ? qty : qty.toFixed(2);
        return `${formattedNum} ${u.toUpperCase()}`;
    }

    // 7. Fallback when unit is not found in item or cache:
    const formattedNum = qty % 1 === 0 ? qty : qty.toFixed(2);
    return `${formattedNum}`;
}

/** Safely extract grapheme clusters (prevents breaking Tamil combined characters like மி, தூ, ள்) */
export function getGraphemes(str) {
    if (!str || typeof str !== 'string') return [];
    if (typeof Intl !== 'undefined' && Intl.Segmenter) {
        const segmenter = new Intl.Segmenter('ta', { granularity: 'grapheme' });
        return Array.from(segmenter.segment(str), s => s.segment);
    }
    return Array.from(str);
}

async function miniBluetoothPrintKOT(order) {
    const settings = getPrinterSettings();
    const btAddress = settings.btPrinterAddress;
    try {
        const ESC_INIT = new Uint8Array([0x1b, 0x40]);
        const ALIGN_LEFT = new Uint8Array([0x1b, 0x61, 0x00]);
        const ALIGN_CENTER = new Uint8Array([0x1b, 0x61, 0x01]);
        const BOLD_ON = new Uint8Array([0x1b, 0x45, 0x01]);
        const BOLD_OFF = new Uint8Array([0x1b, 0x45, 0x00]);
        const DBL_STRIKE_ON = new Uint8Array([0x1b, 0x47, 0x01]);
        const DBL_STRIKE_OFF = new Uint8Array([0x1b, 0x47, 0x00]);
        const CUT = new Uint8Array([0x1d, 0x56, 0x41, 0x10]);

        const user = JSON.parse(localStorage.getItem('km_user') || '{}');

        await btWrite(ESC_INIT, btAddress);
        await btWrite(BOLD_ON, btAddress);
        await btWrite(DBL_STRIKE_ON, btAddress);
        await btWrite(ALIGN_CENTER, btAddress);
        await btWrite('KOT\n', btAddress);

        const shopName = user.restaurantName || user.shopName || '';
        if (shopName) {
            if (hasTamilText(shopName)) {
                await printRowAsImage([
                    { text: shopName, x: 192, align: 'center', font: 'bold 24px "Noto Sans Tamil", "Mukta Malar", sans-serif' }
                ], 384, btAddress);
            } else {
                await btWrite(sanitizeAscii(shopName) + '\n', btAddress);
            }
        }
        await btWrite(ALIGN_LEFT, btAddress);
        await btWrite('--------------------------------\n', btAddress);
        await btWrite(`Order: ${order.orderNumber || order._id || 'N/A'}\n`, btAddress);
        await btWrite(`Loc  : ${getDisplayName(order)}\n`, btAddress);
        await btWrite(`Date : ${formatDeviceDateTime(order)}\n`, btAddress);
        await btWrite('--------------------------------\n', btAddress);

        const printLang = order.printLang || localStorage.getItem('printLanguage') || user.printLanguage || 'en';

        for (const item of (order.items || [])) {
            const qty = Math.round(item.quantity || 1);
            const rawName = item.name || '';
            const tName = item.tamilName || null;
            const displayName = (printLang === 'ta' && tName) ? tName : (tName && hasTamilText(tName) ? tName : rawName);
            const useTamil = hasTamilText(displayName) || hasTamilText(tName) || printLang === 'ta';

            if (useTamil) {
                const tamilGraphemes = getGraphemes(displayName);
                const truncatedName = tamilGraphemes.slice(0, 16).join('');
                await printRowAsImage([
                    { text: truncatedName, x: 0, align: 'left', font: 'bold 24px "Noto Sans Tamil", "Mukta Malar", sans-serif' },
                    { text: `x${qty}`, x: 384, align: 'right', font: 'bold 22px monospace' }
                ], 384, btAddress);
            } else {
                const cleanName = sanitizeAscii(displayName).substring(0, 24).padEnd(24);
                await btWrite(`${cleanName} x${qty}\n`, btAddress);
            }
            if (item.notes) {
                if (hasTamilText(item.notes)) {
                    await printRowAsImage([
                        { text: `* ${item.notes}`, x: 10, align: 'left', font: '20px "Noto Sans Tamil", sans-serif' }
                    ], 384, btAddress);
                } else {
                    await btWrite(`  * ${sanitizeAscii(item.notes)}\n`, btAddress);
                }
            }
        }
        await btWrite('--------------------------------\n', btAddress);
        await btWrite(BOLD_OFF, btAddress);
        await btWrite(DBL_STRIKE_OFF, btAddress);
        await btWrite('\n\n\n\n', btAddress);
        await btWrite(CUT, btAddress);
        if (getBluetoothBackend() === 'cordova') await btSerialDisconnect();
        return { success: true, message: 'KOT printed via Mini Bluetooth' };
    } catch (e) {
        return { success: false, message: `Mini BT KOT error: ${e.message}` };
    }
}

async function bluetoothPrintKOT(order) {
    const settings = getPrinterSettings();
    const btAddress = settings.btPrinterAddress;
    try {
        const ESC_INIT = new Uint8Array([0x1b, 0x40]);
        const ESC_ALIGN_LEFT = new Uint8Array([0x1b, 0x61, 0x00]);
        const ESC_ALIGN_CENTER = new Uint8Array([0x1b, 0x61, 0x01]);
        const CUT = new Uint8Array([0x1d, 0x56, 0x41, 0x10]);

        await btWrite(ESC_INIT, btAddress);
        await btWrite(ESC_ALIGN_CENTER, btAddress);
        await btWrite('KOT\n', btAddress);
        await btWrite(ESC_ALIGN_LEFT, btAddress);
        await btWrite('--------------------------------\n', btAddress);
        await btWrite(`Order: ${order.orderNumber || order._id || 'N/A'}\n`, btAddress);
        await btWrite(`Loc  : ${getDisplayName(order)}\n`, btAddress);
        await btWrite(`Date : ${formatDeviceDateTime(order)}\n`, btAddress);
        await btWrite('--------------------------------\n', btAddress);

        const user = JSON.parse(localStorage.getItem('km_user') || '{}');
        const printLang = order.printLang || localStorage.getItem('printLanguage') || user.printLanguage || 'en';

        for (const item of (order.items || [])) {
            const qty = Math.round(item.quantity || 1);
            const tName = item.tamilName || null;
            const displayName = (printLang === 'ta' && tName) ? tName : (item.name || '');

            await btWrite(`${displayName.substring(0, 24).padEnd(24)} x${qty}\n`, btAddress);
            if (item.notes) await btWrite(`  *${item.notes}\n`, btAddress);
        }
        await btWrite('--------------------------------\n\n\n\n', btAddress);
        await btWrite(CUT, btAddress);
        if (getBluetoothBackend() === 'cordova') await btSerialDisconnect();
        return { success: true, message: 'KOT printed via Bluetooth' };
    } catch (e) {
        return { success: false, message: `Bluetooth KOT error: ${e.message}` };
    }
}

// ─────────────────────────────────────────────────────────────────────────────
// HELPERS
// ─────────────────────────────────────────────────────────────────────────────

function getDisplayName(order) {
    if (order?.tableNumber) return `Table ${order.tableNumber}`;
    if (order?.tokenNumber) return `Token ${order.tokenNumber}`;
    return 'Takeaway';
}

/**
 * Smart payment label: reads selectedPaymentLabel from order first (user's explicit choice),
 * then falls back to auto-detecting from tenderCash/tenderUPI/tenderCard amounts.
 */
function getPaymentLabel(order) {
    // Explicit user selection takes highest priority
    if (order?.selectedPaymentLabel) return order.selectedPaymentLabel;

    const cash = parseFloat(order?.tenderCash) || 0;
    const upi = parseFloat(order?.tenderUPI) || 0;
    const card = parseFloat(order?.tenderCard) || 0;
    const parts = [];
    if (cash > 0) parts.push(`CASH ${cash.toFixed(0)}`);
    if (upi > 0) parts.push(`UPI ${upi.toFixed(0)}`);
    if (card > 0) parts.push(`CARD ${card.toFixed(0)}`);
    if (parts.length > 0) return parts.join(' + ');
    // Fallback to whatever the backend stored
    return (order?.paymentMethod || 'CASH').toUpperCase();
}

/** Center-align text within a given width */
function centerText(text, width) {
    const t = String(text || '').substring(0, width);
    const pad = Math.max(0, Math.floor((width - t.length) / 2));
    return ' '.repeat(pad) + t;
}

/** Right-pad a label and right-align a value within given width: "Label      value" */
function rPad(label, value, width) {
    const l = String(label);
    const v = String(value);
    const space = width - l.length - v.length;
    return l + ' '.repeat(Math.max(1, space)) + v;
}

/** Word-wrap text at maxWidth characters */
function wrapText(text, maxWidth) {
    const words = String(text || '').split(' ');
    const lines = [];
    let current = '';
    for (const word of words) {
        if ((current + (current ? ' ' : '') + word).length <= maxWidth) {
            current += (current ? ' ' : '') + word;
        } else {
            if (current) lines.push(current);
            current = word.substring(0, maxWidth);
        }
    }
    if (current) lines.push(current);
    return lines.length ? lines : [''];
}

// ─────────────────────────────────────────────────────────────────────────────
// STITCHING BILL — Mini BT 2-inch printer only
// Shows: shop info, customer, items, amount paid, balance, delivery date
// ─────────────────────────────────────────────────────────────────────────────

async function bluetoothPrintStitchingBill(order) {
    const settings = getPrinterSettings();
    const btAddress = settings.btPrinterAddress;
    try {
        const ESC_INIT = new Uint8Array([0x1b, 0x40]);
        const ALIGN_LEFT = new Uint8Array([0x1b, 0x61, 0x00]);
        const ALIGN_CENTER = new Uint8Array([0x1b, 0x61, 0x01]);
        const BOLD_ON = new Uint8Array([0x1b, 0x45, 0x01]);
        const BOLD_OFF = new Uint8Array([0x1b, 0x45, 0x00]);
        const CUT = new Uint8Array([0x1d, 0x56, 0x41, 0x10]);

        const user = JSON.parse(localStorage.getItem('km_user') || '{}');
        const W = 48;
        const SEP = '-'.repeat(48) + '\n';

        const total = parseFloat(order.total || order.totalAmount || order.subtotal || 0);
        const amountPaid = parseFloat(order.advancePaid !== undefined ? order.advancePaid : (order.amountPaid || order.paidAmount || 0));
        const balanceAmount = parseFloat(order.balanceAmount !== undefined ? order.balanceAmount : Math.max(0, total - amountPaid));
        const deliveryDate = order.deliveryDate || order.dueDate || '';
        const billNo = order.orderNumber || order.tokenNumber || order.billNo || order._id || 'N/A';
        const paymentMode = (order.selectedPaymentLabel || order.paymentType || order.paymentMethod || order.payment || 'CASH').toUpperCase();
        const customerName = order.customerName || order.customer || order.clientName || '';
        const customerPhone = order.customerPhone || order.phone || order.mobile || '';
        const masterTailor = order.assignedTailor || order.masterTailor || '';
        const masterCutter = order.assignedCutter || order.masterCutter || '';

        await btWrite(ESC_INIT, btAddress);

        // Logo if present
        const logoSource = (settings?.printLogoOnBill !== false) ? (settings?.logoUrl || user.logoDataUrl || user.logoUrl || user.logo || user.restaurantLogo) : null;
        if (logoSource) {
            try {
                const logoBytes = await getProcessedLogoEscPosBytes(logoSource, 576);
                if (logoBytes && logoBytes.length > 0) {
                    await btWrite(ALIGN_CENTER, btAddress);
                    await btWrite(logoBytes, btAddress);
                    await btWrite(ALIGN_LEFT, btAddress);
                }
            } catch (e) { console.warn('BT Logo err:', e); }
        }

        await btWrite(ALIGN_CENTER, btAddress);
        await btWrite(BOLD_ON, btAddress);
        await btWrite(`${user.restaurantName || user.shopName || 'SHOP'}\n`, btAddress);
        await btWrite(BOLD_OFF, btAddress);
        if (user.phone || user.mobile) await btWrite(`Ph: ${user.phone || user.mobile}\n`, btAddress);
        await btWrite(BOLD_ON, btAddress);
        await btWrite('STITCHING BILL\n', btAddress);
        await btWrite(BOLD_OFF, btAddress);
        await btWrite(ALIGN_LEFT, btAddress);
        await btWrite(SEP, btAddress);

        await btWrite(rPad(`Bill No: ${billNo}`, `Date: ${formatDate(order)}`, W) + '\n', btAddress);
        await btWrite(`Payment: ${paymentMode}\n`, btAddress);
        if (customerName) {
            const cLines = wrapTextLines('Customer: ', safeText(customerName), W);
            for (const cl of cLines) await btWrite(cl, btAddress);
        }
        if (customerPhone) await btWrite(`Contact : ${customerPhone}\n`, btAddress);
        if (deliveryDate) await btWrite(`Due Date: ${formatShortDate(deliveryDate)}\n`, btAddress);
        if (masterTailor) await btWrite(`Tailor  : ${masterTailor}\n`, btAddress);
        if (masterCutter) await btWrite(`Cutter  : ${masterCutter}\n`, btAddress);
        await btWrite(SEP, btAddress);

        const iHead = 'Item'.padEnd(20) + ' ' + 'Qty'.padStart(5) + ' ' + 'Rate'.padStart(9) + ' ' + 'Amt'.padStart(11);
        await btWrite(iHead + '\n', btAddress);
        await btWrite(SEP, btAddress);

        let items = order.items || [];
        if (!items || items.length === 0) {
            items = [{ name: order.workType || 'Stitching Work', quantity: 1, price: total }];
        }
        let totalItems = 0;
        let totalQty = 0;

        for (const item of items) {
            const qty = item.quantity || item.qty || item.pieces || 1;
            let price = item.price || item.rate || 0;
            if (price === 0 && items.length === 1 && total > 0) {
                price = total / qty;
            }
            const amt = (qty * price).toFixed(2);
            const rateStr = price.toFixed(2);
            const displayName = item.name || item.itemName || item.dressType || item.workType || 'Custom Stitch';

            const name = displayName.substring(0, 20).padEnd(20);
            const qtyStr = String(Math.round(qty)).padStart(5);
            const rateStrPad = String(rateStr).padStart(9);
            const amtStr = String(amt).padStart(11);

            await btWrite(`${name} ${qtyStr} ${rateStrPad} ${amtStr}\n`, btAddress);
            totalItems++;
            totalQty += qty;
        }
        await btWrite(SEP, btAddress);

        await btWrite(rPad(`Items: ${totalItems} (Qty: ${totalQty})`, `Subtotal: ${total.toFixed(2)}`, W) + '\n', btAddress);
        await btWrite(BOLD_ON, btAddress);
        await btWrite(rPad('NET TOTAL', `Rs. ${total.toFixed(2)}`, W) + '\n', btAddress);
        await btWrite(BOLD_OFF, btAddress);
        await btWrite(rPad('Advance Paid', amountPaid.toFixed(2), W) + '\n', btAddress);
        await btWrite(BOLD_ON, btAddress);
        await btWrite(rPad('Balance Due', `Rs. ${balanceAmount.toFixed(2)}`, W) + '\n', btAddress);
        await btWrite(BOLD_OFF, btAddress);
        await btWrite(SEP, btAddress);

        await btWrite(ALIGN_CENTER, btAddress);
        const upiBytes = upiQrEscPos(getUpiPayment(balanceAmount, order.tokenNumber || order.orderNumber || order.billNo), 576);
        if (upiBytes.length) {
            await btWrite(new Uint8Array(upiBytes), btAddress);
            await btWrite(ALIGN_CENTER, btAddress); // for the footer below
        }
        await btWrite('THANK YOU ! VISIT AGAIN\n', btAddress);
        await btWrite('Powered by ProBloom\n', btAddress);
        await btWrite('\n\n\n\n', btAddress);
        await btWrite(CUT, btAddress);
        if (getBluetoothBackend() === 'cordova') await btSerialDisconnect();
        return { success: true, message: 'Stitching bill printed via Bluetooth' };
    } catch (e) {
        return { success: false, message: `Stitching bill error: ${e.message}` };
    }
}

async function miniBluetoothPrintStitchingBill(order) {
    const settings = getPrinterSettings();
    const btAddress = settings.btPrinterAddress;
    try {
        const ESC_INIT = new Uint8Array([0x1b, 0x40]);
        const ALIGN_LEFT = new Uint8Array([0x1b, 0x61, 0x00]);
        const ALIGN_CENTER = new Uint8Array([0x1b, 0x61, 0x01]);
        const BOLD_ON = new Uint8Array([0x1b, 0x45, 0x01]);
        const BOLD_OFF = new Uint8Array([0x1b, 0x45, 0x00]);
        const CUT = new Uint8Array([0x1d, 0x56, 0x41, 0x10]);

        const user = JSON.parse(localStorage.getItem('km_user') || '{}');
        const W = 32;

        const total = parseFloat(order.total || order.totalAmount || order.subtotal || 0);
        const amountPaid = parseFloat(order.advancePaid !== undefined ? order.advancePaid : (order.amountPaid || order.paidAmount || 0));
        const balanceAmount = parseFloat(order.balanceAmount !== undefined ? order.balanceAmount : Math.max(0, total - amountPaid));
        const deliveryDate = order.deliveryDate || order.dueDate || '';
        const billNo = order.orderNumber || order.tokenNumber || order.billNo || order._id || 'N/A';
        const paymentMode = (order.selectedPaymentLabel || order.paymentType || order.paymentMethod || order.payment || 'CASH').toUpperCase();
        const customerName = order.customerName || order.customer || order.clientName || '';
        const customerPhone = order.customerPhone || order.phone || order.mobile || '';
        const masterTailor = order.assignedTailor || order.masterTailor || '';
        const masterCutter = order.assignedCutter || order.masterCutter || '';

        await btWrite(ESC_INIT, btAddress);

        // Logo if present
        const logoSource = (settings?.printLogoOnBill !== false) ? (settings?.logoUrl || user.logoDataUrl || user.logoUrl || user.logo || user.restaurantLogo) : null;
        if (logoSource) {
            try {
                const logoBytes = await getProcessedLogoEscPosBytes(logoSource, 384);
                if (logoBytes && logoBytes.length > 0) {
                    await btWrite(ALIGN_CENTER, btAddress);
                    await btWrite(logoBytes, btAddress);
                    await btWrite(ALIGN_LEFT, btAddress);
                }
            } catch (e) { console.warn('Mini BT Logo err:', e); }
        }

        // Shop Header
        await btWrite(ALIGN_CENTER, btAddress);
        await btWrite(BOLD_ON, btAddress);
        await btWrite(centerText(user.restaurantName || user.shopName || 'SHOP', W) + '\n', btAddress);
        await btWrite(BOLD_OFF, btAddress);
        if (user.phone || user.mobile) await btWrite(`Ph: ${user.phone || user.mobile}\n`, btAddress);
        await btWrite(BOLD_ON, btAddress);
        await btWrite('STITCHING BILL\n', btAddress);
        await btWrite(BOLD_OFF, btAddress);
        await btWrite(ALIGN_LEFT, btAddress);
        await btWrite(MINI_SEP, btAddress);

        // Bill Info
        const d = getDeviceDate(order.createdAt || order);
        await btWrite(rPad(`Bill: ${billNo}`, `Date: ${formatDeviceDateShort(d)}`, W) + '\n', btAddress);
        await btWrite(`Pay : ${paymentMode}\n`, btAddress);
        if (customerName) {
            const cLines = wrapTextLines('Cust: ', safeText(customerName), W);
            for (const cl of cLines) await btWrite(cl, btAddress);
        }
        if (customerPhone) await btWrite(`Ph  : ${customerPhone}\n`, btAddress);
        if (deliveryDate) await btWrite(`Due : ${formatShortDate(deliveryDate)}\n`, btAddress);
        if (masterTailor) await btWrite(`Tailor: ${masterTailor}\n`, btAddress);
        if (masterCutter) await btWrite(`Cutter: ${masterCutter}\n`, btAddress);
        await btWrite(MINI_SEP, btAddress);

        // Items
        const iHead = 'Item'.padEnd(12) + ' ' + 'Qty'.padStart(3) + ' ' + 'Rate'.padStart(7) + ' ' + 'Amt'.padStart(8);
        await btWrite(iHead + '\n', btAddress);
        await btWrite(MINI_SEP, btAddress);

        let items = order.items || [];
        if (!items || items.length === 0) {
            items = [{ name: order.workType || 'Stitching Work', quantity: 1, price: total }];
        }
        let totalItems = 0;
        let totalQty = 0;

        for (const item of items) {
            const qty = item.quantity || item.qty || item.pieces || 1;
            let price = item.price || item.rate || 0;
            if (price === 0 && items.length === 1 && total > 0) {
                price = total / qty;
            }
            const amt = (qty * price).toFixed(2);
            const rateStr = price.toFixed(2);
            const displayName = item.name || item.itemName || item.dressType || item.workType || 'Custom Stitch';

            const name = displayName.substring(0, 12).padEnd(12);
            const qtyStr = String(Math.round(qty)).padStart(3);
            const rateStrPad = String(rateStr).padStart(7);
            const amtStr = String(amt).padStart(8);

            await btWrite(`${name} ${qtyStr} ${rateStrPad} ${amtStr}\n`, btAddress);
            totalItems++;
            totalQty += qty;
        }
        await btWrite(MINI_SEP, btAddress);

        // Totals
        await btWrite(rPad(`Items: ${totalItems} (Qty:${totalQty})`, `Sub:${total.toFixed(2)}`, W) + '\n', btAddress);
        await btWrite(BOLD_ON, btAddress);
        await btWrite(rPad('NET TOTAL', `Rs. ${total.toFixed(2)}`, W) + '\n', btAddress);
        await btWrite(BOLD_OFF, btAddress);
        await btWrite(rPad('Advance Paid', amountPaid.toFixed(2), W) + '\n', btAddress);
        await btWrite(BOLD_ON, btAddress);
        await btWrite(rPad('Balance Due', `Rs. ${balanceAmount.toFixed(2)}`, W) + '\n', btAddress);
        await btWrite(BOLD_OFF, btAddress);
        await btWrite(MINI_SEP, btAddress);

        // Footer
        await btWrite(ALIGN_CENTER, btAddress);
        const upiBytes = upiQrEscPos(getUpiPayment(balanceAmount, order.tokenNumber || order.orderNumber || order.billNo), 384);
        if (upiBytes.length) {
            await btWrite(new Uint8Array(upiBytes), btAddress);
            await btWrite(ALIGN_CENTER, btAddress); // for the footer below
        }
        await btWrite('THANK YOU ! VISIT AGAIN\n', btAddress);
        await btWrite('Powered by ProBloom\n', btAddress);
        await btWrite('\n\n\n\n', btAddress);
        await btWrite(CUT, btAddress);
        if (getBluetoothBackend() === 'cordova') await btSerialDisconnect();
        return { success: true, message: 'Stitching bill printed via Mini Bluetooth' };
    } catch (e) {
        return { success: false, message: `Stitching bill error: ${e.message}` };
    }
}

// ─────────────────────────────────────────────────────────────────────────────
// PRINT STITCHING BILL — public export
// Automatically routes to BT, Mini BT, Electron, or Browser Iframe
// ─────────────────────────────────────────────────────────────────────────────

export async function printStitchingBill(orderOrId, options = {}) {
    let order = orderOrId;
    if (typeof orderOrId === 'number' || typeof orderOrId === 'string') {
        const res = await api.get(`orders/${orderOrId}`);
        order = res.data?.data;
        if (!order) return { success: false, message: 'Order not found' };
    }
    const enrichedOrder = { ...order, ...options, isStitchingBill: true };

    const settings = getPrinterSettings();
    const connectionType = options.connectionType || settings.connectionType;
    const user = JSON.parse(localStorage.getItem('km_user') || '{}');
    const template = order.billTemplate || user.basicBillTemplate || 'standard';

    if (connectionType === 'mini_bt' || (connectionType === 'bluetooth' && template === '2inch')) {
        return await miniBluetoothPrintStitchingBill(enrichedOrder);
    }

    if (connectionType === 'bluetooth') {
        return await bluetoothPrintStitchingBill(enrichedOrder);
    }

    // Default to USB / OS Default / Browser iframe print
    const rawTargetPrinter = options.printerName || settings.billPrinterName || '';
    const targetPrinter = rawTargetPrinter.replace(/\s*\(Default\)/i, '').trim();
    const stitchingHtml = buildStitchingBillHtml(enrichedOrder, settings);

    // 1. Electron Silent Print
    if (window.electronAPI && typeof window.electronAPI.printSilent === 'function') {
        const res = await window.electronAPI.printSilent({
            deviceName: targetPrinter,
            html: stitchingHtml,
        });
        if (res && res.success) return res;
    }

    // 2. Browser Iframe Print Fallback
    printViaBrowserIframe(stitchingHtml);
    return { success: true, message: 'Stitching bill sent to printer.' };
}
