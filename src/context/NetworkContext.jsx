import React, { createContext, useContext, useState, useCallback, useRef, useEffect } from 'react'

const NetworkContext = createContext(null)

const isElectron = window.location.protocol === 'file:';
const isAndroid = /android/i.test(navigator.userAgent);
// In development only the Vite proxy is checked, so the live server is never contacted
const BACKEND_CANDIDATES = import.meta.env.DEV ? ['/api'] : [
    'http://localhost:8080/api',
    'http://127.0.0.1:8080/api',
    'http://144.217.89.193:8080/api'
];

// Timing constants
const BG_CHECK_INTERVAL_MS = 15_000
const RECOVERY_POLL_MS = 5_000
const PING_TIMEOUT_MS = 4_000
const HEALTH_TIMEOUT_MS = 8_000
const RECHECK_DELAY_MS = 1_000
const RETRY_COUNTDOWN_SEC = 5

export function NetworkProvider({ children }) {
    const [isOffline, setIsOffline] = useState(false)
    const [errorType, setErrorType] = useState(null)
    const [statusCode, setStatusCode] = useState(null)

    const recoveryPollRef = useRef(null)
    const bgCheckRef = useRef(null)
    const isOfflineRef = useRef(false)
    const pendingRecheckRef = useRef(false)

    // Keep ref in sync so non-React code (interceptor) can read it
    useEffect(() => { isOfflineRef.current = isOffline }, [isOffline])

    // ── Go online ─────────────────────────────────────────────────────────────
    const goOnline = useCallback(() => {
        setIsOffline(false)
        setErrorType(null)
        setStatusCode(null)
        // Stop the aggressive recovery polling — background check takes over
        if (recoveryPollRef.current) {
            clearInterval(recoveryPollRef.current)
            recoveryPollRef.current = null
        }
    }, [])

    // ── Start aggressive recovery polling ────────────────────────────────────
    const startRecoveryPolling = useCallback((checkFn) => {
        if (recoveryPollRef.current) return // already polling
        recoveryPollRef.current = setInterval(checkFn, RECOVERY_POLL_MS)
    }, [])

    // ── Fast ping: check candidate endpoints ──────────────────────────────────
    const ping = useCallback(async () => {
        for (const base of BACKEND_CANDIDATES) {
            const controller = new AbortController();
            const id = setTimeout(() => controller.abort(), PING_TIMEOUT_MS);
            try {
                const res = await fetch(`${base}/status/ping`, {
                    method: 'GET',
                    signal: controller.signal,
                    cache: 'no-store',
                });
                clearTimeout(id);
                if (res.ok) return true;
            } catch (_) {
                clearTimeout(id);
            }
        }
        return false;
    }, [])

    // ── Full health check with DB validation ─────────────────────────────────
    const checkHealth = useCallback(async (isRecheck = false) => {
        for (const base of BACKEND_CANDIDATES) {
            const controller = new AbortController();
            const timerId = setTimeout(() => controller.abort(), HEALTH_TIMEOUT_MS);
            try {
                const token = localStorage.getItem('km_token')
                const res = await fetch(`${base}/status`, {
                    method: 'GET',
                    headers: token ? { Authorization: `Bearer ${token}` } : {},
                    signal: controller.signal,
                    cache: 'no-store',
                })
                clearTimeout(timerId);

                // Any real HTTP response (even auth errors) means server is reachable
                if (res.ok || res.status === 401 || res.status === 403 || res.status === 404) {
                    if (isOfflineRef.current) goOnline()
                    return true
                }
            } catch (_) {
                clearTimeout(timerId);
            }
        }

        // 5xx / Failures — double-check before showing overlay to avoid false positives
        if (!isRecheck && !pendingRecheckRef.current) {
            pendingRecheckRef.current = true
            setTimeout(() => {
                pendingRecheckRef.current = false
                checkHealth(true)
            }, RECHECK_DELAY_MS)
            return false
        }

        // Only set offline if device/browser is actually disconnected from the internet
        if (!isOfflineRef.current && typeof window !== 'undefined' && window.navigator && window.navigator.onLine === false) {
            setIsOffline(true)
            setErrorType('no_internet')
            setStatusCode(null)
            startRecoveryPolling(() => checkHealth())
        }
        return false
    }, [goOnline, startRecoveryPolling])

    // ── Background liveness check (always running) ───────────────────────────
    const bgCheck = useCallback(async () => {
        // Skip if offline or if device is online
        if (isOfflineRef.current) return
    }, [])

    useEffect(() => {
        // Handle native online/offline browser events
        const handleOnline = () => goOnline();
        const handleOffline = () => {
            setIsOffline(true);
            setErrorType('no_internet');
        };
        window.addEventListener('online', handleOnline);
        window.addEventListener('offline', handleOffline);

        return () => {
            window.removeEventListener('online', handleOnline);
            window.removeEventListener('offline', handleOffline);
            if (recoveryPollRef.current) clearInterval(recoveryPollRef.current);
        };
    }, [goOnline]);

    // ── Called by the Axios interceptor when a request fails ─────────────────
    const triggerOffline = useCallback((type, code = null) => {
        if (isOfflineRef.current) return;
        if (typeof window !== 'undefined' && window.navigator && window.navigator.onLine === false) {
            setIsOffline(true);
            setErrorType(type || 'no_internet');
            setStatusCode(code);
            startRecoveryPolling(() => checkHealth());
        }
    }, [checkHealth, startRecoveryPolling])

    // ── Manual retry button on the overlay ───────────────────────────────────
    const retryNow = useCallback(() => {
        checkHealth()
    }, [checkHealth])

    return (
        <NetworkContext.Provider value={{ isOffline, errorType, statusCode, triggerOffline, retryNow, RETRY_COUNTDOWN_SEC }}>
            {children}
        </NetworkContext.Provider>
    )
}

export function useNetwork() {
    const ctx = useContext(NetworkContext)
    if (!ctx) throw new Error('useNetwork must be used within <NetworkProvider>')
    return ctx
}

// Singleton bridge — so client.js (non-React) can call triggerOffline
let _triggerOfflineGlobal = null
export function setGlobalTriggerOffline(fn) { _triggerOfflineGlobal = fn }
export function globalTriggerOffline(type, code) { _triggerOfflineGlobal?.(type, code) }
