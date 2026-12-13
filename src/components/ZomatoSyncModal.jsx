import React, { useState, useEffect } from 'react';
import api from '../api/client.js';
import './ZomatoSyncModal.css';

export default function ZomatoSyncModal({ isOpen, onClose, onItemStockUpdated }) {
    const [activeTab, setActiveTab] = useState('sync'); // 'sync' | 'settings' | 'preview'
    const [loading, setLoading] = useState(false);
    const [config, setConfig] = useState({
        resId: '',
        posId: '',
        apiKey: '',
        apiSecret: '',
        webhookSecret: '',
        baseUrl: 'https://api.zomato.com',
        enabled: false,
        autoAccept: false,
        defaultPrepTime: 20,
        packagingChargeType: 'NONE',
        packagingChargeValue: 0,
        gstType: 'services',
        lastMenuSyncAt: null,
        lastMenuSyncStatus: 'IDLE',
        lastMenuSyncMessage: '',
        moderationStatus: 'NONE'
    });
    const [previewData, setPreviewData] = useState(null);
    const [savingSettings, setSavingSettings] = useState(false);
    const [syncingMenu, setSyncingMenu] = useState(false);
    const [message, setMessage] = useState(null);

    useEffect(() => {
        if (isOpen) {
            loadConfig();
        }
    }, [isOpen]);

    const loadConfig = async () => {
        setLoading(true);
        try {
            const res = await api.get('/integrations/zomato/config');
            if (res.data?.success && res.data?.data) {
                setConfig(res.data.data);
            }
        } catch (e) {
            console.error('Failed to load Zomato config:', e);
        } finally {
            setLoading(false);
        }
    };

    const handleSaveSettings = async (e) => {
        e?.preventDefault();
        setSavingSettings(true);
        setMessage(null);
        try {
            const res = await api.post('/integrations/zomato/config', config);
            if (res.data?.success) {
                setConfig(res.data.data);
                setMessage({ type: 'success', text: 'Zomato configuration saved successfully!' });
            }
        } catch (e) {
            setMessage({ type: 'error', text: 'Failed to save config: ' + (e.response?.data?.message || e.message) });
        } finally {
            setSavingSettings(false);
        }
    };

    const handleLoadPreview = async () => {
        setLoading(true);
        try {
            const res = await api.get('/integrations/zomato/menu/preview');
            if (res.data?.success) {
                setPreviewData(res.data.data);
            }
        } catch (e) {
            setMessage({ type: 'error', text: 'Preview generation failed: ' + (e.response?.data?.message || e.message) });
        } finally {
            setLoading(false);
        }
    };

    const handleSyncMenu = async () => {
        if (!config.resId) {
            setMessage({ type: 'error', text: 'Please configure Restaurant ID (res_id) first in the Settings tab.' });
            setActiveTab('settings');
            return;
        }
        setSyncingMenu(true);
        setMessage(null);
        try {
            const res = await api.post('/integrations/zomato/menu/sync');
            if (res.data?.success) {
                setMessage({ type: 'success', text: `Menu sync submitted! Synced ${res.data.itemCount} items across ${res.data.categoryCount} categories.` });
                loadConfig();
            } else {
                setMessage({ type: 'error', text: res.data?.message || 'Zomato sync failed' });
            }
        } catch (e) {
            setMessage({ type: 'error', text: 'Sync error: ' + (e.response?.data?.message || e.message) });
        } finally {
            setSyncingMenu(false);
        }
    };

    if (!isOpen) return null;

    return (
        <div className="zomato-modal-overlay">
            <div className="zomato-modal-card">
                <div className="zomato-modal-header">
                    <div className="zomato-modal-title">
                        <span className="zomato-badge-logo">ZOMATO</span>
                        <div>
                            <h2>Zomato Integration Engine</h2>
                            <p>Online Ordering v3 Menu Sync & Live Inventory Control</p>
                        </div>
                    </div>
                    <button className="zomato-close-btn" onClick={onClose}>&times;</button>
                </div>

                <div className="zomato-tabs-bar">
                    <button
                        className={`zomato-tab-btn ${activeTab === 'sync' ? 'active' : ''}`}
                        onClick={() => setActiveTab('sync')}
                    >
                        🔄 Menu Sync
                    </button>
                    <button
                        className={`zomato-tab-btn ${activeTab === 'preview' ? 'active' : ''}`}
                        onClick={() => { setActiveTab('preview'); handleLoadPreview(); }}
                    >
                        👁️ Preview v3 JSON
                    </button>
                    <button
                        className={`zomato-tab-btn ${activeTab === 'settings' ? 'active' : ''}`}
                        onClick={() => setActiveTab('settings')}
                    >
                        ⚙️ API Credentials & Rules
                    </button>
                </div>

                {message && (
                    <div className={`zomato-alert ${message.type}`}>
                        {message.type === 'success' ? '✅ ' : '❌ '} {message.text}
                    </div>
                )}

                <div className="zomato-modal-body">
                    {/* TAB 1: MENU SYNC */}
                    {activeTab === 'sync' && (
                        <div className="zomato-sync-view">
                            <div className="zomato-status-banner">
                                <div className="zomato-status-left">
                                    <span className="zomato-status-label">Current Integration Status:</span>
                                    <span className={`zomato-status-pill ${config.enabled ? 'active' : 'disabled'}`}>
                                        {config.enabled ? '● Integration Active' : '○ Disabled'}
                                    </span>
                                    <span className={`zomato-status-pill sync-${(config.lastMenuSyncStatus || 'idle').toLowerCase()}`}>
                                        Menu: {config.lastMenuSyncStatus || 'IDLE'}
                                    </span>
                                </div>
                                <div className="zomato-status-right">
                                    <span>Last Synced: {config.lastMenuSyncAt ? new Date(config.lastMenuSyncAt).toLocaleString() : 'Never'}</span>
                                </div>
                            </div>

                            {config.lastMenuSyncMessage && (
                                <div className="zomato-log-box">
                                    <strong>Latest Status Note:</strong> {config.lastMenuSyncMessage}
                                </div>
                            )}

                            <div className="zomato-guidelines-box">
                                <h4>📋 Zomato v3 Sync Rules Applied Automatically:</h4>
                                <ul>
                                    <li><strong>Dietary Tag:</strong> Veg / Non-Veg auto-applied to each item.</li>
                                    <li><strong>GST Tag:</strong> Classified as <code>{config.gstType || 'services'}</code> (5% GST for restaurant services).</li>
                                    <li><strong>Entity Hierarchy:</strong> Stable <code>vendorEntityId</code> generated for categories, subcategories, items, and variants.</li>
                                    <li><strong>Timings:</strong> Formatted into compliant 30-minute interval slots.</li>
                                    <li><strong>Descriptions:</strong> Blocked keywords filtered and clamped under 500 characters.</li>
                                </ul>
                            </div>

                            <div className="zomato-sync-actions">
                                <button
                                    className="zomato-sync-btn"
                                    onClick={handleSyncMenu}
                                    disabled={syncingMenu}
                                >
                                    {syncingMenu ? 'Pushing Menu to Zomato...' : '🚀 Push Live Menu to Zomato'}
                                </button>
                                <button
                                    className="zomato-secondary-btn"
                                    onClick={() => { setActiveTab('preview'); handleLoadPreview(); }}
                                >
                                    Inspect Payload Before Sending
                                </button>
                            </div>
                        </div>
                    )}

                    {/* TAB 2: PREVIEW JSON */}
                    {activeTab === 'preview' && (
                        <div className="zomato-preview-view">
                            <div className="zomato-preview-header">
                                <span>Validated Zomato v3 Schema Payload</span>
                                <button className="zomato-mini-btn" onClick={handleLoadPreview} disabled={loading}>
                                    🔄 Refresh Payload
                                </button>
                            </div>
                            <pre className="zomato-code-block">
                                {loading ? 'Generating v3 Schema payload...' : JSON.stringify(previewData, null, 2)}
                            </pre>
                        </div>
                    )}

                    {/* TAB 3: SETTINGS & CREDENTIALS */}
                    {activeTab === 'settings' && (
                        <form className="zomato-settings-form" onSubmit={handleSaveSettings}>
                            <div className="zomato-form-grid">
                                <div className="zomato-field-group">
                                    <label>Zomato Restaurant ID (res_id) *</label>
                                    <input
                                        type="text"
                                        placeholder="e.g. 19284755"
                                        value={config.resId || ''}
                                        onChange={(e) => setConfig({ ...config, resId: e.target.value })}
                                        required
                                    />
                                    <small>Provided by your Zomato account manager / POC</small>
                                </div>

                                <div className="zomato-field-group">
                                    <label>POS Vendor ID (pos_id)</label>
                                    <input
                                        type="text"
                                        placeholder="e.g. PROBLOOM_POS"
                                        value={config.posId || ''}
                                        onChange={(e) => setConfig({ ...config, posId: e.target.value })}
                                    />
                                    <small>Vendor POS ID created by Zomato</small>
                                </div>

                                <div className="zomato-field-group">
                                    <label>API Key / Auth Header</label>
                                    <input
                                        type="password"
                                        placeholder="Enter Zomato API Key"
                                        value={config.apiKey || ''}
                                        onChange={(e) => setConfig({ ...config, apiKey: e.target.value })}
                                    />
                                </div>

                                <div className="zomato-field-group">
                                    <label>API Base URL</label>
                                    <select
                                        value={config.baseUrl || 'https://api.zomato.com'}
                                        onChange={(e) => setConfig({ ...config, baseUrl: e.target.value })}
                                    >
                                        <option value="https://api.zomato.com">Production (https://api.zomato.com)</option>
                                        <option value="https://sandbox.zomato.com">Sandbox / Staging (https://sandbox.zomato.com)</option>
                                    </select>
                                </div>

                                <div className="zomato-field-group">
                                    <label>GST Classification Tag</label>
                                    <select
                                        value={config.gstType || 'services'}
                                        onChange={(e) => setConfig({ ...config, gstType: e.target.value })}
                                    >
                                        <option value="services">Services (5% GST - Standard Restaurants)</option>
                                        <option value="goods">Goods (Retail Sweets / Bakery Items)</option>
                                    </select>
                                </div>

                                <div className="zomato-field-group">
                                    <label>Packaging Charge Rule</label>
                                    <select
                                        value={config.packagingChargeType || 'NONE'}
                                        onChange={(e) => setConfig({ ...config, packagingChargeType: e.target.value })}
                                    >
                                        <option value="NONE">No Extra Packaging Charge</option>
                                        <option value="ORDER_LEVEL">Order Level (Max ₹60)</option>
                                        <option value="ITEM_LEVEL">Item Level (Max ₹150)</option>
                                    </select>
                                </div>

                                {config.packagingChargeType !== 'NONE' && (
                                    <div className="zomato-field-group">
                                        <label>Packaging Charge Amount (₹)</label>
                                        <input
                                            type="number"
                                            min="0"
                                            max={config.packagingChargeType === 'ORDER_LEVEL' ? '60' : '150'}
                                            value={config.packagingChargeValue || 0}
                                            onChange={(e) => setConfig({ ...config, packagingChargeValue: parseFloat(e.target.value) || 0 })}
                                        />
                                    </div>
                                )}

                                <div className="zomato-field-group">
                                    <label>Default Kitchen Preparation Time (Minutes)</label>
                                    <input
                                        type="number"
                                        min="5"
                                        max="120"
                                        value={config.defaultPrepTime || 20}
                                        onChange={(e) => setConfig({ ...config, defaultPrepTime: parseInt(e.target.value) || 20 })}
                                    />
                                </div>

                                <div className="zomato-field-group checkbox-group">
                                    <label className="zomato-switch-label">
                                        <input
                                            type="checkbox"
                                            checked={!!config.enabled}
                                            onChange={(e) => setConfig({ ...config, enabled: e.target.checked })}
                                        />
                                        <span>Enable Zomato Integration Channel</span>
                                    </label>
                                </div>

                                <div className="zomato-field-group checkbox-group">
                                    <label className="zomato-switch-label">
                                        <input
                                            type="checkbox"
                                            checked={!!config.autoAccept}
                                            onChange={(e) => setConfig({ ...config, autoAccept: e.target.checked })}
                                        />
                                        <span>Auto-Accept Incoming Orders (with default prep time)</span>
                                    </label>
                                </div>
                            </div>

                            <div className="zomato-form-footer">
                                <button type="submit" className="zomato-save-btn" disabled={savingSettings}>
                                    {savingSettings ? 'Saving Settings...' : 'Save Configuration'}
                                </button>
                            </div>
                        </form>
                    )}
                </div>
            </div>
        </div>
    );
}
