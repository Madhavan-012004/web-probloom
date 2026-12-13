import { useState, useEffect, useCallback, useRef } from 'react';
import api from '../api/client.js';
import { cacheMasterData, getCachedMasterData, saveOfflineOrder, getUserOfflineFlagKey } from '../services/OfflineSyncService.js';
import { getVehicleLocations, getItemLocationStock, getItemTotalStock, getAssignedVehicle, getAssignedLocations, deductVehicleStock } from '../services/vehicleLocationService.js';
import { generateBillNumber, attachBillerMetaToPayload } from '../utils/billNumberUtils.js';
import { printBill } from '../api/printerUtils.js';
import { getItemImage } from '../services/itemImageService.js';
import { getShopRecencyStatus } from '../utils/shopRecencyUtils.js';
import { DAYS_OF_WEEK, enrichCustomersWithDays, filterCustomersByDay } from '../utils/customerDayUtils.js';
import { getDeviceTimestampPayload } from '../utils/deviceTimeUtils.js';

// ── Default locations if none configured ────────────────────────────────────
const LS_LOCATIONS_KEY = 'linePOSLocations';
const LS_VIEW_KEY = 'linePosView';

export function getLinePOSLocations() {
    try {
        const vehicleLocs = getVehicleLocations();
        return Array.from(new Set(['All', ...vehicleLocs]));
    } catch (_) { }
    return ['All', 'Godown', 'Vehicle 1', 'Vehicle 2'];
}

export function setLinePOSLocations(locs) {
    localStorage.setItem(LS_LOCATIONS_KEY, JSON.stringify(locs.filter(l => l !== 'All')));
}

export function getLinePOSView() {
    return localStorage.getItem(LS_VIEW_KEY) || 'web';
}

const LS_DIS_SEQ_KEY = 'dis_pos_bill_seq';

export function syncDisBillSequence(orders = []) {
    let maxSeq = 0;
    try {
        const raw = localStorage.getItem(LS_DIS_SEQ_KEY);
        if (raw) maxSeq = (parseInt(raw, 10) || 1) - 1;

        for (const o of orders) {
            const num = o.billNumber || o.billNo || o.orderNumber || '';
            const match = num.match(/DIS(\d+)/i) || (o.notes && o.notes.match(/DIS(\d+)/i));
            if (match && match[1]) {
                const val = parseInt(match[1], 10);
                if (val > maxSeq) maxSeq = val;
            }
        }
        localStorage.setItem(LS_DIS_SEQ_KEY, String(maxSeq + 1));
    } catch (_) { }
}

export function getNextDisBillNumber() {
    let nextSeq = 1;
    try {
        const raw = localStorage.getItem(LS_DIS_SEQ_KEY);
        if (raw) nextSeq = parseInt(raw, 10) || 1;
    } catch (_) { }

    const formatted = `DIS${String(nextSeq).padStart(5, '0')}`;
    try {
        localStorage.setItem(LS_DIS_SEQ_KEY, String(nextSeq + 1));
    } catch (_) { }
    return formatted;
}

// ─────────────────────────────────────────────────────────────────────────────
// Utility to compute a distinct, unique bill number for display
// ─────────────────────────────────────────────────────────────────────────────
export function getDisplayBillNumber(order, historyArray = []) {
    if (!order) return '';

    // 1. Check notes for ||BILLNO:XXXX||
    if (order.notes && typeof order.notes === 'string') {
        const bMatch = order.notes.match(/\|\|BILLNO:([^|]+)\|\|/);
        if (bMatch && bMatch[1]) return bMatch[1];
    }

    // 2. Check explicit billNumber or billNo field if present and custom
    if (order.billNumber && !order.billNumber.startsWith('ORD000')) return order.billNumber;
    if (order.billNo && !order.billNo.startsWith('ORD000')) return order.billNo;

    // 3. Raw number candidate
    const rawNum = order.billNumber || order.billNo || order.orderNumber;

    // 4. Disambiguate duplicate numbers (e.g. ORD0002) in history list
    if (rawNum && Array.isArray(historyArray) && historyArray.length > 0) {
        const matches = historyArray.filter(o =>
            o.billNumber === rawNum || o.orderNumber === rawNum || o.billNo === rawNum
        );
        if (matches.length > 1) {
            const idx = matches.findIndex(o =>
                (o._id && order._id && o._id === order._id) ||
                (o.id && order.id && o.id === order.id) ||
                o === order
            );
            if (idx !== -1) {
                return `${rawNum}-${matches.length - idx}`;
            }
            const shortId = String(order._id || order.id || '').slice(-4).toUpperCase();
            return shortId ? `${rawNum} (#${shortId})` : rawNum;
        }
    }

    if (rawNum) return rawNum;

    // 5. Fallback using ID slice
    const fallbackId = String(order._id || order.id || '').slice(-6).toUpperCase();
    return fallbackId ? `LP-${fallbackId}` : 'LP-BILL';
}

// ── Payment Override Helpers ────────────────────────────────────────────────
const LS_PAYMENT_OVERRIDES_KEY = 'km_order_payments';

export function getPaymentOverrides() {
    try {
        const raw = localStorage.getItem(LS_PAYMENT_OVERRIDES_KEY);
        return raw ? JSON.parse(raw) : {};
    } catch (_) {
        return {};
    }
}

export function savePaymentOverride(orderId, paidAmount, paymentMethod = 'Cash', notes = '') {
    if (!orderId) return;
    try {
        const map = getPaymentOverrides();
        map[String(orderId)] = {
            paidAmount: Number(paidAmount) || 0,
            paymentMethod,
            notes: notes || '',
            updatedAt: new Date().toISOString()
        };
        localStorage.setItem(LS_PAYMENT_OVERRIDES_KEY, JSON.stringify(map));
    } catch (e) {
        console.warn('Failed to save payment override:', e);
    }
}

export function getOrderPaymentDetails(order) {
    if (!order) return { total: 0, paidAmount: 0, balance: 0, paymentMethod: 'Cash', isCredit: false };

    const total = Number(order.total ?? order.grandTotal ?? 0);
    const orderId = order.id || order._id || order.billNumber || order.billNo || order.orderNumber;
    const overrides = getPaymentOverrides();
    let override = orderId ? overrides[String(orderId)] : null;
    if (!override && order.billNumber) override = overrides[String(order.billNumber)];
    if (!override && order.billNo) override = overrides[String(order.billNo)];
    if (!override && order.orderNumber) override = overrides[String(order.orderNumber)];

    let paidAmount = 0;
    let paymentMethod = order.paymentMethod || 'Cash';

    if (override && override.paidAmount !== undefined && override.paidAmount !== null) {
        paidAmount = Number(override.paidAmount);
        if (override.paymentMethod) paymentMethod = override.paymentMethod;
    } else if (order.paidAmount !== undefined && order.paidAmount !== null) {
        paidAmount = Number(order.paidAmount);
    } else if (String(paymentMethod).toLowerCase() === 'credit' || String(order.paymentStatus).toUpperCase() === 'UNPAID' || String(order.paymentStatus).toUpperCase() === 'CREDIT') {
        paidAmount = 0;
    } else {
        paidAmount = total;
    }

    const balance = Math.max(0, total - paidAmount);
    const isCredit = balance > 0 || String(paymentMethod).toLowerCase() === 'credit' || String(paymentMethod).toLowerCase() === 'pending';

    return {
        total,
        paidAmount,
        balance,
        paymentMethod,
        isCredit
    };
}

