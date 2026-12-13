// ── Customer Visit / Service Day Assignment Utilities ──────────────────────
export const DAYS_OF_WEEK = [
    'Monday',
    'Tuesday',
    'Wednesday',
    'Thursday',
    'Friday',
    'Saturday',
    'Sunday'
];

export const DAY_SHORT_CODES = {
    Monday: 'MON',
    Tuesday: 'TUE',
    Wednesday: 'WED',
    Thursday: 'THU',
    Friday: 'FRI',
    Saturday: 'SAT',
    Sunday: 'SUN'
};

const LS_CUSTOMER_DAYS_KEY = 'km_customer_days';

/**
 * Get all stored customer day assignments from localStorage.
 * Format: { [customerIdOrPhone]: ['Monday', 'Thursday'] }
 */
export function getStoredCustomerDaysMap() {
    try {
        const raw = localStorage.getItem(LS_CUSTOMER_DAYS_KEY);
        return raw ? JSON.parse(raw) : {};
    } catch (_) {
        return {};
    }
}

/**
 * Save day assignments for a customer by key (id, _id, or phone).
 */
export function saveCustomerAssignedDays(customerOrId, days = []) {
    if (!customerOrId) return;

    let keys = [];
    if (typeof customerOrId === 'object') {
        if (customerOrId.id) keys.push(String(customerOrId.id));
        if (customerOrId._id) keys.push(String(customerOrId._id));
        if (customerOrId.phone) keys.push(String(customerOrId.phone).trim());
        if (customerOrId.mobile) keys.push(String(customerOrId.mobile).trim());
    } else {
        keys.push(String(customerOrId).trim());
    }

    if (keys.length === 0) return;

    try {
        const map = getStoredCustomerDaysMap();
        const validDays = Array.isArray(days)
            ? days.filter(d => DAYS_OF_WEEK.includes(d))
            : [];

        keys.forEach(k => {
            if (k) map[k] = validDays;
        });

        localStorage.setItem(LS_CUSTOMER_DAYS_KEY, JSON.stringify(map));
    } catch (e) {
        console.warn('Failed to save customer assigned days:', e);
    }
}

/**
 * Get assigned days for a single customer object or id.
 */
export function getCustomerAssignedDays(customer) {
    if (!customer) return [];

    // 1. If assignedDays exists directly on customer object (e.g. from local edit)
    if (Array.isArray(customer.assignedDays) && customer.assignedDays.length > 0) {
        return customer.assignedDays.filter(d => DAYS_OF_WEEK.includes(d));
    }

    // 2. Lookup in local storage map using id, _id, or phone
    const map = getStoredCustomerDaysMap();
    const idKey = customer.id ? String(customer.id) : null;
    const _idKey = customer._id ? String(customer._id) : null;
    const phoneKey = customer.phone ? String(customer.phone).trim() : (customer.mobile ? String(customer.mobile).trim() : null);

    if (idKey && map[idKey]) return map[idKey];
    if (_idKey && map[_idKey]) return map[_idKey];
    if (phoneKey && map[phoneKey]) return map[phoneKey];

    return [];
}

/**
 * Enrich customer array with `assignedDays` property.
 */
export function enrichCustomersWithDays(customers = []) {
    if (!Array.isArray(customers)) return [];
    return customers.map(c => {
        const assignedDays = getCustomerAssignedDays(c);
        return {
            ...c,
            assignedDays
        };
    });
}

/**
 * Filter customer list by selected day ('All' or specific day name e.g. 'Monday').
 */
export function filterCustomersByDay(customers = [], selectedDay = 'All') {
    if (!Array.isArray(customers)) return [];
    if (!selectedDay || selectedDay === 'All' || selectedDay === 'All Customers') {
        return customers;
    }

    return customers.filter(c => {
        const days = Array.isArray(c.assignedDays) ? c.assignedDays : getCustomerAssignedDays(c);
        return days.includes(selectedDay);
    });
}
