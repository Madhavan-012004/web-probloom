// ─────────────────────────────────────────────────────────────────────────────
// Vehicle Location & Multi-Stock Management Helper Service
// ─────────────────────────────────────────────────────────────────────────────

const LS_VEHICLE_LOCATIONS_KEY = 'km_vehicle_locations';
const LS_VEHICLE_STOCKS_KEY = 'km_vehicle_inventory_stocks';
const LS_EMP_VEHICLES_KEY = 'km_employee_assigned_vehicles';

// Nothing is pre-created: only places that already hold stock or have staff assigned
function locationsInUse() {
    const names = new Set();
    Object.values(getAllLocationStocks()).forEach(map => {
        Object.entries(map || {}).forEach(([loc, qty]) => { if (parseFloat(qty) > 0) names.add(loc); });
    });
    Object.values(getEmployeeVehicles()).forEach(value => {
        String(value).split(',').forEach(loc => names.add(loc.trim()));
    });
    ['Godown', 'All', 'Unassigned', ''].forEach(name => names.delete(name));
    return Array.from(names).sort();
}

/**
 * Get all available inventory storage locations (Godown, the main stock, + the ones the shop created)
 */
export function getVehicleLocations() {
    try {
        const raw = localStorage.getItem(LS_VEHICLE_LOCATIONS_KEY);
        if (raw !== null) {
            const parsed = JSON.parse(raw);
            if (Array.isArray(parsed)) {
                return ['Godown', ...parsed.filter(l => l !== 'Godown')];
            }
        }
    } catch (_) { }
    return ['Godown', ...locationsInUse()];
}

/**
 * Save updated list of vehicle locations
 */
export function saveVehicleLocations(locations) {
    const list = Array.from(new Set(locations.filter(Boolean)));
    localStorage.setItem(LS_VEHICLE_LOCATIONS_KEY, JSON.stringify(list.filter(l => l !== 'Godown')));
}

/**
 * Add a new storage space / vehicle
 */
export function addLocation(name) {
    if (!name || typeof name !== 'string') return getVehicleLocations();
    const cleanName = name.trim();
    if (!cleanName || cleanName.toLowerCase() === 'godown') return getVehicleLocations();

    const current = getVehicleLocations();
    if (!current.includes(cleanName)) {
        const updated = [...current, cleanName];
        saveVehicleLocations(updated);
        return updated;
    }
    return current;
}

/**
 * Delete an existing storage space / vehicle (Godown cannot be deleted)
 */
export function deleteLocation(name) {
    if (!name || name === 'Godown') return getVehicleLocations();
    const current = getVehicleLocations();
    const updated = current.filter(l => l !== name);
    saveVehicleLocations(updated);
    return updated;
}

/**
 * Get stored location stock map for all items
 * Format: { [itemId]: { "Godown": 100, "Vehicle 1": 20 } }
 */
export function getAllLocationStocks() {
    try {
        const raw = localStorage.getItem(LS_VEHICLE_STOCKS_KEY);
        return raw ? JSON.parse(raw) : {};
    } catch (_) {
        return {};
    }
}

/**
 * Save location stocks map
 */
export function saveAllLocationStocks(stocksMap) {
    try {
        localStorage.setItem(LS_VEHICLE_STOCKS_KEY, JSON.stringify(stocksMap));
    } catch (_) { }
}

/**
 * Get stock breakdown by location for a single item.
 * Fallback: If no breakdown exists, entire currentStock is placed in "Godown".
 */