// ─────────────────────────────────────────────────────────────────────────────
// Main hook
// ─────────────────────────────────────────────────────────────────────────────
export default function useLinePOS() {
    // ── 1. All useState Hooks (Grouped First) ─────────────────────────────────
    const SHOP_PAGE_SIZE = 50;
    const [shops, setShops] = useState(() => {
        // Instant cache-first: show cached shops immediately, no spinner
        try {
            const raw = localStorage.getItem('km_cached_customers');
            if (raw) {
                const parsed = JSON.parse(raw);
                return Array.isArray(parsed.data) ? parsed.data : [];
            }
        } catch (_) { }
        return [];
    });
    const [shopSearch, setShopSearch] = useState('');
    const [dayFilter, setDayFilter] = useState('All');
    const [selectedShop, setSelectedShop] = useState(null);
    const [shopsLoading, setShopsLoading] = useState(false);
    const [shopPage, setShopPage] = useState(0);

    const [inventory, setInventory] = useState([]);
    const [inventoryLoading, setInventoryLoading] = useState(false);
    const [selectedCategory, setSelectedCategory] = useState('All');
    const [selectedLocation, setSelectedLocation] = useState(() => {
        return localStorage.getItem('activePosBillingLocation') || 'All';
    });
    const [itemSearch, setItemSearch] = useState('');
    const [locations, setLocations] = useState(getLinePOSLocations);

    const [cart, setCart] = useState([]);
    const [purchaseHistory, setPurchaseHistory] = useState([]);
    const [allOrders, setAllOrders] = useState([]);
    const [historyLoading, setHistoryLoading] = useState(false);

    const [paymentMethod, setPaymentMethod] = useState('Cash');
    const [discount, setDiscount] = useState(0);
    const [includeOldBalance, setIncludeOldBalance] = useState(true);
    const [customPaidAmount, setCustomPaidAmount] = useState('');
    const [billingLoading, setBillingLoading] = useState(false);
    const [billResult, setBillResult] = useState(null);
    const [toast, setToast] = useState(null);
    const [addonOrder, setAddonOrder] = useState(null);

    const [showAddShop, setShowAddShop] = useState(false);
    const [newShop, setNewShop] = useState({ name: '', phone: '', area: '' });
    const [shopLastOrderMap, setShopLastOrderMap] = useState({});

    // ── Per-Shop Custom Item Order State ─────────────────────────────────────
    const SHOP_ITEM_ORDER_KEY_PREFIX = 'km_shop_item_order_';
    const [shopItemOrders, setShopItemOrders] = useState(() => {
        try {
            const map = {};
            for (let i = 0; i < localStorage.length; i++) {
                const k = localStorage.key(i);
                if (k && k.startsWith(SHOP_ITEM_ORDER_KEY_PREFIX)) {
                    const sId = k.replace(SHOP_ITEM_ORDER_KEY_PREFIX, '');
                    map[sId] = JSON.parse(localStorage.getItem(k) || '[]');
                }
            }
            return map;
        } catch (_) { return {}; }
    });

    const saveShopItemOrder = useCallback((shopId, orderArray) => {
        if (!shopId) return;
        try {
            const key = `${SHOP_ITEM_ORDER_KEY_PREFIX}${shopId}`;
            localStorage.setItem(key, JSON.stringify(orderArray));
            setShopItemOrders(prev => ({ ...prev, [shopId]: orderArray }));
        } catch (_) { }
    }, []);

    // ── 2. useRef Hooks ───────────────────────────────────────────────────────
    const prevShopRef = useRef(selectedShop);

    // ── 3. Effects & Callbacks ────────────────────────────────────────────────
    // Automatically clear cart when selected shop changes or is unselected
    useEffect(() => {
        const prevId = prevShopRef.current ? (prevShopRef.current.id || prevShopRef.current._id) : null;
        const currentId = selectedShop ? (selectedShop.id || selectedShop._id) : null;
        if (prevId !== currentId) {
            setCart([]);
            setDiscount(0);
            setCustomPaidAmount('');
            setIncludeOldBalance(true);
            setBillResult(null);
        }
        prevShopRef.current = selectedShop;
    }, [selectedShop]);

    // ─────────────────────────────────────────────────────────────────────────
    // Toast helper
    // ─────────────────────────────────────────────────────────────────────────
    const showToast = useCallback((type, msg) => {
        setToast({ type, msg });
        setTimeout(() => setToast(null), 3500);
    }, []);

    // ─────────────────────────────────────────────────────────────────────────
    // Load shops
    // ─────────────────────────────────────────────────────────────────────────
    const loadShops = useCallback(async (silent = false) => {
        const cached = getCachedMasterData('CUSTOMERS');
        const offlineKey = getUserOfflineFlagKey('CUSTOMERS');
        const isOffline = (() => {
            try { return localStorage.getItem(offlineKey) === 'true'; } catch (_) { return false; }
        })();

        if (cached && cached.length > 0) {
            setShops(enrichCustomersWithDays(cached));
            setShopsLoading(false);
            if (isOffline) return;
        }

        const hasCachedData = shops.length > 0 || (cached && cached.length > 0);
        if (!silent && !hasCachedData) setShopsLoading(true);
        try {
            const res = await api.get('/customers');
            const data = Array.isArray(res.data) ? res.data : (res.data?.data || []);
            const enriched = enrichCustomersWithDays(data);
            setShops(enriched);
            cacheMasterData('CUSTOMERS', enriched);
            try { localStorage.removeItem(offlineKey); } catch (_) { }
        } catch (_) {
            try { localStorage.setItem(offlineKey, 'true'); } catch (_) { }
            const fallback = getCachedMasterData('CUSTOMERS');
            if (fallback && fallback.length > 0) {
                setShops(enrichCustomersWithDays(fallback));
            }
        } finally {
            setShopsLoading(false);
        }
    }, [shops.length]);

    // ─────────────────────────────────────────────────────────────────────────
    // Load inventory (with cache-first & silent offline circuit-breaker)
    // ─────────────────────────────────────────────────────────────────────────
    const loadInventory = useCallback(async (silent = false) => {
        const cached = getCachedMasterData('INVENTORY');
        const offlineKey = getUserOfflineFlagKey('INVENTORY');
        const isOffline = (() => {
            try { return localStorage.getItem(offlineKey) === 'true'; } catch (_) { return false; }
        })();

        if (cached && cached.length > 0) {
            const items = cached.map(i => ({
                ...i,
                image: getItemImage(i) || i.image || i.imageUrl
            }));
            setInventory(items);
            setInventoryLoading(false);
            if (isOffline) return;
        }

        if (!silent) setInventoryLoading(true);
        try {
            const res = await api.get('/inventory');
            const rawItems = res.data?.data?.items || res.data?.items || [];
            const items = rawItems.map(i => ({
                ...i,
                image: getItemImage(i) || i.image || i.imageUrl
            }));
            setInventory(prev => {
                if (silent && prev && prev.length === items.length) {
                    let changed = false;
                    for (let i = 0; i < items.length; i++) {
                        if (items[i].id !== prev[i].id || items[i].price !== prev[i].price || items[i].category !== prev[i].category || items[i].name !== prev[i].name) {
                            changed = true;
                            break;
                        }
                    }
                    if (!changed) return prev;
                }
                return items;
            });
            cacheMasterData('INVENTORY', items);
            try { localStorage.removeItem(offlineKey); } catch (_) { }
        } catch (_) {
            try { localStorage.setItem(offlineKey, 'true'); } catch (_) { }
            const fallback = getCachedMasterData('INVENTORY');
            if (fallback && fallback.length > 0) {
                const items = fallback.map(i => ({
                    ...i,
                    image: getItemImage(i) || i.image || i.imageUrl
                }));
                setInventory(prev => {
                    if (silent && prev && prev.length === items.length) return prev;
                    return items;
                });
            }
        } finally {
            setInventoryLoading(false);
        }
    }, []);

    // Zero-lag background polling + Focus, Visibility & Online Network sync
    useEffect(() => {
        loadShops(false);
        loadInventory(false);

        // Silent background polling every 15 seconds (prevents console spam if endpoint errors)
        const intervalId = setInterval(() => {
            loadInventory(true);
            loadShops(true);
        }, 15000);

        // Instant silent sync whenever app/tab regains focus or network reconnects
        const handleSyncTrigger = () => {
            try {
                localStorage.removeItem(getUserOfflineFlagKey('INVENTORY'));
                localStorage.removeItem(getUserOfflineFlagKey('CUSTOMERS'));
            } catch (_) { }
            loadInventory(false);
            loadShops(false);
            const loc = localStorage.getItem('activePosBillingLocation');
            if (loc) setSelectedLocation(loc);
        };

        window.addEventListener('focus', handleSyncTrigger);
        window.addEventListener('online', handleSyncTrigger);
        document.addEventListener('visibilitychange', handleSyncTrigger);

        return () => {
            clearInterval(intervalId);
            window.removeEventListener('focus', handleSyncTrigger);
            window.removeEventListener('online', handleSyncTrigger);
            document.removeEventListener('visibilitychange', handleSyncTrigger);
        };
    }, [loadInventory, loadShops]);

    // ── Shop Recency & Order Mapping ─────────────────────────────────────────
    const getShopRecency = useCallback((shop) => {
        if (!shop) return getShopRecencyStatus(null);
        const sId = String(shop.id || shop._id || '').toLowerCase();
        const sPhone = (shop.phone || shop.mobile || '').toLowerCase().trim();
        const sName = (shop.name || '').toLowerCase().trim();

        const dateStr = shopLastOrderMap[sId] || (sPhone && shopLastOrderMap[sPhone]) || (sName && shopLastOrderMap[sName]) || shop.lastOrderDate || shop.lastPurchaseDate;
        return getShopRecencyStatus(dateStr);
    }, [shopLastOrderMap]);

    // Load overall orders history to build recency map for all shops
    useEffect(() => {
        let cancelled = false;
        api.get('/orders/history', { params: { status: 'All', limit: 300 } })
            .then(res => {
                if (cancelled) return;
                const rawOrders = res.data?.data?.orders || [];
                setAllOrders(rawOrders);
                const map = {};

                rawOrders.forEach(o => {
                    const dateVal = o.createdAt || o.orderDate || o.date;
                    if (!dateVal) return;
                    const dateObj = new Date(dateVal);
                    if (isNaN(dateObj.getTime())) return;

                    const cPhone = (o.customerPhone || '').toLowerCase().trim();
                    const cName = (o.customerName || '').toLowerCase().trim();
                    const tableNo = (o.tableNumber || '').toLowerCase().trim();

                    if (cPhone && (!map[cPhone] || dateObj > new Date(map[cPhone]))) map[cPhone] = dateVal;
                    if (cName && (!map[cName] || dateObj > new Date(map[cName]))) map[cName] = dateVal;
                    if (tableNo && (!map[tableNo] || dateObj > new Date(map[tableNo]))) map[tableNo] = dateVal;
                });

                setShopLastOrderMap(map);
                syncDisBillSequence(rawOrders);
            })
            .catch(() => { });
        return () => { cancelled = true; };
    }, []);

    // ─────────────────────────────────────────────────────────────────────────
    // Load purchase history for selected shop
    // ─────────────────────────────────────────────────────────────────────────
    useEffect(() => {
        if (!selectedShop) { setPurchaseHistory([]); return; }
        let cancelled = false;
        setHistoryLoading(true);

        const shopPhone = (selectedShop.phone || selectedShop.mobile || selectedShop.phoneNumber || '').toLowerCase().trim();
        const shopName = (selectedShop.name || '').toLowerCase().trim();
        const shopId = selectedShop.id || selectedShop._id;

        api.get('/orders/history', {
            params: { status: 'All', limit: 100 }
        }).then(res => {
            if (cancelled) return;
            const rawOrders = res.data?.data?.orders || [];

            // Filter strictly for selected shop/customer
            const filtered = rawOrders.filter(o => {
                const cPhone = (o.customerPhone || o.phone || o.customer?.phone || o.customer?.mobile || '').toLowerCase().trim();
                const cName = (o.customerName || o.shopName || o.partyName || o.customer || o.customer?.name || o.shop?.name || (typeof o.customer === 'string' ? o.customer : '')).toLowerCase().trim();
                const oShopId = String(o.shopId || o.shop?._id || o.shop?.id || o.customerId || o.customer?._id || o.customer?.id || '');
                const notes = (o.notes || '').toLowerCase();
                const tableNo = (o.tableNumber || '').toLowerCase();

                if (shopId && oShopId && String(shopId).toLowerCase() === oShopId.toLowerCase()) return true;
                if (shopPhone && cPhone && (cPhone.includes(shopPhone) || shopPhone.includes(cPhone))) return true;
                if (shopName && cName && (cName.includes(shopName) || shopName.includes(cName))) return true;
                if (shopPhone && notes.includes(shopPhone)) return true;
                if (shopName && notes.includes(shopName)) return true;
                if (shopId && tableNo.includes(String(shopId).toLowerCase())) return true;
                return false;
            });

            setPurchaseHistory(filtered);
        }).catch(() => {
            if (!cancelled) setPurchaseHistory([]);
        }).finally(() => {
            if (!cancelled) setHistoryLoading(false);
        });
        return () => { cancelled = true; };
    }, [selectedShop]);

    // Reset shopPage when search or day filter changes
    useEffect(() => {
        setShopPage(0);
    }, [shopSearch, dayFilter]);

    // ─────────────────────────────────────────────────────────────────────────
    // ── Derived: filtered shops (Day filter + 3-way search: Name, Phone, Area) ────────────
    const dayFilteredShops = filterCustomersByDay(shops, dayFilter);

    const filteredShops = dayFilteredShops.filter(s => {
        if (!shopSearch) return true;
        const q = shopSearch.toLowerCase().trim();
        if (!q) return true;

        const nameStr = (s.name || '').toLowerCase();
        const phoneStr = (s.phone || s.mobile || s.phoneNumber || '').toLowerCase();

        // Extract area from s.area, s.address, s.location, s.city, or email encoded area ("area:Chennai")
        let areaStr = (s.area || s.address || s.location || s.city || '').toLowerCase();
        if (s.email && s.email.toLowerCase().startsWith('area:')) {
            areaStr += ' ' + s.email.toLowerCase().replace('area:', '').trim();
        } else if (s.email) {
            areaStr += ' ' + s.email.toLowerCase();
        }

        return nameStr.includes(q) || phoneStr.includes(q) || areaStr.includes(q);
    }).sort((a, b) => {
        const nameA = (a.name || '').trim();
        const nameB = (b.name || '').trim();
        return nameA.localeCompare(nameB, undefined, { sensitivity: 'base', numeric: true });
    });

    // ─────────────────────────────────────────────────────────────────────────
    // Derived: categories & weight prefix groups from full inventory
    // ─────────────────────────────────────────────────────────────────────────
    const categories = (() => {
        const set = new Set();
        (inventory || []).forEach(i => {
            if (i.category) set.add(i.category);
            const prefixMatch = (i.name || '').trim().match(/^(\d+\s*(?:g|kg|l|ml|ரூ|gms|gm|pcs|box|pkt|meter|m))\b/i);
            if (prefixMatch && prefixMatch[1]) {
                set.add(prefixMatch[1] + ' Items');
            }
        });
        return ['All', '⭐ Favorites', ...Array.from(set)];
    })();

    // ─────────────────────────────────────────────────────────────────────────
    // Restrict & default selectedLocation based on logged-in employee's allocated location
    useEffect(() => {
        try {
            const userObj = JSON.parse(localStorage.getItem('km_user') || '{}');
            const isAdmin = !userObj || userObj.role === 'owner' || userObj.role === 'manager' || userObj.role === 'stakeholder' || userObj.isProBloomAdmin;

            if (!isAdmin) {
                const assignedLocs = getAssignedLocations(userObj);
                if (assignedLocs && assignedLocs.length > 0) {
                    setLocations(assignedLocs);
                    setSelectedLocation(assignedLocs[0]);
                }
            } else {
                setLocations(getLinePOSLocations());
            }
        } catch (_) { }
    }, []);

    const getItemLocation = (item) => {
        try {
            if (item.linePosLocation) return item.linePosLocation;
            if (item.notes) {
                const parsed = JSON.parse(item.notes);
                return parsed.linePosLocation || 'Godown';
            }
        } catch (_) { }
        return 'Godown';
    };

    // ─────────────────────────────────────────────────────────────────────────
    // Frequent/last purchase items derived from history
    // ─────────────────────────────────────────────────────────────────────────
    const frequentItems = (() => {
        const countMap = {};
        purchaseHistory.forEach(order => {
            (order.items || order.orderItems || []).forEach(item => {
                const name = item.name || item.itemName;
                if (!name) return;
                countMap[name] = (countMap[name] || 0) + 1;
            });
        });
        return Object.entries(countMap)
            .sort((a, b) => b[1] - a[1])
            .slice(0, 10)
            .map(([name, count]) => ({ name, count }));
    })();

    const frequentItemNames = new Set(frequentItems.map(f => (f.name || '').toLowerCase().trim()));

    const activeShopId = selectedShop ? String(selectedShop.id || selectedShop._id) : null;
    const shopCustomOrder = activeShopId ? (shopItemOrders[activeShopId] || []) : [];
    const shopOrderMap = new Map();
    shopCustomOrder.forEach((key, idx) => {
        shopOrderMap.set(String(key).toLowerCase(), idx);
    });

    const filteredInventory = inventory.filter(item => {
        const prefixMatch = (item.name || '').trim().match(/^(\d+\s*(?:g|kg|l|ml|ரூ|gms|gm|pcs|box|pkt|meter|m))\b/i);
        const itemPrefixGroup = prefixMatch && prefixMatch[1] ? prefixMatch[1] + ' Items' : null;
        const itemKey = String(item.id || item._id || item.name).toLowerCase();
        const isFav = shopOrderMap.has(itemKey);

        const isFavCategory = selectedCategory === '⭐ Favorites' || selectedCategory === '⭐ முதன்மை';
        const catOk = isFavCategory ? isFav : (selectedCategory === 'All' || item.category === selectedCategory || itemPrefixGroup === selectedCategory);
        const locStockMap = getItemLocationStock(item);
        const hasLocStock = selectedLocation === 'All' || (locStockMap && locStockMap[selectedLocation] !== undefined ? parseFloat(locStockMap[selectedLocation]) > 0 : (selectedLocation === 'Godown' ? parseFloat(item.currentStock || 0) > 0 : false));
        const locOk = selectedLocation === 'All' || getItemLocation(item) === selectedLocation || hasLocStock;

        let searchOk = true;
        if (itemSearch && itemSearch.trim()) {
            const q = itemSearch.toLowerCase().trim();
            const name = (item.name || '').toLowerCase();
            const cat = (item.category || '').toLowerCase();
            const code = (item.barcode || item.hsnCode || '').toLowerCase();
            searchOk = name.includes(q) || cat.includes(q) || code.includes(q);
        }
        return catOk && locOk && searchOk;
    }).sort((a, b) => {
        const aKey = String(a.id || a._id || a.name).toLowerCase();
        const bKey = String(b.id || b._id || b.name).toLowerCase();

        const aCustomIdx = shopOrderMap.has(aKey) ? shopOrderMap.get(aKey) : 99999;
        const bCustomIdx = shopOrderMap.has(bKey) ? shopOrderMap.get(bKey) : 99999;

        if (aCustomIdx !== bCustomIdx) {
            return aCustomIdx - bCustomIdx;
        }

        const aName = (a.name || '').toLowerCase().trim();
        const bName = (b.name || '').toLowerCase().trim();
        const aFreq = frequentItemNames.has(aName);
        const bFreq = frequentItemNames.has(bName);

        if (aFreq && !bFreq) return -1;
        if (!aFreq && bFreq) return 1;
        return 0;
    });

    const lastOrder = purchaseHistory[0] || null;

    // ─────────────────────────────────────────────────────────────────────────
    // Customer Custom Price Storage & Auto-Lookup Helpers
    // ─────────────────────────────────────────────────────────────────────────
    const CUSTOMER_PRICES_KEY = 'km_customer_item_prices';

    function getSavedCustomerPrices() {
        try {
            const raw = localStorage.getItem(CUSTOMER_PRICES_KEY);
            return raw ? JSON.parse(raw) : {};
        } catch (e) {
            return {};
        }
    }

    function saveCustomerPrice(shopId, itemName, price) {
        if (!shopId || !itemName) return;
        try {
            const map = getSavedCustomerPrices();
            if (!map[shopId]) map[shopId] = {};
            map[shopId][String(itemName).toLowerCase()] = Number(price);
            localStorage.setItem(CUSTOMER_PRICES_KEY, JSON.stringify(map));
        } catch (e) {
            console.warn('Failed to save customer item price:', e);
        }
    }

    function getCustomerItemPrice(shopId, item, purchaseHistory = []) {
        if (!item) return 0;
        const stdPrice = Number(item.salePrice ?? item.price ?? item.costPrice ?? 0);
        const itemName = item.name;
        if (!shopId || !itemName) return stdPrice;

        // 1. Check saved customer price map
        const map = getSavedCustomerPrices();
        const shopMap = map[shopId];
        if (shopMap && shopMap[String(itemName).toLowerCase()] != null) {
            return shopMap[String(itemName).toLowerCase()];
        }

        // 2. Check purchase history for this shop (ignoring Return or Free items)
        for (const order of purchaseHistory) {
            const lineItems = order.items || order.orderItems || [];
            for (const line of lineItems) {
                const lName = line.name || line.itemName;
                const isRet = line.itemType === 'RETURN' || line.isReturn || (lName && lName.includes('(Return)'));
                const isFr = line.itemType === 'FREE' || line.isFree || (lName && lName.includes('(Free)'));

                if (lName && !isRet && !isFr) {
                    const cleanName = String(lName).replace(/\s*\(Return\)|\s*\(Free\)/gi, '').trim();
                    if (cleanName.toLowerCase() === String(itemName).trim().toLowerCase()) {
                        const hPrice = Number(line.price ?? line.unitPrice ?? 0);
                        if (hPrice > 0) return hPrice;
                    }
                }
            }
        }

        return stdPrice;
    }

    // ─────────────────────────────────────────────────────────────────────────
    // Cart operations
    // ─────────────────────────────────────────────────────────────────────────
    // Helper to get available stock of an item for active location
    const getItemStock = useCallback((itemOrId, name) => {
        const targetId = typeof itemOrId === 'object'
            ? (itemOrId?.itemId ?? itemOrId?.id ?? itemOrId?._id)
            : itemOrId;
        const targetName = typeof itemOrId === 'object'
            ? (itemOrId?.name || name)
            : name;

        // Always find canonical inventory item from inventory array
        const found = inventory.find(inv => {
            const invId = inv.id ?? inv._id ?? inv.itemId;
            if (targetId != null && invId != null) {
                return String(invId) === String(targetId);
            }
            if (targetName && inv.name) {
                return inv.name.trim().toLowerCase() === targetName.trim().toLowerCase();
            }
            return false;
        }) || (typeof itemOrId === 'object' && (itemOrId?.currentStock != null || itemOrId?.notes != null) ? itemOrId : null);

        if (!found) return Infinity;

        const locMap = getItemLocationStock(found) || {};
        const activeLoc = selectedLocation || localStorage.getItem('activePosBillingLocation') || 'All';

        let available = 0;
        if (activeLoc === 'All') {
            available = getItemTotalStock(found);
            if (available === 0 && (found.currentStock != null || found.qty != null)) {
                available = Number(found.currentStock ?? found.qty ?? 0);
            }
        } else {
            if (Object.prototype.hasOwnProperty.call(locMap, activeLoc)) {
                available = parseFloat(locMap[activeLoc] || 0);
            } else if (activeLoc === 'Godown') {
                available = parseFloat(locMap['Godown'] ?? found.currentStock ?? 0);
            } else {
                available = getItemTotalStock(found) || parseFloat(found.currentStock || 0);
            }
        }

        return Number.isNaN(available) ? Infinity : available;
    }, [inventory, selectedLocation]);

    // ─────────────────────────────────────────────────────────────────────────
    // Cart operations
    // ─────────────────────────────────────────────────────────────────────────
    const addToCart = useCallback((item, targetType = 'SALE') => {
        if (!item) return;
        const itemId = item.id ?? item._id ?? item.itemId ?? item.name;
        const itemName = item.name;
        const shopId = selectedShop?.id || selectedShop?._id;
        const stdPrice = Number(item.salePrice ?? item.price ?? item.costPrice ?? 0);
        const resolvedPrice = getCustomerItemPrice(shopId, item, purchaseHistory);
        const initialPrice = targetType === 'FREE' ? 0 : resolvedPrice;
        const isReturn = targetType === 'RETURN';

        if (!isReturn) {
            const availableStock = getItemStock(item, itemName);
            const existingCartQty = cart.reduce((acc, c) => {
                const same = (itemId != null && c.itemId != null && String(c.itemId) === String(itemId)) ||
                    (itemName != null && c.name === itemName);
                const cIsReturn = c.itemType === 'RETURN' || c.isReturn;
                return (same && !cIsReturn) ? acc + (Number(c.qty) || 0) : acc;
            }, 0);

            if (existingCartQty + 1 > availableStock) {
                showToast('error', `⚠️ Out of Stock! Only ${availableStock} available in inventory for "${itemName}".`);
                return;
            }
        }

        setCart(prev => {
            const existing = prev.find(c => {
                const cType = c.itemType || (c.isReturn ? 'RETURN' : c.isFree ? 'FREE' : 'SALE');
                const sameId = (itemId != null && c.itemId != null && String(c.itemId) === String(itemId)) ||
                    (itemName != null && c.name === itemName);
                return sameId && cType === targetType;
            });

            if (existing) {
                return prev.map(c => c.cartId === existing.cartId
                    ? { ...c, qty: c.qty + 1 }
                    : c
                );
            }

            const itemGst = (item.gstPercent !== undefined && item.gstPercent !== null && item.gstPercent !== '')
                ? Number(item.gstPercent)
                : ((item.gstRate !== undefined && item.gstRate !== null && item.gstRate !== '')
                    ? Number(item.gstRate)
                    : ((item.taxRate !== undefined && item.taxRate !== null && item.taxRate !== '')
                        ? Number(item.taxRate)
                        : ((item.gst !== undefined && item.gst !== null && item.gst !== '')
                            ? Number(item.gst)
                            : null)));

            return [...prev, {
                cartId: Date.now() + Math.random(),
                itemId: itemId,
                name: item.name || 'Unnamed Item',
                standardPrice: stdPrice,
                savedPrice: resolvedPrice,
                price: initialPrice,
                qty: 1,
                unit: item.unit || item.quantityType || item.unitType || item.uom || item.unitName || 'PKT',
                image: item.image || null,
                itemType: targetType, // 'SALE' | 'RETURN' | 'FREE'
                isReturn: targetType === 'RETURN',
                isFree: targetType === 'FREE',
                ...(itemGst !== null && !isNaN(itemGst) ? { gstRate: itemGst, gstPercent: itemGst, taxRate: itemGst } : {}),
            }];
        });
    }, [selectedShop, purchaseHistory, cart, getItemStock, showToast]);

    const addSpecificCartLine = useCallback((item, type) => {
        addToCart(item, type);
    }, [addToCart]);

    const updateItemType = useCallback((cartId, newType) => {
        setCart(prev => prev.map(c => {
            if (c.cartId === cartId) {
                const isRet = newType === 'RETURN';
                const isFr = newType === 'FREE';
                const restoredPrice = isFr ? 0 : (c.price > 0 ? c.price : (c.savedPrice || c.standardPrice || 0));
                return {
                    ...c,
                    itemType: newType,
                    isReturn: isRet,
                    isFree: isFr,
                    price: restoredPrice,
                };
            }
            return c;
        }));
    }, []);

    const updateUnitPrice = useCallback((cartId, newPrice) => {
        const numPrice = Math.max(0, Number(newPrice) || 0);
        setCart(prev => prev.map(c => {
            if (c.cartId === cartId) {
                const updated = { ...c, price: numPrice, savedPrice: numPrice > 0 ? numPrice : c.savedPrice };
                const isSale = (c.itemType === 'SALE' || (!c.itemType && !c.isReturn && !c.isFree));
                if (selectedShop && numPrice > 0 && isSale) {
                    const shopId = selectedShop.id || selectedShop._id;
                    saveCustomerPrice(shopId, c.name, numPrice);
                }
                return updated;
            }
            return c;
        }));
    }, [selectedShop]);

    const updateQty = useCallback((cartId, qty) => {
        if (qty !== '' && qty !== '.' && qty !== '0.' && Number(qty) <= 0) {
            setCart(prev => prev.filter(c => c.cartId !== cartId));
            return;
        }

        const numQty = Number(qty);
        if (!isNaN(numQty) && numQty > 0) {
            const targetLine = cart.find(c => c.cartId === cartId);
            if (targetLine && targetLine.itemType !== 'RETURN' && !targetLine.isReturn) {
                const availableStock = getItemStock(targetLine.itemId, targetLine.name);
                const otherLinesQty = cart.reduce((acc, c) => {
                    if (c.cartId === cartId) return acc;
                    const same = (targetLine.itemId != null && c.itemId != null && String(c.itemId) === String(targetLine.itemId)) ||
                        (targetLine.name != null && c.name === targetLine.name);
                    const cIsReturn = c.itemType === 'RETURN' || c.isReturn;
                    return (same && !cIsReturn) ? acc + (Number(c.qty) || 0) : acc;
                }, 0);

                if (otherLinesQty + numQty > availableStock) {
                    const maxAllowed = Math.max(0, availableStock - otherLinesQty);
                    showToast('error', `⚠️ Out of Stock! Only ${availableStock} available in stock for "${targetLine.name}".`);
                    setCart(prev => prev.map(c => c.cartId === cartId ? { ...c, qty: maxAllowed } : c));
                    return;
                }
            }
        }

        setCart(prev => prev.map(c => c.cartId === cartId ? { ...c, qty } : c));
    }, [cart, getItemStock, showToast]);

    const toggleReturn = useCallback((cartId) => {
        setCart(prev => prev.map(c => {
            if (c.cartId === cartId) {
                const currentType = c.itemType || (c.isReturn ? 'RETURN' : 'SALE');
                const nextType = currentType === 'RETURN' ? 'SALE' : 'RETURN';
                return {
                    ...c,
                    itemType: nextType,
                    isReturn: nextType === 'RETURN',
                    isFree: false,
                    price: c.price > 0 ? c.price : (c.savedPrice || c.standardPrice || 0),
                };
            }
            return c;
        }));
    }, []);

    const removeFromCart = useCallback((cartId) => {
        setCart(prev => prev.filter(c => c.cartId !== cartId));
    }, []);

    const clearCart = useCallback(() => {
        setCart([]);
        setDiscount(0);
        setCustomPaidAmount('');
        setBillResult(null);
        setAddonOrder(null);
    }, []);

    const startAddonOrder = useCallback((order, onSwitchTab) => {
        if (!order) return;

        // Auto-select the shop associated with this order
        const targetShopName = order.shopName || order.customerName || '';
        const targetShopPhone = order.customerPhone || order.phone || '';
        const targetShopId = order.shopId || order.customerId || '';

        const matchedShop = shops.find(s => {
            if (targetShopId && (String(s.id) === String(targetShopId) || String(s._id) === String(targetShopId))) return true;
            if (targetShopName && s.name && s.name.trim().toLowerCase() === targetShopName.trim().toLowerCase()) return true;
            if (targetShopPhone && s.phone && String(s.phone).trim() === String(targetShopPhone).trim()) return true;
            return false;
        });

        if (matchedShop) {
            setSelectedShop(matchedShop);
        } else if (targetShopName) {
            setSelectedShop({
                id: targetShopId || Date.now(),
                name: targetShopName,
                phone: targetShopPhone,
            });
        }

        setAddonOrder(order);

        // Convert existing items from target order into active cart
        const rawItems = order.items || order.orderItems || [];
        const initialCart = rawItems.map((item, idx) => {
            const isRet = item.itemType === 'RETURN' || item.isReturn || (item.name && item.name.includes('(Return)'));
            const isFr = item.itemType === 'FREE' || item.isFree || (item.name && item.name.includes('(Free)'));
            const cleanName = String(item.name || 'Item').replace(/\s*\(Return\)|\s*\(Free\)/gi, '').trim();
            const targetType = isRet ? 'RETURN' : isFr ? 'FREE' : (item.itemType || 'SALE');
            const unitPrice = Number(item.price || item.unitPrice || 0);

            return {
                cartId: Date.now() + idx + Math.random(),
                itemId: item.inventoryItemId || item.itemId || item.id || item._id || cleanName,
                name: cleanName,
                standardPrice: unitPrice,
                savedPrice: unitPrice,
                price: unitPrice,
                qty: Math.abs(Number(item.quantity || item.qty || 1)),
                unit: item.unit || 'PKT',
                itemType: targetType,
                isReturn: isRet,
                isFree: isFr,
                isExistingAddonItem: true,
            };
        });

        setCart(initialCart);
        if (order.discount) setDiscount(Number(order.discount));
        if (onSwitchTab) onSwitchTab('items');
        showToast('info', `➕ Add-On mode active for Bill #${order.billNumber || order.billNo || 'Order'}`);
    }, [shops, showToast]);

    const cancelAddonOrder = useCallback(() => {
        setAddonOrder(null);
        setCart([]);
        setDiscount(0);
        setCustomPaidAmount('');
        setBillResult(null);
        showToast('info', 'Add-On Order mode cancelled');
    }, [showToast]);

    // ─────────────────────────────────────────────────────────────────────────
    // Totals
    // ─────────────────────────────────────────────────────────────────────────
    const subtotal = cart.reduce((sum, c) => {
        const isRet = c.itemType === 'RETURN' || c.isReturn;
        const isFr = c.itemType === 'FREE' || c.isFree;
        if (isFr) return sum;
        const line = Number(c.price || 0) * Number(c.qty || 0);
        return sum + (isRet ? -line : line);
    }, 0);
    const grandTotal = Math.max(0, subtotal - Number(discount || 0));

    // ─────────────────────────────────────────────────────────────────────────
    // Calculate outstanding balance for a shop
    // ─────────────────────────────────────────────────────────────────────────
    const getShopBalance = useCallback((shop) => {
        if (!shop) return 0;
        const shopPhone = (shop.phone || shop.mobile || shop.phoneNumber || '').toLowerCase().trim();
        const shopName = (shop.name || shop.shopName || '').toLowerCase().trim();
        const shopId = String(shop.id || shop._id || shop.shopId || '');

        const selId = selectedShop ? String(selectedShop.id || selectedShop._id || '') : '';
        const selName = selectedShop ? (selectedShop.name || '').toLowerCase().trim() : '';
        const isSelectedShop = selectedShop && (
            (shopId && selId && shopId.toLowerCase() === selId.toLowerCase()) ||
            (shopName && selName && shopName === selName)
        );

        let targetOrders = [];
        if (isSelectedShop && purchaseHistory && purchaseHistory.length > 0) {
            targetOrders = purchaseHistory;
        } else if (allOrders && allOrders.length > 0) {
            targetOrders = allOrders;
        } else {
            targetOrders = purchaseHistory || [];
        }

        let totalBalance = Number(shop.balance || shop.oldCredit || shop.credit || shop.dueAmount || 0);

        targetOrders.forEach(o => {
            if (isSelectedShop && targetOrders === purchaseHistory) {
                const details = getOrderPaymentDetails(o);
                totalBalance += details.balance;
            } else {
                const cPhone = (o.customerPhone || o.phone || o.customer?.phone || o.customer?.mobile || '').toLowerCase().trim();
                const cName = (o.customerName || o.shopName || o.partyName || o.customer || o.customer?.name || o.shop?.name || (typeof o.customer === 'string' ? o.customer : '')).toLowerCase().trim();
                const oShopId = String(o.shopId || o.shop?._id || o.shop?.id || o.customerId || o.customer?._id || o.customer?.id || '');
                const notes = (o.notes || '').toLowerCase();
                const tableNo = (o.tableNumber || '').toLowerCase();

                const isShopOrder = (shopId && oShopId && shopId.toLowerCase() === oShopId.toLowerCase()) ||
                    (shopPhone && cPhone && (cPhone.includes(shopPhone) || shopPhone.includes(cPhone))) ||
                    (shopName && cName && (cName.includes(shopName) || shopName.includes(cName))) ||
                    (shopPhone && notes.includes(shopPhone)) ||
                    (shopName && notes.includes(shopName)) ||
                    (shopId && tableNo.includes(shopId.toLowerCase()));

                if (isShopOrder) {
                    const details = getOrderPaymentDetails(o);
                    totalBalance += details.balance;
                }
            }
        });

        return totalBalance;
    }, [selectedShop, allOrders, purchaseHistory, getOrderPaymentDetails]);

    // ─────────────────────────────────────────────────────────────────────────
    // Submit bill
    // ─────────────────────────────────────────────────────────────────────────
    const submitBill = useCallback(async () => {
        if (!cart.length) { showToast('error', 'Cart is empty'); return; }

        for (const c of cart) {
            const isRet = c.itemType === 'RETURN' || c.isReturn;
            if (!isRet) {
                const availableStock = getItemStock(c.itemId, c.name);
                const reqQty = Number(c.qty) || 0;
                if (reqQty > availableStock) {
                    showToast('error', `⚠️ Cannot save bill: "${c.name}" quantity (${reqQty}) exceeds available stock (${availableStock}).`);
                    return;
                }
            }
        }

        setBillingLoading(true);
        try {
            const orderItems = cart.map(c => {
                const isRet = c.itemType === 'RETURN' || c.isReturn;
                const isFr = c.itemType === 'FREE' || c.isFree;
                const unitPrice = isFr ? 0 : Number(c.price || 0);
                const signedQty = isRet ? -Math.abs(c.qty) : Math.abs(c.qty);
                const lineTotal = unitPrice * signedQty;
                let suffix = '';
                if (isRet) suffix = ' (Return)';
                else if (isFr) suffix = ' (Free)';

                const itemGst = (c.gstPercent !== undefined && c.gstPercent !== null && c.gstPercent !== '')
                    ? Number(c.gstPercent)
                    : ((c.gstRate !== undefined && c.gstRate !== null && c.gstRate !== '')
                        ? Number(c.gstRate)
                        : ((c.taxRate !== undefined && c.taxRate !== null && c.taxRate !== '')
                            ? Number(c.taxRate)
                            : ((c.gst !== undefined && c.gst !== null && c.gst !== '')
                                ? Number(c.gst)
                                : null)));

                return {
                    name: (c.name || 'Item') + suffix,
                    quantity: signedQty,
                    price: unitPrice,
                    total: lineTotal,
                    unit: c.unit || 'KG',
                    inventoryItemId: c.itemId,
                    itemType: c.itemType || (isRet ? 'RETURN' : isFr ? 'FREE' : 'SALE'),
                    isFree: isFr,
                    ...(itemGst !== null && !isNaN(itemGst) ? { gstRate: itemGst, gstPercent: itemGst, taxRate: itemGst } : {}),
                };
            });

            const userObj = JSON.parse(localStorage.getItem('km_user') || '{}');
            const isAddonMode = Boolean(addonOrder);
            const generatedBillNo = isAddonMode
                ? (addonOrder.billNumber || addonOrder.billNo || addonOrder.orderNumber)
                : generateBillNumber(userObj, 'DIS');
            const currentTimestamp = new Date().toISOString();
            const shopName = selectedShop?.name || 'Distributor Customer';
            const shopPhone = selectedShop?.phone || '';

            const prevShopBal = selectedShop ? getShopBalance(selectedShop) : 0;
            const oldCredit = includeOldBalance ? prevShopBal : 0;
            const totalPayable = grandTotal + oldCredit;

            const finalPaid = customPaidAmount !== null && customPaidAmount !== ''
                ? Math.max(0, Number(customPaidAmount))
                : (paymentMethod === 'Credit' ? 0 : totalPayable);

            // Separate current bill payment from previous credit balance settlement
            const currentBillPaid = paymentMethod === 'Credit' ? 0 : Math.min(finalPaid, grandTotal);
            const newBalanceDue = Math.max(0, grandTotal - currentBillPaid);

            // Waterfall extra funds towards settling older pending bills in order (smallest/oldest balance first)
            const extraForOldCredit = Math.max(0, finalPaid - currentBillPaid);
            if (extraForOldCredit > 0 && purchaseHistory && purchaseHistory.length > 0) {
                let remainingExtra = extraForOldCredit;
                const unpaidItems = purchaseHistory
                    .map(o => ({ order: o, payInfo: getOrderPaymentDetails(o) }))
                    .filter(item => item.payInfo.balance > 0);

                // Sort by unpaid balance ascending so smaller pending bills settle first
                unpaidItems.sort((a, b) => a.payInfo.balance - b.payInfo.balance);

                unpaidItems.forEach(({ order: prevOrder, payInfo }) => {
                    if (remainingExtra <= 0) return;
                    const payChunk = Math.min(remainingExtra, payInfo.balance);
                    const updatedPaid = payInfo.paidAmount + payChunk;
                    remainingExtra -= payChunk;

                    const pKey1 = prevOrder.id || prevOrder._id || prevOrder.billNumber || prevOrder.billNo || prevOrder.orderNumber;
                    if (pKey1) savePaymentOverride(pKey1, updatedPaid, payInfo.paymentMethod);
                    if (prevOrder.billNumber) savePaymentOverride(prevOrder.billNumber, updatedPaid, payInfo.paymentMethod);
                    if (prevOrder.billNo) savePaymentOverride(prevOrder.billNo, updatedPaid, payInfo.paymentMethod);
                    if (prevOrder._id) savePaymentOverride(prevOrder._id, updatedPaid, payInfo.paymentMethod);
                    if (prevOrder.id) savePaymentOverride(prevOrder.id, updatedPaid, payInfo.paymentMethod);
                });
            }

            const payStatus = currentBillPaid >= grandTotal ? 'PAID' : (currentBillPaid > 0 ? 'PARTIAL' : 'CREDIT');
            const apiPaymentStatus = currentBillPaid >= grandTotal ? 'PAID' : (currentBillPaid > 0 ? 'PARTIAL' : 'UNPAID');
            const apiOrderStatus = currentBillPaid >= grandTotal ? 'PAID' : 'PENDING';
            const apiPaymentMethod = (paymentMethod === 'Credit' || !paymentMethod) ? 'PENDING' : String(paymentMethod).toUpperCase();

            // Active Vehicle / Storage Location
            const assignedLoc = getAssignedVehicle(userObj);
            const activeVehicle = selectedLocation !== 'All' ? selectedLocation : (assignedLoc || 'Godown');

            const addonTag = isAddonMode ? ' | [Add-on Order Updated]' : '';
            const rawPayload = {
                ...getDeviceTimestampPayload(),
                orderType: 'LINE_POS',
                billNumber: generatedBillNo,
                billNo: generatedBillNo,
                orderNumber: generatedBillNo,
                createdAt: isAddonMode ? (addonOrder.createdAt || currentTimestamp) : currentTimestamp,
                paymentMethod: apiPaymentMethod,
                paymentStatus: apiPaymentStatus,
                status: apiOrderStatus,
                tableNumber: 'Takeaway',
                discount: Number(discount || 0),
                total: grandTotal,
                totalPayable,
                oldCredit,
                paidAmount: currentBillPaid,
                balanceAmount: newBalanceDue,
                items: orderItems,
                customerName: shopName,
                shopName: shopName,
                customerPhone: shopPhone,
                notes: `||BILLNO:${generatedBillNo}|| | ||VEHICLE:${activeVehicle}|| | Customer: ${shopName} | Phone: ${shopPhone}${addonTag}`,
            };

            const payload = attachBillerMetaToPayload(rawPayload, userObj);

            let order;
            // Deduct stock from assigned vehicle / location
            deductVehicleStock(cart, activeVehicle);

            // Save memorized customer item rates exclusively for SALE items
            if (selectedShop) {
                const shopId = selectedShop.id || selectedShop._id;
                cart.forEach(c => {
                    const isSale = (c.itemType === 'SALE' || (!c.itemType && !c.isReturn && !c.isFree));
                    if (isSale && Number(c.price) > 0) {
                        saveCustomerPrice(shopId, c.name, Number(c.price));
                    }
                });
            }

            // Always persist payment override locally for instant UI consistency across refreshes
            savePaymentOverride(generatedBillNo, currentBillPaid, paymentMethod);

            // Check if user is offline upfront
            if (!navigator.onLine) {
                order = saveOfflineOrder(payload);
                if (order._id) savePaymentOverride(order._id, currentBillPaid, paymentMethod);
                if (order.id) savePaymentOverride(order.id, currentBillPaid, paymentMethod);
                setBillResult({ ...order, oldCredit, paidAmount: currentBillPaid });
                setPurchaseHistory(prev => [{ ...order, oldCredit, paidAmount: currentBillPaid }, ...prev]);
                showToast('success', `⚡ Offline Mode: Bill saved! ${activeVehicle} stock deducted.`);
                clearCart();
                setSelectedShop(null);
                printBill({ ...order, ...getDeviceTimestampPayload(), oldCredit, paidAmount: currentBillPaid }, selectedShop).catch(e => console.warn('Auto print failed:', e));
                return;
            }

            try {
                let res;
                try {
                    res = await api.post('/orders', payload);
                } catch (postErr) {
                    const errDetail = String(postErr.response?.data?.message || postErr.message || '');
                    if (errDetail.includes('OrderType') || errDetail.includes('LINE_POS')) {
                        payload.orderType = 'TAKEAWAY';
                        res = await api.post('/orders', payload);
                    } else if (!postErr.response || postErr.code === 'ECONNABORTED' || postErr.message?.includes('Network Error')) {
                        order = saveOfflineOrder(payload);
                        if (order._id) savePaymentOverride(order._id, currentBillPaid, paymentMethod);
                        if (order.id) savePaymentOverride(order.id, currentBillPaid, paymentMethod);
                        setBillResult({ ...order, oldCredit, paidAmount: currentBillPaid });
                        setPurchaseHistory(prev => [{ ...order, oldCredit, paidAmount: currentBillPaid }, ...prev]);
                        showToast('success', '⚡ Connection lost: Bill saved offline! Will auto-sync when reconnected.');
                        clearCart();
                        setSelectedShop(null);
                        printBill({ ...order, ...getDeviceTimestampPayload(), oldCredit, paidAmount: currentBillPaid }, selectedShop).catch(e => console.warn('Auto print failed:', e));
                        return;
                    } else {
                        throw postErr;
                    }
                }
                order = res.data?.data || { ...payload, id: generatedBillNo };
                if (order._id) savePaymentOverride(order._id, currentBillPaid, paymentMethod);
                if (order.id) savePaymentOverride(order.id, currentBillPaid, paymentMethod);
                setBillResult({ ...order, oldCredit, paidAmount: currentBillPaid });
                setPurchaseHistory(prev => [{ ...order, oldCredit, paidAmount: currentBillPaid }, ...prev]);

                // Inventory adjustment for return or free sample cart items
                for (const c of cart) {
                    const targetId = c.itemId || c.id || c._id;
                    if (targetId) {
                        const isRet = c.itemType === 'RETURN' || c.isReturn;
                        const isFr = c.itemType === 'FREE' || c.isFree;
                        if (isRet || isFr) {
                            const qtyVal = Math.abs(Number(c.qty) || 1);
                            try {
                                await api.post(`/inventory/${targetId}/adjust`, {
                                    type: isRet ? 'ADD' : 'DEDUCT',
                                    quantity: qtyVal,
                                    reason: isRet
                                        ? `Line POS Return – Order ${order?.id || ''}`
                                        : `Line POS Free Sample – Order ${order?.id || ''}`,
                                });
                            } catch (adjErr) {
                                console.warn('Stock adjust error:', adjErr);
                            }
                        }
                    }
                }

                showToast('success', 'Bill saved successfully!');
                clearCart();
                setSelectedShop(null);
                loadInventory(true); // refresh stock
                loadShops(true); // refresh shop balances & recency
                printBill({ ...order, ...getDeviceTimestampPayload(), oldCredit, paidAmount: finalPaid }, selectedShop).catch(e => console.warn('Auto print failed:', e));
            } catch (err) {
                if (!err.response) {
                    order = saveOfflineOrder(payload);
                    setBillResult({ ...order, oldCredit, paidAmount: finalPaid });
                    showToast('success', '⚡ Connection lost: Bill saved offline! Will auto-sync when reconnected.');
                    clearCart();
                    setSelectedShop(null);
                    printBill({ ...order, ...getDeviceTimestampPayload(), oldCredit, paidAmount: finalPaid }, selectedShop).catch(e => console.warn('Auto print failed:', e));
                } else {
                    showToast('error', err.response?.data?.message || 'Failed to save bill');
                }
            }
        } catch (err) {
            showToast('error', err.response?.data?.message || 'Failed to save bill');
        } finally {
            setBillingLoading(false);
        }
    }, [cart, paymentMethod, discount, grandTotal, selectedShop, showToast, clearCart, loadInventory, includeOldBalance, customPaidAmount, getShopBalance]);

    // ─────────────────────────────────────────────────────────────────────────
    // Add new shop (customer)
    // ─────────────────────────────────────────────────────────────────────────
    const addShop = useCallback(async () => {
        if (!newShop.name || !newShop.phone) { showToast('error', 'Name and phone required'); return; }
        try {
            const res = await api.post('/customers', {
                name: newShop.name,
                phone: newShop.phone,
                email: newShop.area ? `area:${newShop.area}` : undefined,
            });
            const created = res.data;
            setShops(prev => [created, ...prev]);
            setSelectedShop(created);
            setShowAddShop(false);
            setNewShop({ name: '', phone: '', area: '' });
            showToast('success', 'Shop added!');
        } catch (err) {
            showToast('error', err.response?.data?.message || 'Failed to add shop');
        }
    }, [newShop, showToast]);

    // ─────────────────────────────────────────────────────────────────────────
    // Location management
    // ─────────────────────────────────────────────────────────────────────────
    const refreshLocations = useCallback(() => {
        setLocations(getLinePOSLocations());
    }, []);

    // ─────────────────────────────────────────────────────────────────────────
    // Update item location (saves to backend notes field)
    // ─────────────────────────────────────────────────────────────────────────
    const updateItemLocation = useCallback(async (itemId, location) => {
        const item = inventory.find(i => i.id === itemId);
        if (!item) return;
        let notes = {};
        try { notes = JSON.parse(item.notes || '{}'); } catch (_) { }
        notes.linePosLocation = location;
        await api.put(`/inventory/${itemId}`, { ...item, notes: JSON.stringify(notes) });
        setInventory(prev => prev.map(i => i.id === itemId
            ? { ...i, notes: JSON.stringify(notes), linePosLocation: location }
            : i
        ));
    }, [inventory]);


    // ─────────────────────────────────────────────────────────────────────────
    // Update order payment (paid amount & payment method)
    // ─────────────────────────────────────────────────────────────────────────
    const updateOrderPayment = useCallback(async (orderId, newPaidAmount, newPaymentMethod = 'Cash', notes = '') => {
        if (!orderId) return;
        const numericPaid = Number(newPaidAmount) || 0;
        savePaymentOverride(orderId, numericPaid, newPaymentMethod, notes);

        setPurchaseHistory(prev => prev.map(o => {
            const matches = String(o.id || o._id) === String(orderId);
            if (matches) {
                const tot = Number(o.total ?? o.grandTotal ?? 0);
                return {
                    ...o,
                    paidAmount: numericPaid,
                    paymentMethod: newPaymentMethod,
                    paymentStatus: numericPaid >= tot ? 'PAID' : (numericPaid > 0 ? 'PARTIAL' : 'CREDIT')
                };
            }
            return o;
        }));

        setAllOrders(prev => prev.map(o => {
            const matches = String(o.id || o._id) === String(orderId);
            if (matches) {
                const tot = Number(o.total ?? o.grandTotal ?? 0);
                return {
                    ...o,
                    paidAmount: numericPaid,
                    paymentMethod: newPaymentMethod,
                    paymentStatus: numericPaid >= tot ? 'PAID' : (numericPaid > 0 ? 'PARTIAL' : 'CREDIT')
                };
            }
            return o;
        }));

        try {
            const targetTotal = purchaseHistory.find(o => String(o.id || o._id) === String(orderId))?.total || 0;
            const apiPaymentStatus = numericPaid >= targetTotal ? 'PAID' : (numericPaid > 0 ? 'PARTIAL' : 'UNPAID');
            const apiPaymentMethod = (newPaymentMethod === 'Credit' || !newPaymentMethod) ? 'PENDING' : String(newPaymentMethod).toUpperCase();

            await api.put(`/orders/${orderId}`, {
                paidAmount: numericPaid,
                paymentMethod: apiPaymentMethod,
                paymentStatus: apiPaymentStatus
            });
        } catch (_) { }

        showToast('success', 'Payment updated successfully!');
    }, [purchaseHistory, showToast]);

    const settleDirectCredit = useCallback((amount, method = 'Cash') => {
        const numericAmount = Number(amount) || 0;
        if (numericAmount <= 0 || !selectedShop) return;

        let remainingExtra = numericAmount;
        const unpaidItems = (purchaseHistory || [])
            .map(o => ({ order: o, payInfo: getOrderPaymentDetails(o) }))
            .filter(item => item.payInfo.balance > 0);

        unpaidItems.sort((a, b) => a.payInfo.balance - b.payInfo.balance);

        unpaidItems.forEach(({ order: prevOrder, payInfo }) => {
            if (remainingExtra <= 0) return;
            const payChunk = Math.min(remainingExtra, payInfo.balance);
            const updatedPaid = payInfo.paidAmount + payChunk;
            remainingExtra -= payChunk;

            const pKey = prevOrder.id || prevOrder._id || prevOrder.billNumber || prevOrder.billNo || prevOrder.orderNumber;
            if (pKey) savePaymentOverride(pKey, updatedPaid, method);
            if (prevOrder.billNumber) savePaymentOverride(prevOrder.billNumber, updatedPaid, method);
            if (prevOrder.billNo) savePaymentOverride(prevOrder.billNo, updatedPaid, method);
            if (prevOrder._id) savePaymentOverride(prevOrder._id, updatedPaid, method);
            if (prevOrder.id) savePaymentOverride(prevOrder.id, updatedPaid, method);
        });

        setPurchaseHistory(prev => [...prev]);
        setAllOrders(prev => [...prev]);
        showToast('success', `✓ Balance payment of ₹${numericAmount.toFixed(2)} recorded successfully!`);
    }, [selectedShop, purchaseHistory, getOrderPaymentDetails, showToast]);

    // ─────────────────────────────────────────────────────────────────────────
    // Per-Shop Custom Item Order Actions
    // ─────────────────────────────────────────────────────────────────────────
    const moveItemToTopForShop = useCallback((item) => {
        if (!selectedShop || !item) return;
        const shopId = String(selectedShop.id || selectedShop._id);
        const itemKey = String(item.id || item._id || item.name);
        const currentOrder = shopItemOrders[shopId] || [];
        const newOrder = [itemKey, ...currentOrder.filter(id => String(id) !== itemKey)];
        saveShopItemOrder(shopId, newOrder);
        showToast('success', `📌 "${item.name}" moved to top for ${selectedShop.name}`);
    }, [selectedShop, shopItemOrders, saveShopItemOrder, showToast]);

    const moveItemUpForShop = useCallback((item) => {
        if (!selectedShop || !item) return;
        const shopId = String(selectedShop.id || selectedShop._id);
        const itemKey = String(item.id || item._id || item.name);

        const currentKeys = filteredInventory.map(i => String(i.id || i._id || i.name));
        const idx = currentKeys.indexOf(itemKey);
        if (idx > 0) {
            const newOrder = [...currentKeys];
            const temp = newOrder[idx - 1];
            newOrder[idx - 1] = newOrder[idx];
            newOrder[idx] = temp;
            saveShopItemOrder(shopId, newOrder);
        }
    }, [selectedShop, filteredInventory, saveShopItemOrder]);

    const moveItemDownForShop = useCallback((item) => {
        if (!selectedShop || !item) return;
        const shopId = String(selectedShop.id || selectedShop._id);
        const itemKey = String(item.id || item._id || item.name);

        const currentKeys = filteredInventory.map(i => String(i.id || i._id || i.name));
        const idx = currentKeys.indexOf(itemKey);
        if (idx !== -1 && idx < currentKeys.length - 1) {
            const newOrder = [...currentKeys];
            const temp = newOrder[idx + 1];
            newOrder[idx + 1] = newOrder[idx];
            newOrder[idx] = temp;
            saveShopItemOrder(shopId, newOrder);
        }
    }, [selectedShop, filteredInventory, saveShopItemOrder]);

    const updateItemCategory = useCallback(async (itemOrId, newCategory) => {
        if (!itemOrId || !newCategory) return;
        const targetId = typeof itemOrId === 'object' ? (itemOrId.id || itemOrId._id || itemOrId.name) : itemOrId;
        const cleanCat = String(newCategory).trim();

        // 1. Update local inventory state immediately for zero lag UI
        setInventory(prev => prev.map(item => {
            const itemId = item.id || item._id || item.name;
            if (String(itemId) === String(targetId)) {
                return { ...item, category: cleanCat };
            }
            return item;
        }));

        // 2. Persist category change to master inventory cache & API
        try {
            const itemObj = inventory.find(i => String(i.id || i._id || i.name) === String(targetId));
            if (itemObj) {
                const dbId = itemObj._id || itemObj.id;
                if (dbId) {
                    await api.put(`/inventory/${dbId}`, { ...itemObj, category: cleanCat });
                }
            }
        } catch (e) {
            console.warn('Failed to persist category update to server:', e);
        }
    }, [inventory]);

    const reorderShopItems = useCallback((draggedItemKey, targetItemKey, targetCategory = null) => {
        if (!selectedShop || !draggedItemKey) return;
        const shopId = String(selectedShop.id || selectedShop._id);

        // Find the dragged item
        const draggedItem = inventory.find(i => String(i.id || i._id || i.name) === String(draggedItemKey));

        // If targetCategory is specified or target item is in a different category, update dragged item category
        if (targetCategory && draggedItem && draggedItem.category !== targetCategory) {
            updateItemCategory(draggedItemKey, targetCategory);
        } else if (targetItemKey) {
            const targetItem = inventory.find(i => String(i.id || i._id || i.name) === String(targetItemKey));
            if (targetItem && draggedItem && targetItem.category && draggedItem.category !== targetItem.category) {
                updateItemCategory(draggedItemKey, targetItem.category);
            }
        }

        if (!targetItemKey || String(draggedItemKey) === String(targetItemKey)) return;

        const fullOrderKeys = filteredInventory.map(i => String(i.id || i._id || i.name));
        const fromIdx = fullOrderKeys.indexOf(String(draggedItemKey));
        const toIdx = fullOrderKeys.indexOf(String(targetItemKey));

        if (fromIdx !== -1 && toIdx !== -1) {
            const newOrder = [...fullOrderKeys];
            const [movedItem] = newOrder.splice(fromIdx, 1);
            newOrder.splice(toIdx, 0, movedItem);
            saveShopItemOrder(shopId, newOrder);
        }
    }, [selectedShop, inventory, filteredInventory, saveShopItemOrder, updateItemCategory]);

    const resetShopItemOrder = useCallback(() => {
        if (!selectedShop) return;
        const shopId = String(selectedShop.id || selectedShop._id);
        try {
            localStorage.removeItem(`${SHOP_ITEM_ORDER_KEY_PREFIX}${shopId}`);
            setShopItemOrders(prev => {
                const copy = { ...prev };
                delete copy[shopId];
                return copy;
            });
            showToast('success', `🔄 Custom item order reset for ${selectedShop.name}`);
        } catch (_) { }
    }, [selectedShop, showToast]);

    // Paginated shops slice
    const totalShopPages = Math.max(1, Math.ceil(filteredShops.length / SHOP_PAGE_SIZE));
    const paginatedShops = filteredShops.slice(shopPage * SHOP_PAGE_SIZE, (shopPage + 1) * SHOP_PAGE_SIZE);

    return {
        // Shops
        shops, filteredShops, paginatedShops, shopSearch, setShopSearch, dayFilter, setDayFilter, DAYS_OF_WEEK, selectedShop, setSelectedShop,
        shopsLoading, showAddShop, setShowAddShop, newShop, setNewShop, addShop, getShopRecency, getShopBalance,
        shopPage, setShopPage, shopPageSize: SHOP_PAGE_SIZE, totalShopPages,
        // Inventory
        inventory, filteredInventory, inventoryLoading, loadInventory, updateItemCategory,
        categories, selectedCategory, setSelectedCategory,
        itemSearch, setItemSearch,
        locations, selectedLocation, setSelectedLocation, refreshLocations, updateItemLocation, getItemLocation,
        moveItemToTopForShop, moveItemUpForShop, moveItemDownForShop, reorderShopItems, resetShopItemOrder,
        // Cart
        cart, addToCart, addSpecificCartLine, updateItemType, updateQty, updateUnitPrice, toggleReturn, removeFromCart, clearCart,
        // Add-on Order
        addonOrder, startAddonOrder, cancelAddonOrder,
        // Totals
        subtotal, grandTotal, discount, setDiscount, includeOldBalance, setIncludeOldBalance, customPaidAmount, setCustomPaidAmount,
        // Billing
        paymentMethod, setPaymentMethod, billingLoading, submitBill, billResult, setBillResult,
        // History
        purchaseHistory, historyLoading, frequentItems, lastOrder, allOrders, getOrderPaymentDetails, updateOrderPayment, settleDirectCredit,
        // Toast
        toast,
    };
}
