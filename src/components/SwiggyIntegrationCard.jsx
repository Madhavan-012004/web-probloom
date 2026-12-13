import React, { useState, useEffect, useCallback } from 'react';
import api from '../api/client.js';
import './SwiggyIntegrationCard.css';

const STATUS_META = {
    NOT_CONNECTED: { label: 'Not Connected', badgeClass: 'swiggy-badge-neutral', dot: '⚪' },
    CONNECTING: { label: 'Connecting', badgeClass: 'swiggy-badge-warning', dot: '🟡' },
    CONNECTED: { label: 'Connected', badgeClass: 'swiggy-badge-success', dot: '🟢' },
    AUTH_FAILED: { label: 'Authentication Failed', badgeClass: 'swiggy-badge-danger', dot: '🔴' },
    DISCONNECTED: { label: 'Disconnected', badgeClass: 'swiggy-badge-neutral', dot: '⚪' },
    EXPIRED: { label: 'Session Expired', badgeClass: 'swiggy-badge-warning', dot: '🟠' }
};

export default function SwiggyIntegrationCard() {
    const [statusData, setStatusData] = useState(null);
    const [loading, setLoading] = useState(true);
    const [actionLoading, setActionLoading] = useState(false);
    const [uiMessage, setUiMessage] = useState(null);

    const fetchStatus = useCallback(async () => {
        try {
            const res = await api.get('/integrations/swiggy/status');
            if (res.data?.success && res.data?.data) {
                setStatusData(res.data.data);
            }
        } catch (err) {
            setUiMessage({
                type: 'error',
                text: err.response?.data?.message || 'Unable to load Swiggy integration status.'
            });
        } finally {
            setLoading(false);
        }
    }, []);

    useEffect(() => {
        fetchStatus();

        // Detect OAuth callback return via HashRouter query parameters
        const hash = window.location.hash || '';
        const queryIdx = hash.indexOf('?');
        if (queryIdx !== -1) {
            const params = new URLSearchParams(hash.substring(queryIdx + 1));
            const swiggyParam = params.get('swiggy');
            const errMsg = params.get('message');
            if (swiggyParam === 'connected') {
                setUiMessage({ type: 'success', text: 'Swiggy account authorized and connected successfully.' });
            } else if (swiggyParam === 'error') {
                setUiMessage({
                    type: 'error',
                    text: errMsg || 'Swiggy authorization failed or was cancelled.'
                });
            }
        }

        // Refresh status when returning from external browser (Android APK / Web tab)
        const onFocusOrVisible = () => {
            if (document.visibilityState === 'visible') {
                fetchStatus();
            }
        };
        window.addEventListener('focus', fetchStatus);
        document.addEventListener('visibilitychange', onFocusOrVisible);
        return () => {
            window.removeEventListener('focus', fetchStatus);
            document.removeEventListener('visibilitychange', onFocusOrVisible);
        };
    }, [fetchStatus]);

    const handleConnect = async () => {
        setActionLoading(true);
        setUiMessage(null);
        try {
            const isAndroid = /android/i.test(navigator.userAgent) || Boolean(window.Capacitor);
            const platform = isAndroid ? 'android' : 'web';
            const res = await api.get(`/integrations/swiggy/connect?platform=${platform}`);
            const authUrl = res.data?.data?.authorizationUrl;
            if (!authUrl) {
                throw new Error('Backend did not return a Swiggy authorization URL.');
            }
            setStatusData(prev => ({ ...(prev || {}), connectionStatus: 'CONNECTING' }));
            // Open in system browser (on Android APK, _system / window.location.href launches external browser)
            if (isAndroid) {
                window.location.href = authUrl;
            } else {
                const popup = window.open(authUrl, '_blank', 'noopener,noreferrer');
                if (!popup) {
                    window.location.href = authUrl;
                }
            }
        } catch (err) {
            setUiMessage({
                type: 'error',
                text: err.response?.data?.message || err.message || 'Failed to start Swiggy authorization.'
            });
        } finally {
            setActionLoading(false);
        }
    };

    const handleDisconnect = async () => {
        if (!window.confirm('Disconnect Swiggy MCP integration for this restaurant?')) return;
        setActionLoading(true);
        setUiMessage(null);
        try {
            const res = await api.post('/integrations/swiggy/disconnect');
            if (res.data?.success && res.data?.data) {
                setStatusData(res.data.data);
                setUiMessage({ type: 'success', text: 'Swiggy account disconnected.' });
            }
        } catch (err) {
            setUiMessage({
                type: 'error',
                text: err.response?.data?.message || 'Failed to disconnect Swiggy account.'
            });
        } finally {
            setActionLoading(false);
        }
    };

    const handleRefreshToken = async () => {
        setActionLoading(true);
        setUiMessage(null);
        try {
            const res = await api.post('/integrations/swiggy/token/refresh');
            if (res.data?.success && res.data?.data) {
                setStatusData(res.data.data);
                setUiMessage({ type: 'success', text: 'Swiggy OAuth token refreshed successfully.' });
            }
        } catch (err) {
            setUiMessage({
                type: 'error',
                text: err.response?.data?.message || 'Token refresh failed. Please reconnect Swiggy.'
            });
            fetchStatus();
        } finally {
            setActionLoading(false);
        }
    };

    const formatDateTime = (val) => {
        if (!val) return '—';
        try {
            return new Date(val).toLocaleString();
        } catch {
            return String(val);
        }
    };

    const currentStatus = statusData?.connectionStatus || 'NOT_CONNECTED';
    const meta = STATUS_META[currentStatus] || STATUS_META.NOT_CONNECTED;
    const isConnected = currentStatus === 'CONNECTED';
    const showReconnect = currentStatus === 'CONNECTED' || currentStatus === 'AUTH_FAILED' || currentStatus === 'EXPIRED' || currentStatus === 'DISCONNECTED';

    return (
        <div className="swiggy-integration-card">
            <div className="swiggy-card-header">
                <div className="swiggy-title-wrap">
                    <span className="swiggy-logo-badge">SWIGGY</span>
                    <div>
                        <h3 className="swiggy-card-title">SWIGGY INTEGRATION</h3>
                        <p className="swiggy-card-subtitle">Swiggy MCP OAuth 2.1 (PKCE S256) Connection</p>
                    </div>
                </div>
                <span className={`swiggy-status-badge ${meta.badgeClass}`}>
                    <span>{meta.dot}</span> {loading ? 'Checking...' : meta.label}
                </span>
            </div>

            {uiMessage && (
                <div className={`swiggy-alert ${uiMessage.type === 'success' ? 'swiggy-alert-success' : 'swiggy-alert-error'}`}>
                    {uiMessage.type === 'success' ? '✅ ' : '⚠️ '} {uiMessage.text}
                </div>
            )}

            {statusData?.lastError && currentStatus === 'AUTH_FAILED' && (
                <div className="swiggy-alert swiggy-alert-error">
                    <strong>Authentication Error:</strong> {statusData.lastError}
                </div>
            )}

            <div className="swiggy-details-grid">
                <div className="swiggy-detail-item">
                    <span className="swiggy-detail-label">Restaurant ID</span>
                    <span className="swiggy-detail-value">{statusData?.restaurantId ?? '—'}</span>
                </div>
                <div className="swiggy-detail-item">
                    <span className="swiggy-detail-label">Swiggy Account</span>
                    <span className="swiggy-detail-value">{statusData?.swiggyAccountId || (isConnected ? 'Authorized via Swiggy MCP' : '—')}</span>
                </div>
                <div className="swiggy-detail-item">
                    <span className="swiggy-detail-label">Last Connected</span>
                    <span className="swiggy-detail-value">{formatDateTime(statusData?.connectedAt)}</span>
                </div>
                <div className="swiggy-detail-item">
                    <span className="swiggy-detail-label">Last Token Refresh</span>
                    <span className="swiggy-detail-value">{formatDateTime(statusData?.lastRefreshedAt)}</span>
                </div>
            </div>

            <div className="swiggy-actions-row">
                {!isConnected && (
                    <button
                        type="button"
                        className="swiggy-btn swiggy-btn-primary"
                        onClick={handleConnect}
                        disabled={actionLoading || loading}
                    >
                        {actionLoading ? 'Starting OAuth...' : (showReconnect ? '🔄 Reconnect Swiggy' : '🔗 Connect Swiggy')}
                    </button>
                )}

                {isConnected && (
                    <>
                        <button
                            type="button"
                            className="swiggy-btn swiggy-btn-secondary"
                            onClick={handleConnect}
                            disabled={actionLoading}
                        >
                            🔄 Reconnect
                        </button>
                        {statusData?.refreshSupported && (
                            <button
                                type="button"
                                className="swiggy-btn swiggy-btn-secondary"
                                onClick={handleRefreshToken}
                                disabled={actionLoading}
                            >
                                🔑 Refresh Token
                            </button>
                        )}
                        <button
                            type="button"
                            className="swiggy-btn swiggy-btn-danger"
                            onClick={handleDisconnect}
                            disabled={actionLoading}
                        >
                            ✖ Disconnect
                        </button>
                    </>
                )}

                <button
                    type="button"
                    className="swiggy-btn swiggy-btn-ghost"
                    onClick={fetchStatus}
                    disabled={actionLoading}
                    title="Refresh status"
                >
                    ↻ Refresh Status
                </button>
            </div>
        </div>
    );
}
