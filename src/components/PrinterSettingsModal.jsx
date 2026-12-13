import React, { useState, useEffect, useCallback } from 'react';
import './PrinterSettingsModal.css';
import {
    testPrint,
    listOsPrinters,
    isIMinAvailable,
    getPrinterSettings,
    formatUsbErrorInJs,
    pairWebUsbPrinter,
    pairWebBluetoothPrinter,
} from '../api/printerUtils';
import { processLogoForThermalCanvas } from '../utils/logoPrinterUtils';
import api from '../api/client';

// Detect which BT backend is available at render time (matches printerUtils.js priority)
function getBluetoothBackend() {
    if (window.BluetoothPrintBridge) return 'native';
    if (window.bluetoothSerial) return 'cordova';
    if (navigator.bluetooth) return 'web';
    return null;
}

/**
 * PrinterSettingsModal
 *
 * Supports: iMin Built-in (D1) | Network IP | USB | Default OS | Bluetooth
 *
 * Props:
 *  isOpen   — boolean
 *  onClose  — fn()
 *  onSaved  — fn(updatedUser) called after settings are saved
 */
export default function PrinterSettingsModal({ isOpen, onClose, onSaved }) {
    const initialSettings = getPrinterSettings();

    const [connectionType, setConnectionType] = useState(initialSettings.connectionType || 'network');
    const [kitchenIp, setKitchenIp] = useState(initialSettings.kitchenPrinterIp || '');
    const [counterIp, setCounterIp] = useState(initialSettings.counterPrinterIp || '');
    const [billPrinterName, setBillPrinterName] = useState(initialSettings.billPrinterName || '');
    const [kotPrinterName, setKotPrinterName] = useState(initialSettings.kotPrinterName || '');
    const [btAddress, setBtAddress] = useState(initialSettings.btPrinterAddress || '');
    const [iminPaperWidth, setIminPaperWidth] = useState(initialSettings.iminPaperWidth || 58);
    const [scaleDeviceName, setScaleDeviceName] = useState(initialSettings.usbScaleDeviceName || '');
    const [printLogoOnBill, setPrintLogoOnBill] = useState(initialSettings.printLogoOnBill !== false);
    const [logoUrl, setLogoUrl] = useState(initialSettings.logoUrl || '');
    const [previewPaperWidth, setPreviewPaperWidth] = useState(80);
    const [previewDataUrl, setPreviewDataUrl] = useState('');
    const [processingLogo, setProcessingLogo] = useState(false);

    const [osPrinters, setOsPrinters] = useState([]);
    const [loadingPrinters, setLoadingPrinters] = useState(false);
    const [testResult, setTestResult] = useState(null);
    const [testLoading, setTestLoading] = useState(false);
    const [saveLoading, setSaveLoading] = useState(false);

    const [pairedDevices, setPairedDevices] = useState([]);
    const [scanningBt, setScanningBt] = useState(false);
    const [showManualBt, setShowManualBt] = useState(false);

    const iminAvailable = isIMinAvailable();

    const fetchBluetoothDevices = useCallback(async () => {
        const list = [];
        // 1. Check Native Android bridge
        if (window.BluetoothPrintBridge && window.BluetoothPrintBridge.getPairedDevices) {
            try {
                const parsed = JSON.parse(window.BluetoothPrintBridge.getPairedDevices());
                if (Array.isArray(parsed)) list.push(...parsed);
            } catch (_) {}
        }
        // 2. Check Cordova
        if (window.bluetoothSerial && typeof window.bluetoothSerial.list === 'function') {
            try {
                await new Promise(resolve => {
                    window.bluetoothSerial.list(
                        res => {
                            if (Array.isArray(res)) {
                                list.push(...res.map(d => ({ name: d.name || 'BT Printer', address: d.address || d.id, id: d.id })));
                            }
                            resolve();
                        },
                        () => resolve()
                    );
                });
            } catch (_) {}
        }
        // 3. Check Web Bluetooth granted devices (Chrome / Edge)
        if (navigator.bluetooth && typeof navigator.bluetooth.getDevices === 'function') {
            try {
                const webDevices = await navigator.bluetooth.getDevices();
                if (Array.isArray(webDevices)) {
                    webDevices.forEach(d => {
                        list.push({ name: d.name || 'BT Printer', address: d.name || d.id, id: d.id });
                    });
                }
            } catch (_) {}
        }
        // 4. Check localStorage saved BT devices
        try {
            const stored = JSON.parse(localStorage.getItem('km_paired_bt_devices') || '[]');
            if (Array.isArray(stored)) {
                stored.forEach(s => {
                    if (!list.some(d => d.address === s.address || (d.id && s.id && d.id === s.id))) {
                        list.push(s);
                    }
                });
            }
        } catch (_) {}

        // Deduplicate by address/id
        const unique = [];
        const seen = new Set();
        list.forEach(d => {
            const key = d.address || d.id || d.name;
            if (key && !seen.has(key)) {
                seen.add(key);
                unique.push(d);
            }
        });

        setPairedDevices(unique);
    }, []);

    const handleScanBluetooth = async () => {
        setScanningBt(true);
        setTestResult(null);
        try {
            const paired = await pairWebBluetoothPrinter();
            if (paired) {
                await fetchBluetoothDevices();
                setBtAddress(paired.address || paired.name);
                setTestResult({ success: true, message: `Connected to ${paired.name}!` });
            }
        } catch (err) {
            if (err.name !== 'NotFoundError') {
                console.warn('Bluetooth scan error:', err);
                setTestResult({ success: false, message: err.message || 'Bluetooth pairing cancelled.' });
            }
        } finally {
            setScanningBt(false);
        }
    };

    useEffect(() => {
        fetchBluetoothDevices();
    }, [fetchBluetoothDevices]);

    useEffect(() => {
        if (!isOpen) return;
        const s = getPrinterSettings();
        setConnectionType(s.connectionType || 'network');
        setKitchenIp(s.kitchenPrinterIp || '');
        setCounterIp(s.counterPrinterIp || '');
        setBillPrinterName(s.billPrinterName || '');
        setKotPrinterName(s.kotPrinterName || '');
        setBtAddress(s.btPrinterAddress || '');
        setIminPaperWidth(s.iminPaperWidth || 58);
        setScaleDeviceName(s.usbScaleDeviceName || '');
        setPrintLogoOnBill(s.printLogoOnBill !== false);
        setLogoUrl(s.logoUrl || '');
        setTestResult(null);
    }, [isOpen]);

    // Live preview generator for thermal logo
    useEffect(() => {
        let isMounted = true;
        if (!logoUrl) {
            setPreviewDataUrl('');
            return;
        }
        setProcessingLogo(true);
        const paperDots = previewPaperWidth === 58 ? 384 : 576;
        processLogoForThermalCanvas(logoUrl, paperDots)
            .then(res => {
                if (isMounted) setPreviewDataUrl(res?.dataUrl || '');
            })
            .catch(err => {
                console.warn('Preview process failed:', err);
                if (isMounted) setPreviewDataUrl('');
            })
            .finally(() => {
                if (isMounted) setProcessingLogo(false);
            });
        return () => { isMounted = false; };
    }, [logoUrl, previewPaperWidth]);

    const handleFileUpload = (e) => {
        const file = e.target.files?.[0];
        if (!file) return;
        const reader = new FileReader();
        reader.onload = (event) => {
            if (event.target?.result) {
                const dataUrl = event.target.result;
                setLogoUrl(dataUrl);
                try {
                    const storedSettings = JSON.parse(localStorage.getItem('km_printer_settings') || '{}');
                    storedSettings.logoUrl = dataUrl;
                    storedSettings.logoDataUrl = dataUrl;
                    localStorage.setItem('km_printer_settings', JSON.stringify(storedSettings));

                    const storedUser = JSON.parse(localStorage.getItem('km_user') || '{}');
                    storedUser.logoUrl = dataUrl;
                    storedUser.logoDataUrl = dataUrl;
                    localStorage.setItem('km_user', JSON.stringify(storedUser));
                } catch (err) {
                    console.warn('Failed saving uploaded logo to localStorage immediately:', err);
                }
            }
        };
        reader.readAsDataURL(file);
    };

    const fetchOsPrinters = useCallback(async () => {
        setLoadingPrinters(true);
        if (window.UsbPrintBridge && window.UsbPrintBridge.getConnectedDevices) {
            try {
                const nativeUsbList = JSON.parse(window.UsbPrintBridge.getConnectedDevices());
                const items = nativeUsbList.map(p => ({ name: p.name, displayName: p.name, isDefault: false }));
                setOsPrinters(items);
            } catch (e) {
                console.warn('Native USB Printer fetch failed:', e);
                setOsPrinters([]);
            }
        } else {
            const rawList = await listOsPrinters();
            const normalized = rawList.map(p => typeof p === 'string' ? { name: p, displayName: p, isDefault: false } : p);
            setOsPrinters(normalized);

            const defaultItem = normalized.find(p => p.isDefault);
            if (defaultItem) {
                setBillPrinterName(prev => (!prev ? defaultItem.name : prev));
            } else if (normalized.length > 0) {
                const posMatch = normalized.find(p => p.name.toLowerCase().includes('pos') || p.name.toLowerCase().includes('80'));
                if (posMatch) setBillPrinterName(prev => (!prev ? posMatch.name : prev));
            }
        }
        setLoadingPrinters(false);
    }, []);

    useEffect(() => {
        if (isOpen && (connectionType === 'usb' || connectionType === 'default')) {
            fetchOsPrinters();
        }
    }, [isOpen, connectionType, fetchOsPrinters]);

    const handleTestPrint = async () => {
        setTestLoading(true);
        setTestResult(null);
        try {
            const result = await testPrint(connectionType, {
                printerIp: counterIp || kitchenIp,
                printerName: billPrinterName,
                btAddress,
            });
            if (result && !result.success && result.message) {
                result.message = formatUsbErrorInJs(result.message);
            }
            setTestResult(result);
        } catch (err) {
            setTestResult({ success: false, message: formatUsbErrorInJs(err.message || err) });
        }
        setTestLoading(false);
    };

    const handleSave = async () => {
        setSaveLoading(true);
        setTestResult(null);

        const payload = {
            printerConnectionType: connectionType,
            kitchenPrinterIp: kitchenIp,
            counterPrinterIp: counterIp,
            billPrinterName,
            kotPrinterName,
            btPrinterAddress: btAddress,
            iminPaperWidth,
            usbScaleDeviceName: scaleDeviceName,
            printLogoOnBill,
            logoUrl,
            logoDataUrl: logoUrl && logoUrl.startsWith('data:') ? logoUrl : (JSON.parse(localStorage.getItem('km_printer_settings') || '{}').logoDataUrl || ''),
        };

        // 1. Save locally to device localStorage first so it works immediately and offline
        let mergedSettings = {};
        try {
            const storedSettings = JSON.parse(localStorage.getItem('km_printer_settings') || '{}');
            mergedSettings = { ...storedSettings, ...payload };
            localStorage.setItem('km_printer_settings', JSON.stringify(mergedSettings));

            const stored = JSON.parse(localStorage.getItem('km_user') || '{}');
            const merged = { ...stored, ...mergedSettings };
            localStorage.setItem('km_user', JSON.stringify(merged));

            if (onSaved) onSaved(merged);
        } catch (localErr) {
            console.warn('Failed saving printer settings locally:', localErr);
        }

        // 2. Sync with backend auth/profile safely (omit huge base64 logo string to prevent 413 Payload Too Large)
        try {
            const apiPayload = { ...payload };
            if (apiPayload.logoUrl && apiPayload.logoUrl.startsWith('data:')) {
                delete apiPayload.logoUrl;
            }
            delete apiPayload.logoDataUrl;

            await api.put('auth/profile', apiPayload);
        } catch (e) {
            console.warn('Remote printer profile sync notice (saved locally on device):', e.message);
        }

        setTestResult({ success: true, message: 'Printer & Logo settings saved locally on this device!' });
        setSaveLoading(false);
    };


    if (!isOpen) return null;

    const CONNECTION_TYPES = [
        {
            value: 'imin_builtin',
            label: 'Built-in (iMin D1)',
            icon: '🖨️',
            desc: 'Use the tablet\'s built-in 58mm thermal printer directly',
            badge: iminAvailable ? '✅ Available' : '⚠️ APK only',
            badgeOk: iminAvailable,
        },
        {
            value: 'network',
            label: 'Network / WiFi IP',
            icon: '🌐',
            desc: 'Connect to a thermal printer via IP address on port 9100',
        },
        {
            value: 'usb',
            label: 'USB Printer',
            icon: '🔌',
            desc: window.UsbPrintBridge
                ? 'Use a local USB Thermal Printer mapped directly to this tablet\'s OTG port'
                : 'Use a USB-connected printer registered in the OS on the server machine',
        },
        {
            value: 'default',
            label: 'Default OS Printer',
            icon: '🖥️',
            desc: 'Use the default printer configured in the OS (server machine)',
        },
        {
            value: 'bluetooth',
            label: '3-inch Bluetooth Printer',
            icon: '📶',
            desc: getBluetoothBackend() === 'cordova'
                ? 'Standard 3-inch (48-char layout) via native Bluetooth (ProBloom APK)'
                : 'Standard 3-inch BT thermal printer (requires Chrome/Edge or ProBloom APK)',
        },
        {
            value: 'mini_bt',
            label: '2-inch Mini Bluetooth Printer',
            icon: '🔵',
            desc: '2-inch compact Bluetooth thermal printer (32-char width layout)',
            badge: getBluetoothBackend() ? '✅ BT Available' : '⚠️ No BT found',
            badgeOk: !!getBluetoothBackend(),
        },
    ];

    return (
        <div className="psm-overlay" onClick={(e) => e.target === e.currentTarget && onClose()}>
            <div className="psm-modal">
                {/* Header */}
                <div className="psm-header">
                    <div className="psm-header-left">
                        <span className="psm-header-icon">🖨️</span>
                        <div>
                            <h2 className="psm-title">Printer Settings</h2>
                            <p className="psm-subtitle">iMin D1 &amp; all connection types</p>
                        </div>
                    </div>
                    <button className="psm-close" onClick={onClose}>✕</button>
                </div>

                <div className="psm-body">
                    {/* ── Section 1: Connection Type ── */}
                    <div className="psm-section">
                        <h3 className="psm-section-title">Connection Type</h3>
                        <div className="psm-type-grid">
                            {CONNECTION_TYPES.map(ct => (
                                <button
                                    key={ct.value}
                                    className={`psm-type-card ${connectionType === ct.value ? 'active' : ''}`}
                                    onClick={() => setConnectionType(ct.value)}
                                >
                                    <span className="psm-type-icon">{ct.icon}</span>
                                    <span className="psm-type-label">{ct.label}</span>
                                    {ct.badge && (
                                        <span className={`psm-type-badge ${ct.badgeOk ? 'ok' : 'warn'}`}>
                                            {ct.badge}
                                        </span>
                                    )}
                                </button>
                            ))}
                        </div>
                        <p className="psm-type-desc">
                            {CONNECTION_TYPES.find(c => c.value === connectionType)?.desc}
                        </p>
                    </div>

                    {/* ── Section 2: Connection-specific fields ── */}

                    {connectionType === 'imin_builtin' && (
                        <div className="psm-section">
                            <h3 className="psm-section-title">iMin Built-in Printer</h3>
                            {iminAvailable ? (
                                <div className="psm-notice success">
                                    ✅ iMin SDK detected — built-in printer is ready to use.
                                </div>
                            ) : (
                                <div className="psm-notice warning">
                                    ⚠️ iMin SDK not detected. This feature works only inside the <strong>ProBloom APK</strong> on the iMin D1 device.
                                </div>
                            )}
                            <div className="psm-field">
                                <label>Paper Width</label>
                                <div className="psm-radio-row">
                                    {[58, 80].map(w => (
                                        <label key={w} className="psm-radio">
                                            <input
                                                type="radio"
                                                value={w}
                                                checked={iminPaperWidth === w}
                                                onChange={() => setIminPaperWidth(w)}
                                            />
                                            <span>{w}mm</span>
                                        </label>
                                    ))}
                                </div>
                            </div>
                        </div>
                    )}

                    {connectionType === 'network' && (
                        <div className="psm-section">
                            <h3 className="psm-section-title">Network Printer IPs</h3>
                            <div className="psm-notice info">
                                Enter the IP address of the thermal printer on your local WiFi network. Default port is 9100.
                            </div>
                            <div className="psm-field-group">
                                <div className="psm-field">
                                    <label>Counter / Bill Printer IP</label>
                                    <input
                                        className="psm-input"
                                        type="text"
                                        placeholder="e.g. 192.168.1.101"
                                        value={counterIp}
                                        onChange={e => setCounterIp(e.target.value)}
                                    />
                                </div>
                                <div className="psm-field">
                                    <label>Kitchen KOT Printer IP</label>
                                    <input
                                        className="psm-input"
                                        type="text"
                                        placeholder="e.g. 192.168.1.102"
                                        value={kitchenIp}
                                        onChange={e => setKitchenIp(e.target.value)}
                                    />
                                </div>
                            </div>
                        </div>
                    )}

                    {(connectionType === 'usb' || connectionType === 'default') && (
                        <div className="psm-section">
                            <h3 className="psm-section-title">
                                {connectionType === 'usb' ? 'USB Printers' : 'OS Default Printer'}
                            </h3>
                            <div className="psm-notice info">
                                {window.UsbPrintBridge && connectionType === 'usb'
                                    ? <span>These printers are mapped natively to your <strong>Android Tablet's USB port</strong>.</span>
                                    : <span>These printers are managed by the <strong>server machine's OS</strong> (not the tablet).</span>}
                            </div>

                            {connectionType === 'usb' && (
                                <>
                                    <div className="psm-printers-toolbar" style={{ display: 'flex', gap: '8px', alignItems: 'center', flexWrap: 'wrap' }}>
                                        <button
                                            type="button"
                                            className="psm-btn-sm"
                                            onClick={fetchOsPrinters}
                                            disabled={loadingPrinters}
                                        >
                                            {loadingPrinters ? '⏳ Refreshing...' : '🔄 Refresh List'}
                                        </button>

                                        {navigator.usb && (
                                            <button
                                                type="button"
                                                className="psm-btn-sm"
                                                style={{ background: '#4f46e5', color: '#fff' }}
                                                onClick={async () => {
                                                    try {
                                                        await navigator.usb.requestDevice({ filters: [] });
                                                        fetchOsPrinters();
                                                    } catch (e) {
                                                        console.warn('USB Device picker cancelled or failed:', e);
                                                    }
                                                }}
                                            >
                                                🔌 Scan / Pair USB Device
                                            </button>
                                        )}

                                        <span className="psm-printer-count">
                                            {osPrinters.length} printer{osPrinters.length !== 1 ? 's' : ''} found
                                        </span>
                                    </div>

                                    {osPrinters.length > 0 ? (
                                        <div className="psm-field-group">
                                            <div className="psm-field">
                                                <label>Bill / Receipt Printer</label>
                                                <select
                                                    className="psm-select"
                                                    value={billPrinterName}
                                                    onChange={e => setBillPrinterName(e.target.value)}
                                                >
                                                    <option value="">-- Select Printer --</option>
                                                    {osPrinters.map(p => {
                                                        const pName = typeof p === 'string' ? p : p.name;
                                                        const pLabel = typeof p === 'string' ? p : p.displayName;
                                                        return (
                                                            <option key={pName} value={pName}>{pLabel}</option>
                                                        );
                                                    })}
                                                </select>
                                            </div>
                                            <div className="psm-field">
                                                <label>Kitchen KOT Printer (optional)</label>
                                                <select
                                                    className="psm-select"
                                                    value={kotPrinterName}
                                                    onChange={e => setKotPrinterName(e.target.value)}
                                                >
                                                    <option value="">-- Same as Bill Printer --</option>
                                                    {osPrinters.map(p => {
                                                        const pName = typeof p === 'string' ? p : p.name;
                                                        const pLabel = typeof p === 'string' ? p : p.displayName;
                                                        return (
                                                            <option key={pName} value={pName}>{pLabel}</option>
                                                        );
                                                    })}
                                                </select>
                                            </div>
                                        </div>
                                    ) : (
                                        <div className="psm-field" style={{ marginTop: '10px' }}>
                                            <label>Printer Name / Device Name</label>
                                            <input
                                                className="psm-input"
                                                type="text"
                                                placeholder="e.g. POS-80C"
                                                value={billPrinterName}
                                                onChange={e => setBillPrinterName(e.target.value)}
                                            />
                                            <span className="psm-field-hint">Enter your Windows OS printer name (e.g. POS-80C) if auto-detection is not listing it.</span>
                                        </div>
                                    )}

                                    <div className="psm-field" style={{ marginTop: '15px' }}>
                                        <label>USB Weighing Scale (Android App Only)</label>
                                        <select
                                            className="psm-select"
                                            value={scaleDeviceName}
                                            onChange={e => setScaleDeviceName(e.target.value)}
                                        >
                                            <option value="">-- Auto-Detect Scale --</option>
                                            {osPrinters.map(p => {
                                                const pName = typeof p === 'string' ? p : p.name;
                                                const pLabel = typeof p === 'string' ? p : p.displayName;
                                                return (
                                                    <option key={pName} value={pName}>{pLabel}</option>
                                                );
                                            })}
                                        </select>
                                        <span className="psm-field-hint">Select the specific USB serial scale if auto-detect fails.</span>
                                    </div>
                                </>
                            )}

                            {connectionType === 'default' && (
                                <div className="psm-notice success">
                                    The server's default OS printer will be used automatically. No configuration needed.
                                </div>
                            )}
                        </div>
                    )}

                    {connectionType === 'bluetooth' && (
                        <div className="psm-section">
                            <h3 className="psm-section-title">3-inch Bluetooth Printer</h3>
                            {(getBluetoothBackend() === 'native' || getBluetoothBackend() === 'cordova') ? (
                                <div className="psm-notice success">
                                    ✅ Native Bluetooth detected (ProBloom APK). Select your paired printer from the dropdown list below.
                                </div>
                            ) : getBluetoothBackend() === 'web' ? (
                                <div className="psm-notice info">
                                    Web Bluetooth connects directly to standard 3-inch thermal printers from Chrome/Edge.
                                </div>
                            ) : (
                                <div className="psm-notice warning">
                                    ⚠️ No Bluetooth backend found. Please open ProBloom in Chrome/Edge or the Android APK.
                                </div>
                            )}

                            <div className="psm-field">
                                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '8px' }}>
                                    <label style={{ margin: 0, fontWeight: 700, fontSize: '13px' }}>
                                        Bluetooth Printer Device
                                    </label>
                                    <button
                                        type="button"
                                        className="psm-btn-sm"
                                        onClick={() => setShowManualBt(!showManualBt)}
                                        style={{ fontSize: '11px', padding: '3px 8px', background: 'transparent', border: '1px solid #cbd5e1', color: '#475569', borderRadius: '4px', cursor: 'pointer' }}
                                    >
                                        {showManualBt ? '📋 Switch to Dropdown' : '✏️ Enter MAC / Name Manually'}
                                    </button>
                                </div>

                                <div className="psm-printers-toolbar" style={{ display: 'flex', gap: '8px', alignItems: 'center', flexWrap: 'wrap', marginBottom: '10px' }}>
                                    {navigator.bluetooth && (
                                        <button
                                            type="button"
                                            className="psm-btn-sm"
                                            style={{ background: '#2563eb', color: '#fff', fontWeight: 600, border: 'none', padding: '7px 14px', borderRadius: '6px', cursor: 'pointer', display: 'flex', alignItems: 'center', gap: '6px' }}
                                            onClick={handleScanBluetooth}
                                            disabled={scanningBt}
                                        >
                                            {scanningBt ? '⏳ Searching Devices…' : '🔍 Scan / Pair Bluetooth Printer'}
                                        </button>
                                    )}
                                    <button
                                        type="button"
                                        className="psm-btn-sm"
                                        onClick={fetchBluetoothDevices}
                                        style={{ padding: '7px 12px', borderRadius: '6px', cursor: 'pointer' }}
                                    >
                                        🔄 Refresh List
                                    </button>
                                    <span className="psm-printer-count" style={{ fontSize: '12px', color: '#64748b', marginLeft: 'auto' }}>
                                        {pairedDevices.length} printer{pairedDevices.length !== 1 ? 's' : ''} available
                                    </span>
                                </div>

                                {!showManualBt ? (
                                    <select
                                        className="psm-select"
                                        value={btAddress}
                                        onChange={e => {
                                            if (e.target.value === '__MANUAL__') {
                                                setShowManualBt(true);
                                            } else {
                                                setBtAddress(e.target.value);
                                            }
                                        }}
                                        style={{ width: '100%', padding: '10px 12px', fontSize: '14px', borderRadius: '6px', border: '1.5px solid #2563eb' }}
                                    >
                                        <option value="">-- Select Bluetooth Printer --</option>
                                        {pairedDevices.map((d, idx) => (
                                            <option key={d.address || d.id || idx} value={d.address || d.id || d.name}>
                                                🖨️ {d.name || 'Bluetooth Printer'} {d.address && d.address !== d.name ? `(${d.address})` : ''}
                                            </option>
                                        ))}
                                        {btAddress && !pairedDevices.some(d => d.address === btAddress || d.name === btAddress || d.id === btAddress) && (
                                            <option value={btAddress}>
                                                🖨️ Selected: {btAddress}
                                            </option>
                                        )}
                                        {osPrinters.length > 0 && (
                                            <optgroup label="System / OS Installed Printers">
                                                {osPrinters.map(p => (
                                                    <option key={`os-3in-${p.name}`} value={p.name}>
                                                        🖥️ {p.displayName || p.name}
                                                    </option>
                                                ))}
                                            </optgroup>
                                        )}
                                        <option value="__MANUAL__">✏️ Enter Custom Address / Name Manually…</option>
                                    </select>
                                ) : (
                                    <div style={{ display: 'flex', gap: '8px' }}>
                                        <input
                                            className="psm-input"
                                            type="text"
                                            placeholder="e.g. 00:11:22:33:44:55 or Printer Name"
                                            value={btAddress}
                                            onChange={e => setBtAddress(e.target.value)}
                                            style={{ flex: 1 }}
                                        />
                                        <button
                                            type="button"
                                            className="psm-btn-sm"
                                            onClick={() => {
                                                if (btAddress) {
                                                    const newEntry = { name: btAddress, address: btAddress, id: btAddress };
                                                    setPairedDevices(prev => [newEntry, ...prev.filter(p => p.address !== btAddress)]);
                                                    try {
                                                        const stored = JSON.parse(localStorage.getItem('km_paired_bt_devices') || '[]');
                                                        localStorage.setItem('km_paired_bt_devices', JSON.stringify([newEntry, ...stored.filter(s => s.address !== btAddress)]));
                                                    } catch (_) {}
                                                }
                                                setShowManualBt(false);
                                            }}
                                            style={{ background: '#10b981', color: '#fff', padding: '0 16px', fontWeight: 600, border: 'none', borderRadius: '6px' }}
                                        >
                                            ✓ Set
                                        </button>
                                    </div>
                                )}

                                <span className="psm-field-hint" style={{ marginTop: '6px', display: 'block', color: '#64748b' }}>
                                    {getBluetoothBackend() === 'web'
                                        ? 'Pick your printer from the dropdown. If you do not see it yet, click "Scan / Pair Bluetooth Printer".'
                                        : 'Select your printer from the dropdown above.'}
                                </span>
                            </div>
                        </div>
                    )}

                    {connectionType === 'mini_bt' && (
                        <div className="psm-section">
                            <h3 className="psm-section-title">Mini Bluetooth Printer (2-inch)</h3>
                            <div className="psm-notice info">
                                🔵 Compact 2-inch thermal printer (32-column layout).
                            </div>
                            {(getBluetoothBackend() === 'native' || getBluetoothBackend() === 'cordova') ? (
                                <div className="psm-notice success">
                                    ✅ Native Bluetooth detected (ProBloom APK). Select your paired printer from the dropdown list below.
                                </div>
                            ) : getBluetoothBackend() === 'web' ? (
                                <div className="psm-notice info">
                                    Web Bluetooth will be used — select or pair your 2-inch printer below.
                                </div>
                            ) : (
                                <div className="psm-notice warning">
                                    ⚠️ No Bluetooth backend found. Use the ProBloom APK or Chrome/Edge browser.
                                </div>
                            )}

                            <div className="psm-field">
                                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '8px' }}>
                                    <label style={{ margin: 0, fontWeight: 700, fontSize: '13px' }}>
                                        Bluetooth Printer Device
                                    </label>
                                    <button
                                        type="button"
                                        className="psm-btn-sm"
                                        onClick={() => setShowManualBt(!showManualBt)}
                                        style={{ fontSize: '11px', padding: '3px 8px', background: 'transparent', border: '1px solid #cbd5e1', color: '#475569', borderRadius: '4px', cursor: 'pointer' }}
                                    >
                                        {showManualBt ? '📋 Switch to Dropdown' : '✏️ Enter MAC / Name Manually'}
                                    </button>
                                </div>

                                <div className="psm-printers-toolbar" style={{ display: 'flex', gap: '8px', alignItems: 'center', flexWrap: 'wrap', marginBottom: '10px' }}>
                                    {navigator.bluetooth && (
                                        <button
                                            type="button"
                                            className="psm-btn-sm"
                                            style={{ background: '#2563eb', color: '#fff', fontWeight: 600, border: 'none', padding: '7px 14px', borderRadius: '6px', cursor: 'pointer', display: 'flex', alignItems: 'center', gap: '6px' }}
                                            onClick={handleScanBluetooth}
                                            disabled={scanningBt}
                                        >
                                            {scanningBt ? '⏳ Searching Devices…' : '🔍 Scan / Pair Bluetooth Printer'}
                                        </button>
                                    )}
                                    <button
                                        type="button"
                                        className="psm-btn-sm"
                                        onClick={fetchBluetoothDevices}
                                        style={{ padding: '7px 12px', borderRadius: '6px', cursor: 'pointer' }}
                                    >
                                        🔄 Refresh List
                                    </button>
                                    <span className="psm-printer-count" style={{ fontSize: '12px', color: '#64748b', marginLeft: 'auto' }}>
                                        {pairedDevices.length} printer{pairedDevices.length !== 1 ? 's' : ''} available
                                    </span>
                                </div>

                                {!showManualBt ? (
                                    <select
                                        className="psm-select"
                                        value={btAddress}
                                        onChange={e => {
                                            if (e.target.value === '__MANUAL__') {
                                                setShowManualBt(true);
                                            } else {
                                                setBtAddress(e.target.value);
                                            }
                                        }}
                                        style={{ width: '100%', padding: '10px 12px', fontSize: '14px', borderRadius: '6px', border: '1.5px solid #2563eb' }}
                                    >
                                        <option value="">-- Select Bluetooth Printer --</option>
                                        {pairedDevices.map((d, idx) => (
                                            <option key={d.address || d.id || idx} value={d.address || d.id || d.name}>
                                                🖨️ {d.name || 'Bluetooth Printer'} {d.address && d.address !== d.name ? `(${d.address})` : ''}
                                            </option>
                                        ))}
                                        {btAddress && !pairedDevices.some(d => d.address === btAddress || d.name === btAddress || d.id === btAddress) && (
                                            <option value={btAddress}>
                                                🖨️ Selected: {btAddress}
                                            </option>
                                        )}
                                        {osPrinters.length > 0 && (
                                            <optgroup label="System / OS Installed Printers">
                                                {osPrinters.map(p => (
                                                    <option key={`os-2in-${p.name}`} value={p.name}>
                                                        🖥️ {p.displayName || p.name}
                                                    </option>
                                                ))}
                                            </optgroup>
                                        )}
                                        <option value="__MANUAL__">✏️ Enter Custom Address / Name Manually…</option>
                                    </select>
                                ) : (
                                    <div style={{ display: 'flex', gap: '8px' }}>
                                        <input
                                            className="psm-input"
                                            type="text"
                                            placeholder="e.g. 00:11:22:33:44:55 or Printer Name"
                                            value={btAddress}
                                            onChange={e => setBtAddress(e.target.value)}
                                            style={{ flex: 1 }}
                                        />
                                        <button
                                            type="button"
                                            className="psm-btn-sm"
                                            onClick={() => {
                                                if (btAddress) {
                                                    const newEntry = { name: btAddress, address: btAddress, id: btAddress };
                                                    setPairedDevices(prev => [newEntry, ...prev.filter(p => p.address !== btAddress)]);
                                                    try {
                                                        const stored = JSON.parse(localStorage.getItem('km_paired_bt_devices') || '[]');
                                                        localStorage.setItem('km_paired_bt_devices', JSON.stringify([newEntry, ...stored.filter(s => s.address !== btAddress)]));
                                                    } catch (_) {}
                                                }
                                                setShowManualBt(false);
                                            }}
                                            style={{ background: '#10b981', color: '#fff', padding: '0 16px', fontWeight: 600, border: 'none', borderRadius: '6px' }}
                                        >
                                            ✓ Set
                                        </button>
                                    </div>
                                )}

                                <span className="psm-field-hint" style={{ marginTop: '6px', display: 'block', color: '#64748b' }}>
                                    {getBluetoothBackend() === 'web'
                                        ? 'Pick your printer from the dropdown. If you do not see it yet, click "Scan / Pair Bluetooth Printer".'
                                        : 'Select your printer from the dropdown above.'}
                                </span>
                            </div>
                        </div>
                    )}

                    {/* ── Section: Logo Configuration ── */}
                    <div className="psm-section psm-logo-section">
                        <div className="psm-section-header">
                            <h3 className="psm-section-title">🖼️ Print Logo Configuration</h3>
                            <div className="psm-toggle-switch">
                                <label className="psm-switch">
                                    <input
                                        type="checkbox"
                                        checked={printLogoOnBill}
                                        onChange={e => setPrintLogoOnBill(e.target.checked)}
                                    />
                                    <span className="psm-slider round"></span>
                                </label>
                                <span className={`psm-toggle-label ${printLogoOnBill ? 'active' : ''}`}>
                                    {printLogoOnBill ? 'Print Logo ON' : 'Print Logo OFF'}
                                </span>
                            </div>
                        </div>

                        {printLogoOnBill && (
                            <div className="psm-logo-body">
                                <div className="psm-field">
                                    <label>Business Logo File / Image URL</label>
                                    <div className="psm-logo-input-row">
                                        <input
                                            className="psm-input"
                                            type="text"
                                            placeholder="https://example.com/logo.png or upload file"
                                            value={logoUrl}
                                            onChange={e => setLogoUrl(e.target.value)}
                                        />
                                        <label className="psm-btn-upload">
                                            📁 Upload Logo
                                            <input
                                                type="file"
                                                accept="image/*"
                                                onChange={handleFileUpload}
                                                style={{ display: 'none' }}
                                            />
                                        </label>
                                    </div>
                                    <span className="psm-field-hint">
                                        The logo will automatically be converted to high-contrast monochrome and scaled for thermal printers.
                                    </span>
                                </div>

                                {logoUrl && (
                                    <div className="psm-logo-preview-box">
                                        <div className="psm-preview-header">
                                            <span>🖨️ Thermal Print Preview</span>
                                            <div className="psm-width-pills">
                                                <button
                                                    type="button"
                                                    className={`psm-pill ${previewPaperWidth === 58 ? 'active' : ''}`}
                                                    onClick={() => setPreviewPaperWidth(58)}
                                                >
                                                    2-inch (58mm)
                                                </button>
                                                <button
                                                    type="button"
                                                    className={`psm-pill ${previewPaperWidth === 80 ? 'active' : ''}`}
                                                    onClick={() => setPreviewPaperWidth(80)}
                                                >
                                                    3-inch (80mm)
                                                </button>
                                            </div>
                                        </div>

                                        <div className="psm-preview-canvas-container">
                                            {processingLogo ? (
                                                <div className="psm-preview-loading">⏳ Processing thermal monochrome logo...</div>
                                            ) : previewDataUrl ? (
                                                <div className="psm-thermal-paper-mock">
                                                    <div className="psm-thermal-paper-cut"></div>
                                                    <img
                                                        src={previewDataUrl}
                                                        alt="Thermal Logo Preview"
                                                        className="psm-thermal-logo-img"
                                                    />
                                                    <div className="psm-thermal-receipt-text">
                                                        [ Centered at Top of Bill ]
                                                    </div>
                                                </div>
                                            ) : (
                                                <div className="psm-preview-error">⚠️ Failed to process logo. Please check image URL or upload file.</div>
                                            )}
                                        </div>
                                        <span className="psm-preview-badge">
                                            ✨ Monochrome Dithered &amp; Centered (Optimized for 2" &amp; 3" Thermal Printers)
                                        </span>
                                    </div>
                                )}
                            </div>
                        )}
                    </div>

                    {/* ── Test Result ── */}
                    {testResult && (
                        <div className={`psm-result ${testResult.success ? 'success' : 'error'}`}>
                            <div>{testResult.success ? '✅' : '❌'} {testResult.message}</div>
                            {!testResult.success && testResult.message?.includes('Android 14') && (
                                <div style={{ marginTop: '10px', display: 'flex', gap: '8px', flexWrap: 'wrap' }}>
                                    {navigator.usb && (
                                        <button
                                            type="button"
                                            className="psm-btn-sm"
                                            style={{ background: '#4f46e5', color: '#fff', padding: '6px 12px', borderRadius: '6px', cursor: 'pointer', border: 'none', fontWeight: 'bold' }}
                                            onClick={async () => {
                                                try {
                                                    const res = await pairWebUsbPrinter();
                                                    setTestResult({ success: true, message: res.message });
                                                } catch (e) {
                                                    setTestResult({ success: false, message: 'WebUSB pairing failed: ' + e.message });
                                                }
                                            }}
                                        >
                                            🔌 Pair USB Printer via JS (WebUSB)
                                        </button>
                                    )}
                                    <button
                                        type="button"
                                        className="psm-btn-sm"
                                        style={{ background: '#2563eb', color: '#fff', padding: '6px 12px', borderRadius: '6px', cursor: 'pointer', border: 'none' }}
                                        onClick={() => {
                                            setConnectionType('bluetooth');
                                            setTestResult(null);
                                        }}
                                    >
                                        📶 Switch to 3-inch Bluetooth
                                    </button>
                                    <button
                                        type="button"
                                        className="psm-btn-sm"
                                        style={{ background: '#0284c7', color: '#fff', padding: '6px 12px', borderRadius: '6px', cursor: 'pointer', border: 'none' }}
                                        onClick={() => {
                                            setConnectionType('mini_bt');
                                            setTestResult(null);
                                        }}
                                    >
                                        🔵 Switch to 2-inch Mini Bluetooth
                                    </button>
                                    {iminAvailable && (
                                        <button
                                            type="button"
                                            className="psm-btn-sm"
                                            style={{ background: '#16a34a', color: '#fff', padding: '6px 12px', borderRadius: '6px', cursor: 'pointer', border: 'none' }}
                                            onClick={() => {
                                                setConnectionType('imin_builtin');
                                                setTestResult(null);
                                            }}
                                        >
                                            🖨️ Switch to iMin Built-in
                                        </button>
                                    )}
                                </div>
                            )}
                        </div>
                    )}

                </div>

                {/* Footer Actions */}
                <div className="psm-footer">
                    <button
                        className="psm-btn-test"
                        onClick={handleTestPrint}
                        disabled={testLoading}
                    >
                        {testLoading ? '⏳ Testing...' : '🧪 Test Print'}
                    </button>
                    <div className="psm-footer-right">
                        <button className="psm-btn-cancel" onClick={onClose}>Cancel</button>
                        <button
                            className="psm-btn-save"
                            onClick={handleSave}
                            disabled={saveLoading}
                        >
                            {saveLoading ? 'Saving...' : '💾 Save Settings'}
                        </button>
                    </div>
                </div>
            </div>
        </div>
    );
}
