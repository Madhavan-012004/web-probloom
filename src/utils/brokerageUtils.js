import api from '../api/client.js';

const KEYS = {
    SETTINGS: 'km_brokerage_settings',
    BROKERS: 'km_brokers',
    TRANSACTIONS: 'km_brokerage_transactions',
    CUSTOMER_BROKER_MAP: 'km_customer_broker_map',
};

// ─── Settings ────────────────────────────────────────────────────────────────

export const DEFAULT_BROKERAGE_SETTINGS = {
    allowBrokerageFee: false,
    brokerLabel: 'Broker',
    brokerageCalculationMethod: 'points', // 'points' | 'percentage' | 'fixed' | 'product'

    // Points-based
    pointsPerAmount: 1000,       // e.g. every ₹1000
    pointsPerAmountValue: 10,    // = 10 points

    // Percentage-based
    commissionPercentage: 2,     // 2%

    // Fixed per bill
    fixedCommissionPerBill: 50,  // ₹50 per bill

    // Timing
    awardPointsOn: 'payment_completed', // 'bill_created' | 'payment_completed' | 'credit_paid'
    creditBillBrokerageDelay: true,

    // UI behaviour
    allowBrokerSelectionDuringBilling: true,
};

export function loadBrokerageSettings() {
    try {
        const raw = localStorage.getItem(KEYS.SETTINGS);
        if (!raw) return { ...DEFAULT_BROKERAGE_SETTINGS };
        return { ...DEFAULT_BROKERAGE_SETTINGS, ...JSON.parse(raw) };
    } catch (e) {
        return { ...DEFAULT_BROKERAGE_SETTINGS };
    }
}

export function saveBrokerageSettings(settings) {
    try {
        // Also persist to km_user so Profile.jsx can include it in API save
        const kmUser = JSON.parse(localStorage.getItem('km_user') || '{}');
        kmUser.allowBrokerageFee = settings.allowBrokerageFee;
        kmUser.brokerageSettings = JSON.stringify(settings);
        localStorage.setItem('km_user', JSON.stringify(kmUser));
        localStorage.setItem(KEYS.SETTINGS, JSON.stringify(settings));
    } catch (e) {
        console.error('[Brokerage] Failed to save settings', e);
    }
}

// ─── Brokers CRUD ────────────────────────────────────────────────────────────

export function loadBrokers() {
    try {
        const raw = localStorage.getItem(KEYS.BROKERS);
        const list = raw ? JSON.parse(raw) : [];
        return list.map(b => ({
            ...b,
            mobile: b.mobile || b.phone || '',
            phone: b.phone || b.mobile || '',
        }));
    } catch (e) {
        return [];
    }
}

export function saveBrokers(brokers) {
    try {
        const normalized = brokers.map(b => ({
            ...b,
            mobile: b.mobile || b.phone || '',
            phone: b.phone || b.mobile || '',
        }));
        localStorage.setItem(KEYS.BROKERS, JSON.stringify(normalized));
    } catch (e) {
        console.error('[Brokerage] Failed to save brokers', e);
    }
}

export function addBroker(brokerData) {
    const brokers = loadBrokers();
    const phoneVal = brokerData.mobile || brokerData.phone || '';
    const newBroker = {
        id: `BRK-${Date.now()}`,
        name: '',
        mobile: phoneVal,
        phone: phoneVal,
        address: '',
        category: '',
        commissionType: 'points',  // 'points' | 'percentage' | 'fixed'
        commissionBase: 1000,      // Default base amount for fixed calculation (e.g. per ₹1000)
        commissionRate: 10,
        totalPoints: 0,
        redeemedPoints: 0,
        availablePoints: 0,
        totalBusinessGenerated: 0,
        totalCommissionValue: 0,
        status: 'active',
        notes: '',
        createdAt: new Date().toISOString(),
        updatedAt: new Date().toISOString(),
        ...brokerData,
        mobile: phoneVal,
        phone: phoneVal,
    };
    const updated = [...brokers, newBroker];
    saveBrokers(updated);
    syncBrokerToCustomer(newBroker);
    return newBroker;
}

export function updateBroker(brokerId, updates) {
    const brokers = loadBrokers();
    let updatedBroker = null;
    const updated = brokers.map(b => {
        if (b.id !== brokerId) return b;
        const phoneVal = updates.mobile !== undefined ? updates.mobile : (updates.phone !== undefined ? updates.phone : (b.mobile || b.phone || ''));
        updatedBroker = {
            ...b,
            ...updates,
            mobile: phoneVal,
            phone: phoneVal,
            updatedAt: new Date().toISOString()
        };
        return updatedBroker;
    });
    saveBrokers(updated);
    if (updatedBroker) {
        syncBrokerToCustomer(updatedBroker);
    }
    return updatedBroker;
}