export function getItemLocationStock(item) {
    if (!item) return { 'Godown': 0 };

    // 1. Try parsing locationStock from item.notes JSON if present
    if (item.notes) {
        try {
            const parsed = typeof item.notes === 'string' ? JSON.parse(item.notes) : item.notes;
            if (parsed && parsed.locationStock && typeof parsed.locationStock === 'object') {
                const map = parsed.locationStock;
                // Auto-sync into local storage for offline/fast access
                const primaryKey = String(item._id || item.id || item.itemId || item.name);
                const allStocks = getAllLocationStocks();
                if (primaryKey && !allStocks[primaryKey]) {
                    allStocks[primaryKey] = map;
                    saveAllLocationStocks(allStocks);
                }
                return map;
            }
        } catch (_) { }
    }

    // 2. Check stored local stocks map
    const primaryKey = String(item.itemId || item._id || item.id || item.name);
    const allStocks = getAllLocationStocks();
    let stored = allStocks[primaryKey];

    if ((!stored || Object.keys(stored).length === 0) && item.name) {
        stored = allStocks[item.name];
    }
    const serverStock = (() => {
        if (item.currentStock !== undefined && item.currentStock !== null && !isNaN(parseFloat(item.currentStock))) {
            return parseFloat(item.currentStock) || 0;
        }
        if (item.stock !== undefined && item.stock !== null && !isNaN(parseFloat(item.stock))) {
            return parseFloat(item.stock) || 0;
        }
        if (item.quantity !== undefined && item.quantity !== null && !isNaN(parseFloat(item.quantity))) {
            return parseFloat(item.quantity) || 0;
        }
        if (item.qty !== undefined && item.qty !== null && !isNaN(parseFloat(item.qty))) {
            return parseFloat(item.qty) || 0;
        }
        return parseFloat(item.openingStock) || 0;
    })();

    if (stored && typeof stored === 'object' && Object.keys(stored).length > 0) {
        return stored;
    }

    // Fallback: Default all stock to Godown
    return { 'Godown': serverStock };
}

/**
 * Get total stock across all storage locations for an item.
 * Sums up all location quantities in the item's location stock map.
 */
export function getItemTotalStock(item) {
    if (!item) return 0;
    const locMap = getItemLocationStock(item);
    if (locMap && typeof locMap === 'object' && Object.keys(locMap).length > 0) {
        const sum = Object.values(locMap).reduce((acc, val) => acc + (parseFloat(val) || 0), 0);
        return +sum.toFixed(3);
    }
    if (item.currentStock !== undefined && item.currentStock !== null && !isNaN(parseFloat(item.currentStock))) {
        return parseFloat(item.currentStock) || 0;
    }
    if (item.stock !== undefined && item.stock !== null && !isNaN(parseFloat(item.stock))) {
        return parseFloat(item.stock) || 0;
    }
    if (item.quantity !== undefined && item.quantity !== null && !isNaN(parseFloat(item.quantity))) {
        return parseFloat(item.quantity) || 0;
    }
    if (item.qty !== undefined && item.qty !== null && !isNaN(parseFloat(item.qty))) {
        return parseFloat(item.qty) || 0;
    }
    return parseFloat(item.openingStock) || 0;
}

/**
 * Set and persist location stock breakdown for an item
 */
export function setItemLocationStock(item, locationStockMap) {
    if (!item) return;
    const itemId = String(item._id || item.id || item.itemId || item.name);
    const allStocks = getAllLocationStocks();
    allStocks[itemId] = locationStockMap;
    if (item.name) allStocks[item.name] = locationStockMap;
    saveAllLocationStocks(allStocks);

    // Also sync into item.notes property object if item is mutable
    if (typeof item === 'object' && item !== null) {
        let notesObj = {};
        if (item.notes) {
            try {
                notesObj = typeof item.notes === 'string' ? JSON.parse(item.notes) : item.notes;
            } catch (_) {
                notesObj = { rawNotes: item.notes };
            }
        }
        notesObj.locationStock = locationStockMap;
        item.notes = JSON.stringify(notesObj);
    }
}

const LS_STOCK_MOVEMENTS_KEY = 'km_stock_movements';

/**
 * Get recorded stock movement history / audit trail
 */
