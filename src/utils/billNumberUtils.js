/**
 * Utility for Employee-Specific Bill Number Generation, Biller Metadata Binding,
 * Offline Sequence Isolation, and Sales History Filtering.
 */

/**
 * Returns a short employee code string (e.g., 'W1', 'W2', 'B1', 'B2', 'S1') or '' for Owner.
 */
export function getEmployeeCode(user) {
    if (!user || user.role === 'owner' || user.isProBloomAdmin) {
        return '';
    }

    if (user.employeeCode && typeof user.employeeCode === 'string' && user.employeeCode.trim()) {
        return user.employeeCode.trim().toUpperCase();
    }

    const name = (user.name || '').trim();
    const role = (user.role || 'biller').toLowerCase();

    // 1. Try to extract explicit role abbreviation + number from name (e.g., "Waiter 1" -> "W1", "Biller 2" -> "B2")
    const match = name.match(/(waiter|biller|staff|emp|employee|w|b|m|s)\s*(\d+)/i);
    if (match) {
        const prefix = match[1][0].toUpperCase();
        const num = match[2];
        return `${prefix}${num}`;
    }

    // 2. If name doesn't contain a number, try role initial + user ID hash or index
    const roleInitial = (role === 'waiter' ? 'W' : role === 'biller' ? 'B' : role === 'inventory' ? 'I' : 'E');

    if (user._id || user.id) {
        const idStr = String(user._id || user.id);
        const shortHex = idStr.slice(-2).toUpperCase();
        return `${roleInitial}-${shortHex}`;
    }

    const words = name.split(/\s+/).filter(Boolean);
    const initials = words.map(w => w[0]?.toUpperCase()).join('').slice(0, 2);
    return initials ? `${roleInitial}-${initials}` : roleInitial;
}

/**
 * Generates an employee-specific bill number with an independent offline counter.
 * Examples:
 * Owner -> DIS-000001
 * Waiter 1 -> DIS-W1-000001
 * Waiter 2 -> DIS-W2-000001
 * Biller 1 -> DIS-B1-000001
 */
export function generateBillNumber(user, modePrefix = 'DIS') {
    const empCode = getEmployeeCode(user);
    const prefix = modePrefix.toUpperCase();

    // Per-user isolated sequence key to prevent offline collisions across devices / users
    const userKey = user?._id || user?.id || user?.email || 'owner';
    const seqStorageKey = `pos_bill_seq_${prefix}_${userKey}`;

    let currentSeq = 1;
    try {
        const raw = localStorage.getItem(seqStorageKey);
        if (raw) currentSeq = parseInt(raw, 10) || 1;
    } catch (_) { }

    const seqStr = String(currentSeq).padStart(6, '0');
    const billNumber = empCode ? `${prefix}-${empCode}-${seqStr}` : `${prefix}-${seqStr}`;

    // Increment and store next sequence
    try {
        localStorage.setItem(seqStorageKey, String(currentSeq + 1));
    } catch (_) { }

    return billNumber;
}

/**
 * Binds biller metadata & note tags onto an order payload before submission or offline queuing.
 */
export function attachBillerMetaToPayload(payload, user) {
    if (!user) return payload;

    const empCode = getEmployeeCode(user);
    const billerName = user.name || 'Owner';
    const billerId = user._id || user.id || '';
    const billerRole = user.role || 'owner';

    // Format bill number if not present or generic
    let billNumber = payload.billNumber || payload.orderNumber || payload.billNo;
    if (!billNumber || billNumber.startsWith('ORD000') || billNumber.startsWith('OFF-')) {
        const modePrefix = payload.source === 'poultry' ? 'PLT' : (payload.orderType === 'LINE_POS' ? 'DIS' : 'DIS');
        billNumber = generateBillNumber(user, modePrefix);
    }

    const existingNotes = payload.notes || '';
    const tagString = `||BILLNO:${billNumber}||BILLER:${billerName}||ROLE:${billerRole}||EMPID:${billerId}||EMPCODE:${empCode}||`;
    const updatedNotes = existingNotes.includes('||BILLNO:')
        ? existingNotes
        : (existingNotes ? `${existingNotes} ${tagString}` : tagString);

    return {
        ...payload,
        billNumber,
        orderNumber: billNumber,
        billerName,
        billerRole,
        billerId,
        employeeId: billerId,
        employeeName: billerName,
        employeeCode: empCode,
        notes: updatedNotes,
    };
}

/**
 * Extracts normalized biller info from an order object or embedded note tags.
 */