export async function syncBrokerToCustomer(broker) {
    if (!broker || !broker.name) return;
    const phone = broker.mobile || broker.phone || '';

    // 1. Link customer phone and broker ID
    if (phone && broker.id) {
        linkCustomerToBroker(phone, broker.id);
        linkCustomerToBroker(broker.id, broker.id);
    }

    // 2. Sync to local customer list in km_customers
    try {
        const rawCust = localStorage.getItem('km_customers');
        const custs = rawCust ? JSON.parse(rawCust) : [];
        const normPhone = String(phone).trim();
        const normName = String(broker.name).trim().toLowerCase();

        const existsIdx = custs.findIndex(c =>
            (normPhone && String(c.phone || '').trim() === normPhone) ||
            (normName && String(c.name || '').trim().toLowerCase() === normName)
        );

        const custObj = {
            id: broker.id,
            _id: broker.id,
            name: broker.name,
            phone: phone,
            address: broker.address || '',
            category: broker.category || 'Broker',
            role: 'CUSTOMER',
            isBroker: true,
            loyaltyPoints: broker.availablePoints || 0,
            updatedAt: new Date().toISOString(),
        };

        if (existsIdx !== -1) {
            custs[existsIdx] = { ...custs[existsIdx], ...custObj };
        } else {
            custs.push(custObj);
        }
        localStorage.setItem('km_customers', JSON.stringify(custs));
    } catch (e) {
        console.error('[Brokerage] Failed to sync broker to local customer list', e);
    }

    // 3. POST to backend API /customers to store broker in database
    if (api && typeof api.post === 'function') {
        try {
            await api.post('/customers', {
                name: broker.name,
                phone: phone || broker.id,
                address: broker.address || '',
                category: broker.category || 'Broker',
                role: 'CUSTOMER',
                notes: `Broker/Referral Partner - ${broker.category || 'General'}`
            });
            console.log(`[Brokerage] Persisted broker "${broker.name}" to backend /customers database.`);
        } catch (err) {
            console.warn('[Brokerage] Notice on backend /customers POST sync:', err);
        }
    }
}

export function deleteBroker(brokerId) {
    const brokers = loadBrokers();
    saveBrokers(brokers.filter(b => b.id !== brokerId));
}

export function getBrokerById(brokerId) {
    return loadBrokers().find(b => b.id === brokerId) || null;
}

// ─── Customer ↔ Broker Mapping ───────────────────────────────────────────────

export function loadCustomerBrokerMap() {
    try {
        const raw = localStorage.getItem(KEYS.CUSTOMER_BROKER_MAP);
        return raw ? JSON.parse(raw) : {};
    } catch (e) {
        return {};
    }
}

export function saveCustomerBrokerMap(map) {
    try {
        localStorage.setItem(KEYS.CUSTOMER_BROKER_MAP, JSON.stringify(map));
    } catch (e) {
        console.error('[Brokerage] Failed to save customer-broker map', e);
    }
}

export function linkCustomerToBroker(customerId, brokerId) {
    if (!customerId) return;
    const map = loadCustomerBrokerMap();
    if (brokerId) {
        map[String(customerId)] = brokerId;
    } else {
        delete map[String(customerId)];
    }
    saveCustomerBrokerMap(map);
}

export function getBrokerForCustomer(customerId) {
    if (!customerId) return null;
    const map = loadCustomerBrokerMap();
    const brokerId = map[String(customerId)];
    if (brokerId) {
        const mapped = getBrokerById(brokerId);
        if (mapped) return mapped;
    }

    // Direct phone / mobile / name matching with registered brokers
    const brokers = loadBrokers();
    const query = String(customerId).trim().toLowerCase();
    const matched = brokers.find(b => {
        const p = String(b.mobile || b.phone || '').trim().toLowerCase();
        const n = String(b.name || '').trim().toLowerCase();
        return (p && p === query) || (n && n === query) || (b.id && b.id.toLowerCase() === query);
    });
    if (matched) return matched;

    return null;
}

// ─── Brokerage Points Calculation ────────────────────────────────────────────

/**
 * Calculate broker points/commission for a given bill amount.
 * Uses global settings unless a broker-specific override is provided.
 */
export function calculateBrokerPoints(billAmount, settings, brokerOverride = null) {
    if (!billAmount || billAmount <= 0) return { points: 0, commission: 0 };

    const method = brokerOverride?.commissionType || settings.brokerageCalculationMethod;

    switch (method) {
        case 'percentage': {
            const rate = brokerOverride?.commissionRate ?? settings.commissionPercentage;
            const commission = (billAmount * rate) / 100;
            return { points: Math.floor(commission), commission };
        }
        case 'fixed': {
            // Proportional Fixed Fee calculation: (billAmount / baseAmount) * cutFee
            // Example: Bill = ₹1000, Base = ₹1000, Fee = ₹100 => ₹100 cut
            // Example: Bill = ₹500, Base = ₹1000, Fee = ₹100 => ₹50 cut
            const base = brokerOverride?.commissionBase || settings.pointsPerAmount || 1000;
            const cut = brokerOverride?.commissionRate ?? settings.fixedCommissionPerBill ?? 100;
            const commission = (billAmount / (base || 1000)) * cut;
            return { points: Math.floor(commission), commission };
        }
        case 'points':
        default: {
            const threshold = settings.pointsPerAmount || 1000;
            const pointsPerThreshold = settings.pointsPerAmountValue || 10;
            const points = Math.floor(billAmount / threshold) * pointsPerThreshold;
            return { points, commission: 0 };
        }
    }
}