export function getStockMovements() {
    try {
        const raw = localStorage.getItem(LS_STOCK_MOVEMENTS_KEY);
        return raw ? JSON.parse(raw) : [];
    } catch (_) {
        return [];
    }
}

/**
 * Log a single stock movement audit entry
 */
export function logStockMovement(entry) {
    if (!entry || !entry.itemName) return;
    const history = getStockMovements();
    const newEntry = {
        id: `MOV-${Date.now()}-${Math.floor(1000 + Math.random() * 9000)}`,
        timestamp: new Date().toISOString(),
        itemName: entry.itemName,
        action: entry.action || 'TRANSFER', // TRANSFER, SALE, RETURN, FREE, PURCHASE
        quantity: parseFloat(entry.quantity) || 0,
        sourceLocation: entry.sourceLocation || 'Godown',
        destinationLocation: entry.destinationLocation || 'Godown',
        employee: entry.employee || 'System',
        refNo: entry.refNo || '-',
        notes: entry.notes || ''
    };
    const updated = [newEntry, ...history].slice(0, 1000); // keep last 1000 events
    try {
        localStorage.setItem(LS_STOCK_MOVEMENTS_KEY, JSON.stringify(updated));
    } catch (_) { }
}

/**
 * Transfer stock from Source Location (e.g. Godown) to Target Vehicle (e.g. Vehicle 1)
 */
export function transferItemStock(item, sourceLoc, targetLoc, quantity, employeeName = 'System') {
    if (!item || !sourceLoc || !targetLoc || quantity <= 0) return false;
    const currentMap = { ...getItemLocationStock(item) };

    const sourceStock = parseFloat(currentMap[sourceLoc] || 0);
    if (sourceStock < quantity) {
        throw new Error(`Insufficient stock in ${sourceLoc}! Available: ${sourceStock}, Requested: ${quantity}`);
    }

    currentMap[sourceLoc] = +(sourceStock - quantity).toFixed(2);
    currentMap[targetLoc] = +((parseFloat(currentMap[targetLoc] || 0)) + quantity).toFixed(2);

    setItemLocationStock(item, currentMap);

    // Audit log
    logStockMovement({
        itemName: item.name || item.itemName,
        action: 'TRANSFER',
        quantity,
        sourceLocation: sourceLoc,
        destinationLocation: targetLoc,
        employee: employeeName,
        notes: `Transferred ${quantity} from ${sourceLoc} to ${targetLoc}`
    });

    return currentMap;
}

/**
 * Get employee vehicle assignment map
 * Format: { [empIdOrEmail]: "Vehicle 1" }
 */
export function getEmployeeVehicles() {
    try {
        const raw = localStorage.getItem(LS_EMP_VEHICLES_KEY);
        return raw ? JSON.parse(raw) : {};
    } catch (_) {
        return {};
    }
}

/**
 * Assign a vehicle/location (or array of locations) to an employee
 */
export function setEmployeeVehicle(empKey, vehicle) {
    if (!empKey) return;
    const map = getEmployeeVehicles();
    const formattedVal = Array.isArray(vehicle) ? vehicle.join(',') : vehicle;
    if (vehicle && vehicle !== 'Unassigned') {
        map[String(empKey)] = formattedVal;
    } else {
        delete map[String(empKey)];
    }
    localStorage.setItem(LS_EMP_VEHICLES_KEY, JSON.stringify(map));

    // Also sync current user object in localStorage if matching
    try {
        const rawUser = localStorage.getItem('km_user');
        if (rawUser) {
            const currentUser = JSON.parse(rawUser);
            const keyStr = String(empKey);
            if (currentUser._id === keyStr || currentUser.id === keyStr || currentUser.email === keyStr || currentUser.name === keyStr) {
                const arr = Array.isArray(vehicle) ? vehicle : [vehicle];
                currentUser.storageLocation = arr[0] || 'Godown';
                currentUser.assignedVehicle = arr[0] || 'Godown';
                currentUser.assignedLocations = arr;
                localStorage.setItem('km_user', JSON.stringify(currentUser));
            }
        }
    } catch (_) { }
}

