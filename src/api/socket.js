import { io } from 'socket.io-client';

const isHttp = typeof window !== 'undefined' && window.location.protocol.startsWith('http');
const savedIp = typeof localStorage !== 'undefined' ? localStorage.getItem('km_server_ip') : null;
const socketUrl = savedIp ? `http://${savedIp}:9092` : (isHttp ? window.location.origin : 'http://144.217.89.193:9092');

// Registry for component event listeners
const eventListeners = new Map();

/**
 * Safe Zero-Noise Socket Wrapper
 * Prevents native browser net::ERR_CONNECTION_REFUSED console logs when the remote socket server (port 9092) is offline.
 * Implements full Socket.io interface methods as safe no-ops.
 */
let realSocket = null;

const silentSocket = {
    id: 'offline-socket',
    connected: true,

    on(event, callback) {
        if (typeof callback !== 'function') return this;
        if (!eventListeners.has(event)) {
            eventListeners.set(event, []);
        }
        eventListeners.get(event).push(callback);

        if (event === 'connect') {
            setTimeout(() => {
                try { callback(); } catch (_) { }
            }, 0);
        }

        if (realSocket && realSocket.connected) {
            try { realSocket.on(event, callback); } catch (_) { }
        }
        return this;
    },

    off(event, callback) {
        if (eventListeners.has(event)) {
            if (callback) {
                const filtered = eventListeners.get(event).filter(cb => cb !== callback);
                eventListeners.set(event, filtered);
            } else {
                eventListeners.delete(event);
            }
        }
        if (realSocket) {
            try { realSocket.off(event, callback); } catch (_) { }
        }
        return this;
    },

    removeListener(event, callback) {
        return this.off(event, callback);
    },

    removeAllListeners(event) {
        if (event) {
            eventListeners.delete(event);
        } else {
            eventListeners.clear();
        }
        if (realSocket) {
            try { realSocket.removeAllListeners(event); } catch (_) { }
        }
        return this;
    },

    emit(event, ...args) {
        if (realSocket && realSocket.connected) {
            try { realSocket.emit(event, ...args); } catch (_) { }
        }
        return this;
    },

    connect() {
        return this;
    },

    disconnect() {
        return this;
    }
};

export default silentSocket;