// ─── Brokerage Transactions ───────────────────────────────────────────────────

export function loadBrokerTransactions() {
    try {
        const raw = localStorage.getItem(KEYS.TRANSACTIONS);
        return raw ? JSON.parse(raw) : [];
    } catch (e) {
        return [];
    }
}

export function saveBrokerTransactions(transactions) {
    try {
        localStorage.setItem(KEYS.TRANSACTIONS, JSON.stringify(transactions));
    } catch (e) {
        console.error('[Brokerage] Failed to save transactions', e);
    }
}

/**
 * Add a brokerage transaction and update broker running totals.
 * transactionType: 'earned' | 'redeemed' | 'adjusted' | 'reversed' | 'expired'
 */
export function addBrokerageTransaction({
    brokerId,
    customerId,
    customerName,
    invoiceId,
    invoiceNumber,
    transactionType = 'earned',
    billAmount = 0,
    points = 0,
    commissionAmount = 0,
    reason = '',
    adjustedBy = '',
}) {
    const txn = {
        id: `TXN-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
        brokerId,
        customerId,
        customerName,
        invoiceId,
        invoiceNumber,
        transactionType,
        billAmount,
        points,
        commissionAmount,
        reason,
        adjustedBy,
        createdAt: new Date().toISOString(),
    };

    const transactions = loadBrokerTransactions();
    saveBrokerTransactions([txn, ...transactions]);

    // Update broker running totals
    const brokers = loadBrokers();
    const updated = brokers.map(b => {
        if (b.id !== brokerId) return b;
        let { totalPoints, redeemedPoints, totalBusinessGenerated, totalCommissionValue } = b;
        if (transactionType === 'earned') {
            totalPoints = (totalPoints || 0) + points;
            totalBusinessGenerated = (totalBusinessGenerated || 0) + billAmount;
            totalCommissionValue = (totalCommissionValue || 0) + commissionAmount;
        } else if (transactionType === 'redeemed') {
            redeemedPoints = (redeemedPoints || 0) + points;
        } else if (transactionType === 'adjusted') {
            totalPoints = (totalPoints || 0) + points; // negative for deduction
        } else if (transactionType === 'reversed') {
            totalPoints = Math.max(0, (totalPoints || 0) - points);
            totalBusinessGenerated = Math.max(0, (totalBusinessGenerated || 0) - billAmount);
        }
        const availablePoints = Math.max(0, totalPoints - (redeemedPoints || 0));
        return { ...b, totalPoints, redeemedPoints, availablePoints, totalBusinessGenerated, totalCommissionValue, updatedAt: new Date().toISOString() };
    });
    saveBrokers(updated);

    return txn;
}

/**
 * Reverse all 'earned' transactions for a given invoice (on bill cancellation/return).
 * Returns the total points reversed.
 */
export function reverseBrokerageForInvoice(invoiceId, partialAmount = null) {
    const transactions = loadBrokerTransactions();
    const settings = loadBrokerageSettings();

    let pointsReversed = 0;

    const original = transactions.find(
        t => t.invoiceId === invoiceId && t.transactionType === 'earned'
    );
    if (!original) return 0;

    let reversePoints = original.points;
    let reverseBillAmount = original.billAmount;

    // Partial return: prorate points
    if (partialAmount !== null && original.billAmount > 0) {
        const ratio = partialAmount / original.billAmount;
        reversePoints = Math.floor(original.points * ratio);
        reverseBillAmount = partialAmount;
    }

    if (reversePoints > 0) {
        addBrokerageTransaction({
            brokerId: original.brokerId,
            customerId: original.customerId,
            customerName: original.customerName,
            invoiceId,
            invoiceNumber: original.invoiceNumber,
            transactionType: 'reversed',
            billAmount: reverseBillAmount,
            points: reversePoints,
            reason: partialAmount !== null ? `Partial return ₹${partialAmount}` : 'Bill cancellation',
            adjustedBy: 'System',
        });
        pointsReversed = reversePoints;
    }

    return pointsReversed;
}

export function getBrokerTransactions(brokerId = null) {
    const all = loadBrokerTransactions();
    if (!brokerId) return all;
    return all.filter(t => t.brokerId === brokerId);
}

// ─── Dashboard Aggregates ─────────────────────────────────────────────────────

export function getBrokerDashboardStats() {
    const brokers = loadBrokers();
    const active = brokers.filter(b => b.status === 'active');
    const totals = brokers.reduce(
        (acc, b) => ({
            totalPointsIssued: acc.totalPointsIssued + (b.totalPoints || 0),
            totalPointsRedeemed: acc.totalPointsRedeemed + (b.redeemedPoints || 0),
            totalBusiness: acc.totalBusiness + (b.totalBusinessGenerated || 0),
            totalCommission: acc.totalCommission + (b.totalCommissionValue || 0),
        }),
        { totalPointsIssued: 0, totalPointsRedeemed: 0, totalBusiness: 0, totalCommission: 0 }
    );
    return {
        totalBrokers: brokers.length,
        activeBrokers: active.length,
        ...totals,
    };
}