/**
 * Get assigned vehicle locations as an array for an employee object or ID/email
 */
export function getAssignedLocations(emp) {
    if (!emp) return ['Godown'];
    const map = getEmployeeVehicles();
    const keyId = emp._id || emp.id;
    const keyEmail = emp.email;
    const keyName = emp.name;

    let val = null;
    if (keyId && map[String(keyId)]) val = map[String(keyId)];
    else if (keyEmail && map[String(keyEmail)]) val = map[String(keyEmail)];
    else if (keyName && map[String(keyName)]) val = map[String(keyName)];
    else if (emp.assignedVehicle) val = emp.assignedVehicle;
    else if (emp.assignedLocation) val = emp.assignedLocation;
    else if (emp.allocatedLocation) val = emp.allocatedLocation;
    else if (emp.storageLocation) val = emp.storageLocation;
    else if (emp.location) val = emp.location;
    else if (Array.isArray(emp.assignedLocations) && emp.assignedLocations.length > 0) val = emp.assignedLocations;

    if (!val) return ['Godown'];
    if (Array.isArray(val)) return val.length > 0 ? val : ['Godown'];
    if (typeof val === 'string' && val.includes(',')) return val.split(',').map(s => s.trim()).filter(Boolean);
    return [val];
}

/**
 * Get primary assigned vehicle for an employee object or ID/email
 */
export function getAssignedVehicle(emp) {
    const locs = getAssignedLocations(emp);
    return locs[0] || 'Godown';
}

/**
 * Deduct stock from a specific location (Vehicle/Godown) when a bill is submitted
 */
export function deductVehicleStock(items, location = 'Godown', employeeName = 'Biller', billNo = '-') {
    if (!Array.isArray(items) || items.length === 0) return;
    const allStocks = getAllLocationStocks();
    const targetLoc = (!location || location === 'All') ? 'Godown' : location;

    items.forEach(cartItem => {
        const itemId = String(cartItem.itemId || cartItem.id || cartItem._id || cartItem.name);
        const qty = parseFloat(cartItem.qty || cartItem.quantity) || 0;
        if (qty <= 0) return;

        let currentMap = allStocks[itemId] ? { ...allStocks[itemId] } : null;
        const itemStock = parseFloat(cartItem.currentStock) || 0;

        if (!currentMap || Object.keys(currentMap).length === 0) {
            currentMap = { 'Godown': itemStock };
        }

        if (Object.prototype.hasOwnProperty.call(currentMap, targetLoc)) {
            const currentLocStock = parseFloat(currentMap[targetLoc] || 0);
            currentMap[targetLoc] = Math.max(0, +(currentLocStock - qty).toFixed(2));
        } else if (currentMap['Godown'] !== undefined && parseFloat(currentMap['Godown']) >= qty) {
            const currentGodown = parseFloat(currentMap['Godown']);
            currentMap['Godown'] = Math.max(0, +(currentGodown - qty).toFixed(2));
        } else {
            currentMap[targetLoc] = Math.max(0, +(itemStock - qty).toFixed(2));
        }

        allStocks[itemId] = currentMap;

        // Audit log
        const isFree = cartItem.itemType === 'FREE' || cartItem.isFree;
        const isReturn = cartItem.itemType === 'RETURN' || cartItem.isReturn;
        const actionType = isFree ? 'FREE' : (isReturn ? 'RETURN' : 'SALE');

        logStockMovement({
            itemName: cartItem.name || cartItem.itemName || itemId,
            action: actionType,
            quantity: qty,
            sourceLocation: isReturn ? 'Customer' : targetLoc,
            destinationLocation: isReturn ? targetLoc : 'Customer',
            employee: employeeName,
            refNo: billNo
        });
    });

    saveAllLocationStocks(allStocks);
}