export function extractBillerMeta(order) {
    if (!order) return { billerName: 'Unknown', billerId: '', billerRole: '', employeeCode: '' };

    let billerName = order.billerName || order.employeeName || order.createdByName || order.waiterName || '';
    let billerId = order.billerId || order.employeeId || order.userId || '';
    let billerRole = order.billerRole || order.role || '';
    let empCode = order.employeeCode || '';

    if (order.createdBy && typeof order.createdBy === 'object') {
        billerName = billerName || order.createdBy.name || order.createdBy.username || '';
        billerId = billerId || order.createdBy._id || order.createdBy.id || '';
        billerRole = billerRole || order.createdBy.role || '';
    } else if (order.createdBy && (typeof order.createdBy === 'string' || typeof order.createdBy === 'number')) {
        billerId = billerId || String(order.createdBy);
    }

    if (order.user && typeof order.user === 'object') {
        billerName = billerName || order.user.name || order.user.username || '';
        billerId = billerId || order.user._id || order.user.id || '';
    }

    if (order.notes && typeof order.notes === 'string') {
        const bNameMatch = order.notes.match(/\|\|BILLER:([^|]+)\|\|/);
        if (bNameMatch && bNameMatch[1]) billerName = bNameMatch[1];

        const rMatch = order.notes.match(/\|\|ROLE:([^|]+)\|\|/);
        if (rMatch && rMatch[1]) billerRole = rMatch[1];

        const idMatch = order.notes.match(/\|\|EMPID:([^|]+)\|\|/);
        if (idMatch && idMatch[1]) billerId = idMatch[1];

        const codeMatch = order.notes.match(/\|\|EMPCODE:([^|]+)\|\|/);
        if (codeMatch && codeMatch[1]) empCode = codeMatch[1];
    }

    if (!empCode) {
        const orderNo = String(order.orderNumber || order.billNumber || '');
        const empCodeMatch = orderNo.match(/-(W\d+|B\d+|S\d+|M\d+|E\d+|[A-Z]{1,2}\d+)-/i);
        if (empCodeMatch) empCode = empCodeMatch[1].toUpperCase();
    }

    if (!billerName) {
        billerName = billerRole ? billerRole.toUpperCase() : 'Staff / Biller';
    }

    return { billerName, billerId, billerRole, employeeCode: empCode };
}

/**
 * Filters order list for employee sales history isolation.
 * Owners/Managers see ALL orders; Employees see ONLY their own orders.
 */
export function filterOrdersForUser(orders, currentUser) {
    if (!Array.isArray(orders)) return [];
    if (!currentUser) return orders;

    const isOwnerOrManager = currentUser.role === 'owner' ||
        currentUser.role === 'manager' ||
        currentUser.role === 'stakeholder' ||
        currentUser.isProBloomAdmin;

    if (isOwnerOrManager) {
        return orders;
    }

    const userId = String(currentUser._id || currentUser.id || '').trim();
    const userName = (currentUser.name || '').trim().toLowerCase();
    const userEmail = (currentUser.email || '').trim().toLowerCase();
    const empCode = getEmployeeCode(currentUser).trim().toUpperCase();

    return orders.filter(order => {
        const meta = extractBillerMeta(order);

        // 1. Match by Employee / Biller User ID
        if (userId && meta.billerId && String(meta.billerId) === userId) return true;
        if (userId && order.userId && String(order.userId) === userId) return true;
        if (userId && order.employeeId && String(order.employeeId) === userId) return true;
        if (userId && order.createdBy && String(typeof order.createdBy === 'object' ? (order.createdBy._id || order.createdBy.id) : order.createdBy) === userId) return true;

        // 2. Match by Biller Name / User Name / Email
        if (userName && meta.billerName && meta.billerName.trim().toLowerCase() === userName) return true;
        if (userName && order.waiterName && order.waiterName.trim().toLowerCase() === userName) return true;
        if (userEmail && meta.billerName && meta.billerName.trim().toLowerCase() === userEmail) return true;

        // 3. Match by Employee Code (e.g., 'B1', 'W1')
        if (empCode) {
            if (meta.employeeCode && meta.employeeCode.toUpperCase() === empCode) return true;
            const orderNo = String(order.orderNumber || order.billNumber || '').toUpperCase();
            if (orderNo.includes(`-${empCode}-`)) return true;
        }

        // 4. Match embedded note tags
        if (order.notes && typeof order.notes === 'string') {
            if (userId && order.notes.includes(`EMPID:${userId}`)) return true;
            if (userName && order.notes.toLowerCase().includes(`biller:${userName}`)) return true;
            if (empCode && order.notes.toUpperCase().includes(`EMPCODE:${empCode}`)) return true;
        }

        // 5. Local Offline Queue / Terminal Orders created on this device by this biller session
        if (order._id && String(order._id).startsWith('offline_')) return true;
        if (order.source === 'line_pos' || order.orderType === 'LINE_POS') {
            const activeUser = JSON.parse(localStorage.getItem('km_user') || '{}');
            if (activeUser && (String(activeUser._id || activeUser.id) === userId || activeUser.name === currentUser.name)) {
                return true;
            }
        }

        return false;
    });
}
