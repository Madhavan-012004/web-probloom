import axios from 'axios'
import { globalTriggerOffline } from '../context/NetworkContext.jsx'
import logger from '../utils/productionLogger.js'

const isElectron = window.location.protocol === 'file:';
const isAndroid = /android/i.test(navigator.userAgent);
// Dynamic API URL: use relative /api/ for browser so Vite proxy forwards correctly, or saved server IP for mobile/electron
const getApiBaseUrl = () => {
    const savedIp = localStorage.getItem('km_server_ip');
    if (savedIp) return `http://${savedIp}:8080/api/`;
    if (typeof window !== 'undefined' && window.location.protocol.startsWith('http')) {
        return '/api/';
    }
    return 'http://144.217.89.193:8080/api/';
};
const API_BASE_URL = getApiBaseUrl();

// Set session mode immediately based on runtime context — Cloud API mode
if (!localStorage.getItem('km_mode') || localStorage.getItem('km_mode') === 'offline') {
    localStorage.setItem('km_mode', 'online');
}


// Requests that should NOT be retried (mutations that could cause duplicates)
const NON_RETRYABLE_METHODS = new Set(['post', 'put', 'patch', 'delete'])
const NON_RETRYABLE_URLS = ['/auth/login', '/auth/register', '/attendance/checkin', '/attendance/checkout', 'license/status', 'config/mode']

const api = axios.create({
    baseURL: API_BASE_URL,
    timeout: 30000,       // 30s timeout — generous window for cloud server DB queries
})

// ── Request Interceptor: JWT + tenant header + path normalization ──────────────
api.interceptors.request.use(config => {
    const token = localStorage.getItem('km_token')
    if (token) config.headers.Authorization = `Bearer ${token}`

    // Inject stakeholder restaurant scope header if applicable
    const user = (() => {
        try { return JSON.parse(localStorage.getItem('km_user')) } catch { return null }
    })()
    if (user?.role === 'stakeholder') {
        const selectedId = localStorage.getItem('km_selected_restaurant') || 'ALL'
        config.headers['X-Restaurant-Id'] = selectedId
    }

    // Path normalization: ensure requests are relative to the baseURL
    if (config.url) {
        if (config.url.startsWith('/')) config.url = config.url.substring(1);
        if (config.url.startsWith('api/')) config.url = config.url.substring(4);
    }

    // Initialize retry metadata
    config._retryCount = config._retryCount || 0
    return config
})

// ── Response Interceptor: auth, retry, offline detection ──────────────────────
api.interceptors.response.use(
    res => res,
    async err => {
        const config = err.config
        const status = err.response?.status

        // ── Auth errors: redirect to login ──
        const path = window.location.hash?.replace('#', '') || window.location.pathname
        const isPublicDisplayPage =
            path.includes('/waitlist-monitor/') ||
            path.includes('/menu/') ||
            path.includes('/join-waitlist/') ||
            path === '/login' ||
            path === '/license'

        if (status === 403) {
            logger.logError('NETWORK', `HTTP 403 Forbidden (Permission denied) on endpoint: ${config?.url}`, err);
            return Promise.reject(err);
        }

        if (status === 401) {
            logger.logError('NETWORK', `HTTP 401 Unauthorized on endpoint: ${config?.url}`, err);

            if (err.response.data?.code === 'SESSION_INVALID' && localStorage.getItem('km_token') && !isPublicDisplayPage) {
                localStorage.removeItem('km_token')
                localStorage.removeItem('km_user')
                localStorage.removeItem('km_selected_restaurant')
                window.location.hash = '#/login'
                window.location.reload()
                return Promise.reject(err)
            }

            if (isPublicDisplayPage) {
                console.warn('[Auth] Skipping auth redirect — public display page:', path)
                return Promise.reject(err)
            }

            // ── Maintenance guard: do NOT redirect to login during maintenance ──
            const underMaintenance = localStorage.getItem('km_maintenance_active') === 'true'
            if (underMaintenance) {
                console.warn('[Auth] 401 suppressed — system is under maintenance. Tokens preserved.')
                return Promise.reject(err)
            }

            // Only redirect to login if failing request is an explicit auth check or token missing
            const isAuthRoute = config?.url?.includes('/auth/') || config?.url?.includes('/login');
            const hasToken = !!localStorage.getItem('km_token');

            if (!isAuthRoute && hasToken) {
                console.warn('[Auth] Suppressing hard login redirect for background endpoint failure:', config?.url);
                return Promise.reject(err);
            }

            localStorage.removeItem('km_token')
            localStorage.removeItem('km_user')
            localStorage.removeItem('km_selected_restaurant')
            window.location.href = '/#/login'
            return Promise.reject(err)
        }

        // ── Retry logic for network failures (502-504, connection drop) on safe requests ──
        // Do NOT retry timeout errors repeatedly to avoid creating retry storms
        const isTimeout = err.code === 'ECONNABORTED' || err.message?.includes('timeout')
        const isRetryable =
            config &&
            !isTimeout &&
            !NON_RETRYABLE_METHODS.has(config.method?.toLowerCase()) &&
            !NON_RETRYABLE_URLS.some(u => config.url?.includes(u)) &&
            config._retryCount < 2 && // Reduced to 2 retries for ultra-fast UX failure recovery
            (!err.response || (err.response.status > 500 && err.response.status <= 504)) // Exclude 500 (permanent backend bugs)

        if (isRetryable) {
            config._retryCount += 1
            const delay = Math.min(1000 * config._retryCount, 2000)
            console.warn(`⚡ Retrying request [${config._retryCount}/2] after ${delay}ms:`, config.url)
            await new Promise(r => setTimeout(r, delay))
            return api(config)
        }

        // ── Network / server errors: log error without hijacking the full-screen UI ──
        if (!err.response) {
            console.warn('[API Client] Request failed or timed out:', err.config?.url, err.message);
            // Only trigger global offline UI if browser is literally disconnected from network
            if (typeof window !== 'undefined' && window.navigator && window.navigator.onLine === false) {
                globalTriggerOffline('no_internet', null);
            }
        } else if (status === 502 || status === 503 || status === 504) {
            console.warn('[API Client] Gateway/Server status error:', status, err.config?.url);
        }

        return Promise.reject(err)
    }
)

/**
 * Connection mode is set by Spring Boot startup profile.
 * This function only updates the local localStorage flag for UI state.
 * Browser = online mode. EXE (Electron) = offline mode by default.
 */
api.setConnectionMode = (mode) => {
    localStorage.setItem('km_mode', mode);
    return Promise.resolve({ success: true, mode });
}

export default api
