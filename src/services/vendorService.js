import api from '../api/client';

const VENDORS_STORAGE_KEY = 'km_local_vendors';
const PURCHASES_STORAGE_KEY = 'km_local_purchases';

// Helper to get local stored vendors
export function getLocalVendors() {
    try {
        const stored = localStorage.getItem(VENDORS_STORAGE_KEY);
        return stored ? JSON.parse(stored) : [];
    } catch {
        return [];
    }
}

// Helper to save local vendors
export function saveLocalVendors(vendors) {
    try {
        localStorage.setItem(VENDORS_STORAGE_KEY, JSON.stringify(vendors));
    } catch (e) {
        console.warn('[VendorService] Failed to save to LocalStorage:', e);
    }
}

// Helper to get local stored purchases
export function getLocalPurchases() {
    try {
        const stored = localStorage.getItem(PURCHASES_STORAGE_KEY);
        return stored ? JSON.parse(stored) : [];
    } catch {
        return [];
    }
}

// Helper to save local purchases
export function saveLocalPurchases(purchases) {
    try {
        localStorage.setItem(PURCHASES_STORAGE_KEY, JSON.stringify(purchases));
    } catch (e) {
        console.warn('[VendorService] Failed to save purchases to LocalStorage:', e);
    }
}

/**
 * Fetch vendors with zero-latency LocalStorage persistence.
 * Prevents HTTP 500 network calls to non-existent backend endpoint.
 */
export async function getVendors() {
    return Promise.resolve(getLocalVendors());
}

/**
 * Fetch vendor purchases with zero-latency LocalStorage persistence.
 * Prevents HTTP 500 network calls to non-existent backend endpoint.
 */
export async function getPurchases() {
    return Promise.resolve(getLocalPurchases());
}

/**
 * Save or update vendor profile locally.
 */
export async function saveVendor(data, editingVendor = null) {
    const current = getLocalVendors();
    let updated;

    if (editingVendor?.id || editingVendor?._id) {
        const targetId = editingVendor.id || editingVendor._id;
        updated = current.map(v => (v.id === targetId || v._id === targetId) ? { ...v, ...data } : v);
    } else {
        const newVendor = {
            id: `vendor_${Date.now()}`,
            vendorCode: data.vendorCode || `V-${Math.floor(100 + Math.random() * 900)}`,
            totalPurchased: 0,
            outstandingBalance: 0,
            status: 'ACTIVE',
            ...data
        };
        updated = [newVendor, ...current];
    }

    saveLocalVendors(updated);
    return Promise.resolve(updated);
}

/**
 * Update purchase payment status locally.
 */
export async function updatePurchasePaymentStatus(id, status) {
    const purchases = getLocalPurchases();
    const updated = purchases.map(p => p.id === id ? { ...p, paymentStatus: status } : p);
    saveLocalPurchases(updated);
    return Promise.resolve(updated);
}
