/**
 * DairyDoorLockService.js
 * Hardware Integration Abstraction & State Machine for Cold-Storage Room Digital Lock.
 * 
 * Provides software state management, unlock authorization validation, deduplication,
 * audit logging, and hardware event subscription interface.
 */

export const DOOR_STATES = {
    LOCKED: 'LOCKED',
    UNLOCK_REQUESTED: 'UNLOCK_REQUESTED',
    UNLOCKED: 'UNLOCKED',
    DOOR_OPEN: 'DOOR_OPEN',
    DOOR_CLOSED: 'DOOR_CLOSED',
    HARDWARE_DISCONNECTED: 'HARDWARE_DISCONNECTED',
};

class DairyDoorLockService {
    constructor() {
        this.currentState = DOOR_STATES.LOCKED;
        this.listeners = new Set();
        this.auditLog = [];
        this.isUnlockInProgress = false;
        this.mockTimer = null;
        // Hardware adapter configuration
        this.hardwareConfig = {
            adapterType: 'SIMULATED_MOCK_CONTROLLER',
            isConnected: true, // Mock connection status
            isSimulated: true, // Explicit flag — never claim physical hardware is attached when using mock
            ipAddress: '192.168.1.120',
            port: 8080,
            unlockDurationMs: 5000,
        };
    }

    /**
     * Subscribe to real-time door state and hardware feedback events
     */
    subscribe(callback) {
        if (typeof callback === 'function') {
            this.listeners.add(callback);
            // Immediately notify listener of current state
            callback(this.getDoorState());
        }
        return () => this.listeners.delete(callback);
    }

    notifyListeners() {
        const payload = this.getDoorState();
        this.listeners.forEach(cb => {
            try {
                cb(payload);
            } catch (err) {
                console.error('[DairyDoorLockService] Listener error:', err);
            }
        });
    }

    getDoorState() {
        return {
            state: this.currentState,
            isUnlockInProgress: this.isUnlockInProgress,
            isSimulated: this.hardwareConfig.isSimulated,
            isConnected: this.hardwareConfig.isConnected,
            adapterType: this.hardwareConfig.adapterType,
            lastAuditLog: this.auditLog[this.auditLog.length - 1] || null,
        };
    }

    getAuditLogs() {
        return [...this.auditLog];
    }

    /**
     * Requests authorization to unlock the cold room door.
     * MUST only be called after payment confirmation and successful dispatch creation.
     */
    async requestUnlockAuthorization({ billId, billNumber, totalAmount, paymentStatus, paymentMethod, operator }) {
        // Rule 1: Strict Payment Verification Check
        if (paymentStatus !== 'PAID' && paymentStatus !== 'COMPLETED' && paymentStatus !== 'SUCCESS') {
            const errLog = this.logAudit({
                billId,
                billNumber,
                operator: operator || 'Terminal Operator',
                action: 'UNLOCK_DENIED',
                reason: 'Unverified or incomplete payment status',
                status: 'FAILED',
            });
            throw new Error('Unlock Denied: Door authorization requires a confirmed, successful payment.');
        }

        // Rule 2: Deduplication Safeguard (prevent double-click or duplicate payment triggers)
        if (this.isUnlockInProgress) {
            this.logAudit({
                billId,
                billNumber,
                operator: operator || 'Terminal Operator',
                action: 'UNLOCK_DUPLICATE_REJECTED',
                reason: 'Unlock command already in progress',
                status: 'WARNING',
            });
            return { success: false, message: 'Unlock request already in progress' };
        }

        // Rule 3: Hardware Availability Safeguard
        if (!this.hardwareConfig.isConnected) {
            this.currentState = DOOR_STATES.HARDWARE_DISCONNECTED;
            this.notifyListeners();
            this.logAudit({
                billId,
                billNumber,
                operator: operator || 'Terminal Operator',
                action: 'UNLOCK_FAILED',
                reason: 'Cold room door controller is disconnected or offline',
                status: 'FAILED',
            });
            throw new Error('Door Controller Offline: Hardware connection not detected.');
        }

        // Proceed with unlock state transition
        this.isUnlockInProgress = true;
        this.currentState = DOOR_STATES.UNLOCK_REQUESTED;
        this.notifyListeners();

        const auditEntry = this.logAudit({
            billId,
            billNumber,
            totalAmount,
            paymentMethod,
            operator: operator || 'Terminal Operator',
            action: 'UNLOCK_REQUESTED',
            reason: 'Confirmed bill payment & dispatch completed',
            status: 'PENDING',
        });

        try {
            // Hardware Controller Integration Point
            // In production, this invokes HTTP REST, MQTT, WebSockets, or Serial Relay command to physical controller
            const result = await this.executeHardwareUnlockSignal(auditEntry);

            this.currentState = DOOR_STATES.UNLOCKED;
            auditEntry.status = 'SUCCESS';
            auditEntry.controllerResponse = result.response;
            this.notifyListeners();

            // Simulate automatic door open & re-lock cycle for developer/testing UX
            this.scheduleMockDoorCycle();

            return {
                success: true,
                isSimulated: this.hardwareConfig.isSimulated,
                message: 'Door unlock authorization granted successfully',
                state: this.currentState,
            };
        } catch (err) {
            this.currentState = DOOR_STATES.LOCKED;
            this.isUnlockInProgress = false;
            auditEntry.status = 'FAILED';
            auditEntry.error = err.message;
            this.notifyListeners();
            throw err;
        }
    }

    /**
     * Internal hardware signal handler (Mock Adapter for development & UI testing)
     */
    async executeHardwareUnlockSignal(auditEntry) {
        return new Promise((resolve) => {
            setTimeout(() => {
                resolve({
                    success: true,
                    response: {
                        relayStatus: 'ENERGIZED',
                        signalTimeMs: 120,
                        controllerId: 'COLD_ROOM_LOCK_01',
                    },
                });
            }, 600); // 600ms latency simulation
        });
    }

    /**
     * Simulates physical door opening and automatic locking upon closure for testing
     */
    scheduleMockDoorCycle() {
        if (this.mockTimer) clearTimeout(this.mockTimer);

        // State 1: Door Opened after 2 seconds
        this.mockTimer = setTimeout(() => {
            this.currentState = DOOR_STATES.DOOR_OPEN;
            this.notifyListeners();

            // State 2: Door Closed after 4 seconds
            this.mockTimer = setTimeout(() => {
                this.currentState = DOOR_STATES.DOOR_CLOSED;
                this.notifyListeners();

                // State 3: Lock Re-engaged after 1 second
                this.mockTimer = setTimeout(() => {
                    this.currentState = DOOR_STATES.LOCKED;
                    this.isUnlockInProgress = false;
                    this.notifyListeners();
                }, 1000);
            }, 4000);
        }, 2000);
    }

    logAudit(entry) {
        const record = {
            id: `audit_${Date.now()}_${Math.random().toString(36).substring(2, 6)}`,
            timestamp: new Date().toISOString(),
            isSimulated: this.hardwareConfig.isSimulated,
            ...entry,
        };
        this.auditLog.push(record);
        if (this.auditLog.length > 100) this.auditLog.shift(); // Keep last 100 entries
        return record;
    }
}

// Export singleton instance
export const doorLockService = new DairyDoorLockService();
export default doorLockService;
