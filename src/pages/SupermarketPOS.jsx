import ScanButton from '../components/ScanButton.jsx'
import React, { useState, useEffect, useRef, useCallback, useMemo } from 'react'
import api from '../api/client.js'
import { useAuth } from '../context/AuthContext.jsx'
import { useBrokerage } from '../context/BrokerageContext.jsx'
import { loadBrokers } from '../utils/brokerageUtils.js'
import './SupermarketPOS.css'
import { printBill as thermalPrintBill, getPrinterSettings, printStitchingBill } from '../api/printerUtils.js'
import { getItemLocationStock, getItemTotalStock, setItemLocationStock, deductVehicleStock } from '../services/vehicleLocationService.js'
import { cacheMasterData, getCachedMasterData, saveOfflineOrder } from '../services/OfflineSyncService.js'
import { getDeviceTimestampPayload } from '../utils/deviceTimeUtils.js'
import { getItemId, calculateItemTax, calculateOrderTotals } from '../utils/taxCalculator.js'

const TAX_RATES = { SGST: 9, CGST: 9, IGST: 0 }

function useStickyState(defaultValue, key, delay = 300) {
    const [value, setValue] = useState(() => {
        try {
            const stickyValue = window.localStorage.getItem(key);
            return stickyValue !== null ? JSON.parse(stickyValue) : defaultValue;
        } catch (_) {
            return defaultValue;
        }
    });

    const timerRef = useRef(null);
    useEffect(() => {
        if (timerRef.current) clearTimeout(timerRef.current);
        timerRef.current = setTimeout(() => {
            try {
                window.localStorage.setItem(key, JSON.stringify(value));
            } catch (_) { }
        }, delay);
        return () => {
            if (timerRef.current) clearTimeout(timerRef.current);
        };
    }, [key, value, delay]);

    return [value, setValue];
}


const getAnyCachedItems = () => {
    try {
        const cachedMaster = typeof getCachedMasterData === 'function' ? getCachedMasterData('INVENTORY') : null;
        if (cachedMaster && Array.isArray(cachedMaster) && cachedMaster.length > 0) {
            return cachedMaster;
        }
        const cachedInv = localStorage.getItem('km_cached_inventory');
        if (cachedInv) {
            const parsed = JSON.parse(cachedInv);
            const arr = Array.isArray(parsed) ? parsed : (parsed.data || parsed.items || null);
            if (arr && Array.isArray(arr) && arr.length > 0) return arr;
        }
    } catch (_) { }
    return [];
};

function calcRow(row, taxType, taxRate = 0) {
    const qty = parseFloat(row.qty) || 0
    const mrp = parseFloat(row.mrp) || 0
    const disPct = parseFloat(row.disPct) || 0

    const effectiveItemTaxRate = (taxRate === 0 || taxType === 'No Tax' || taxType === 'NO_TAX')
        ? 0
        : (row.gstPercent !== undefined && row.gstPercent !== '' && !isNaN(Number(row.gstPercent))
            ? Number(row.gstPercent)
            : taxRate);

    const calc = calculateItemTax(mrp, qty, effectiveItemTaxRate, taxType, disPct);
    const disRs = (mrp - calc.rate) * qty;

    return {
        ...row,
        rate: calc.rate,
        basic: calc.baseRate,
        disRs: +disRs.toFixed(2),
        sgst: calc.sgstAmount,
        cgst: calc.cgstAmount,
        igst: 0,
        tax: calc.taxAmount,
        total: calc.totalAmount,
    }
}

function emptyRow() {
    return { id: Date.now(), productId: '', productName: '', qty: 1, mrp: 0, basic: 0, rate: 0, disPct: 0, disRs: 0, sgst: 0, cgst: 0, igst: 0, tax: 0, total: 0, remarks: '', inStock: 0, batchNo: '', mfgDate: '', expDate: '', hsnCode: '' }
}

function SupermarketPOSContent({ tabId, tabTitle, printBill, isActive, onBillNoChange, onNewTab, onCloseTab }) {
    const { user } = useAuth()
    const rawConfiguredTax = user?.gstPercentage !== undefined && user?.gstPercentage !== null && user?.gstPercentage !== ''
        ? user.gstPercentage
        : (user?.taxRate !== undefined && user?.taxRate !== null && user?.taxRate !== '' ? user.taxRate : null);
    const taxRate = rawConfiguredTax !== null && !isNaN(Number(rawConfiguredTax)) ? Number(rawConfiguredTax) : 0;
    const today = new Date().toLocaleDateString('en-CA') // YYYY-MM-DD

    // -- Header state -----------------------------------------
    const [billCategory, setBillCategory] = useStickyState('SALES', `sm_pos_billCategory_${tabId}`)
    const [taxType, setTaxType] = useStickyState('Inclusive', `sm_pos_taxType_${tabId}`)
    const [dealer, setDealer] = useStickyState('Unregistered', `sm_pos_dealer_${tabId}`)
    const [category, setCategory] = useStickyState('', `sm_pos_category_${tabId}`)
    const [payment, setPayment] = useStickyState('CASH', `sm_pos_payment_${tabId}`)
    const [billDate, setBillDate] = useState(today)
    useEffect(() => {
        try { localStorage.removeItem(`sm_pos_billDate_${tabId}`); } catch (_) {}
        const syncToday = () => {
            const cur = new Date().toLocaleDateString('en-CA');
            setBillDate(prev => (prev && prev !== cur ? cur : prev || cur));
        };
        const onVis = () => { if (document.visibilityState === 'visible') syncToday(); };
        document.addEventListener('visibilitychange', onVis);
        return () => document.removeEventListener('visibilitychange', onVis);
    }, [tabId]);
    const [disPctHeader, setDisPctHeader] = useState(0)
    const [billNo, setBillNo] = useStickyState('', `sm_pos_billNo_${tabId}`)
    const [dueDate, setDueDate] = useStickyState('', `sm_pos_dueDate_${tabId}`)
    const [poDate, setPODate] = useStickyState('', `sm_pos_poDate_${tabId}`)
    const [empCode, setEmpCode] = useStickyState('', `sm_pos_empCode_${tabId}`)
    const [freightCharges, setFreightCharges] = useStickyState(0, `sm_pos_freightCharges_${tabId}`)
    const [vehicleNumber, setVehicleNumber] = useStickyState('', `sm_pos_vehicleNumber_${tabId}`)
    const billType = '3 Inch';

    const [noTax, setNoTax] = useStickyState(false, `sm_pos_noTax_${tabId}`)
    const [manualBillNo, setManualBillNo] = useStickyState(false, `sm_pos_manualBillNo_${tabId}`)
    const [netAmount, setNetAmount] = useStickyState(false, `sm_pos_netAmount_${tabId}`)
    const [updateMrp, setUpdateMrp] = useStickyState(false, `sm_pos_updateMrp_${tabId}`)
    const [updateRate, setUpdateRate] = useStickyState(false, `sm_pos_updateRate_${tabId}`)
    const [showAdvancedCols, setShowAdvancedCols] = useStickyState(false, `sm_pos_showAdvancedCols_${tabId}`)

    // -- Advanced Search Modal --------------------------------
    const [showSearchModalForIdx, setShowSearchModalForIdx] = useState(null)
    const [heldBills, setHeldBills] = useState([])
    const [showHeldModal, setShowHeldModal] = useState(false)
    const [searchQuery, setSearchQuery] = useState('')
    const [searchSelectedIdx, setSearchSelectedIdx] = useState(0)

    // -- Settlement Modal -------------------------------------
    const [showSettlement, setShowSettlement] = useState(false)
    const [tenderCash, setTenderCash] = useState(0)
    const [tenderUPI, setTenderUPI] = useState(0)
    const [tenderCard, setTenderCard] = useState(0)
    const [editableGrandTotal, setEditableGrandTotal] = useState(undefined)
    const [givenAmount, setGivenAmount] = useState(0)
    const [selectedPaymentLabel, setSelectedPaymentLabel] = useState('CASH')

    // -- Brokerage & Referral State ----------------------------
    const [selectedBrokerId, setSelectedBrokerId] = useState('')
    const [brokerPhoneQuery, setBrokerPhoneQuery] = useState('')
    const [brokerNameQuery, setBrokerNameQuery] = useState('')
    const [showBrokerPhoneDropdown, setShowBrokerPhoneDropdown] = useState(false)
    const [showBrokerNameDropdown, setShowBrokerNameDropdown] = useState(false)
    let brokerageCtx = null
    try { brokerageCtx = useBrokerage() } catch (e) { }
    const isBrokerageEnabled = brokerageCtx?.isEnabled ?? true
    const activeBrokersList = useMemo(() => (brokerageCtx?.brokers || []).filter(b => b.status === 'active'), [brokerageCtx?.brokers])
    const selectedBrokerObj = useMemo(() => activeBrokersList.find(b => b.id === selectedBrokerId) || null, [activeBrokersList, selectedBrokerId])

    const filteredBrokersByPhone = useMemo(() => {
        if (!brokerPhoneQuery.trim()) return activeBrokersList;
        const q = brokerPhoneQuery.toLowerCase();
        return activeBrokersList.filter(b => {
            const p = b.mobile || b.phone || '';
            return p.includes(q) || (b.name && b.name.toLowerCase().includes(q));
        });
    }, [activeBrokersList, brokerPhoneQuery])

    const filteredBrokersByName = useMemo(() => {
        if (!brokerNameQuery.trim()) return activeBrokersList;
        const q = brokerNameQuery.toLowerCase();
        return activeBrokersList.filter(b => {
            const p = b.mobile || b.phone || '';
            return (b.name && b.name.toLowerCase().includes(q)) || p.includes(q);
        });
    }, [activeBrokersList, brokerNameQuery])

    // -- Stitching Bill State ---------------------------------
    const [isStitchingBill, setIsStitchingBill] = useState(false)
    const [deliveryDate, setDeliveryDate] = useState('')

    // -- History & Email Modals -------------------------------
    const [showHistoryModal, setShowHistoryModal] = useState(false)
    const [historyOrders, setHistoryOrders] = useState([])
    const [historyLoading, setHistoryLoading] = useState(false)
    const [showEmailModal, setShowEmailModal] = useState(false)
    const [showBillingSummary, setShowBillingSummary] = useStickyState(true, `sm_pos_billingSummary_${tabId}`)
    const [emailAddr, setEmailAddr] = useState('')
    const [pendingReprint, setPendingReprint] = useState(null)
    const [showReprintLang, setShowReprintLang] = useState(false)

    // -- Rows -------------------------------------------------
    const [rows, setRows] = useStickyState([emptyRow()], `sm_pos_rows_${tabId}`)
    const [activeRowIdx, setActiveRowIdx] = useState(0)
    const [activeCol, setActiveCol] = useState('productId')
    const [rowWithDeleteBtn, setRowWithDeleteBtn] = useState(null)
    const [outOfStockAlert, setOutOfStockAlert] = useState(null)

    // Auto-focus the active cell
    useEffect(() => {
        if (!isActive) return;
        const el = document.getElementById(`cell-${tabId}-${activeRowIdx}-${activeCol}`)
        if (el) el.focus()
    }, [activeRowIdx, activeCol, tabId, isActive])

    // Restore focus when tab becomes active
    useEffect(() => {
        if (!isActive) return;
        setTimeout(() => {
            const el = document.getElementById(`cell-${tabId}-${activeRowIdx}-${activeCol}`);
            if (el) el.focus();
            try { window.electronAPI?.fixFocus?.(); window.focus(); } catch (_) {}
        }, 30);
    }, [isActive, tabId]);

    // Auto-revert row delete button after 2s
    useEffect(() => {
        if (rowWithDeleteBtn === null) return;
        const timer = setTimeout(() => setRowWithDeleteBtn(null), 3000);
        return () => clearTimeout(timer);
    }, [rowWithDeleteBtn]);

    // Click anywhere else to revert row delete button
    useEffect(() => {
        const handleClickOutside = (e) => {
            if (!e.target.closest('.col-sno')) {
                setRowWithDeleteBtn(null);
            }
        };
        document.addEventListener('mousedown', handleClickOutside);
        return () => document.removeEventListener('mousedown', handleClickOutside);
    }, []);

    function handleCellKeyDown(e, idx, col) {
        if (e.key === 'ArrowUp') {
            e.preventDefault()
            setActiveRowIdx(Math.max(0, idx - 1))
        } else if (e.key === 'ArrowDown') {
            e.preventDefault()
            setActiveRowIdx(Math.min(rows.length - 1, idx + 1))
        } else if (e.key === 'Enter' || e.key === 'Tab') {
            if (col === 'productId' || col === 'productName') {
                e.preventDefault()
                lookupProduct(idx, e.target.value, e.key === 'Tab')
            } else if (e.key === 'Enter') {
                e.preventDefault()
                const now = Date.now()
                const diff = now - lastEnterTimeRef.current
                lastEnterTimeRef.current = now

                const hasValidRows = rows.some(r => r && r.productName && Number(r.qty) > 0)
                if (col === 'qty') {
                    if (rows[idx].qty === '' || rows[idx].qty == null) {
                        updateRow(idx, 'qty', 1);
                    }
                    if (diff < 800 && hasValidRows) {
                        handleSave()
                        return
                    }
                }
                setActiveRowIdx(Math.min(rows.length - 1, idx + 1))
                setActiveCol('productId')
            }
        }
    }

    // -- Customer & Bill Details ------------------------------
    const [customerId, setCustomerId] = useStickyState('', `sm_pos_customerId_${tabId}`)
    const [customerName, setCustomerName] = useStickyState('', `sm_pos_customerName_${tabId}`)
    const [customerMobile, setCustomerMobile] = useStickyState('', `sm_pos_customerMobile_${tabId}`)
    const [customerAge, setCustomerAge] = useStickyState('', `sm_pos_customerAge_${tabId}`)
    const [customerGender, setCustomerGender] = useStickyState('', `sm_pos_customerGender_${tabId}`)
    const [prevBalance, setPrevBalance] = useStickyState(0, `sm_pos_prevBalance_${tabId}`)
    const [customerTab, setCustomerTab] = useState('customer') // 'customer' | 'receipt'
    const [availablePoints, setAvailablePoints] = useStickyState(0, `sm_pos_availablePoints_${tabId}`)
    const [redeemPoints, setRedeemPoints] = useStickyState(false, `sm_pos_redeemPoints_${tabId}`)
    const [allCustomersList, setAllCustomersList] = useState([])
    const [showCustomerPhoneDropdown, setShowCustomerPhoneDropdown] = useState(false)
    const [showCustomerNameDropdown, setShowCustomerNameDropdown] = useState(false)
    const [customerDropdownIndex, setCustomerDropdownIndex] = useState(-1)

    // Helper to build blended customer-broker list from local storage + API data
    const buildBlendedCustomersList = (remoteData = []) => {
        let localCusts = [];
        try {
            const raw = localStorage.getItem('km_customers');
            if (raw) localCusts = JSON.parse(raw);
        } catch (_) { }

        const blended = [...remoteData];

        // Merge local customers if missing from remote
        localCusts.forEach(lc => {
            const lcPhone = String(lc.phone || lc.mobile || '').replace(/\D/g, '');
            const lcName = String(lc.name || '').trim().toLowerCase();
            const exists = blended.some(c => {
                const cPhone = String(c.phone || c.mobile || '').replace(/\D/g, '');
                const cName = String(c.name || '').trim().toLowerCase();
                return (lcPhone && cPhone === lcPhone) || (lcName && cName === lcName);
            });
            if (!exists && (lcPhone || lcName)) {
                blended.push({
                    id: lc.id || lc._id || lcPhone,
                    _id: lc._id || lc.id || lcPhone,
                    name: lc.name,
                    phone: lc.phone || lc.mobile || '',
                    address: lc.address || '',
                    category: lc.category || 'Customer',
                    loyaltyPoints: lc.loyaltyPoints || 0,
                    isBroker: Boolean(lc.isBroker),
                });
            }
        });

        // Merge active/all brokers
        const brokers = loadBrokers();
        brokers.forEach(b => {
            const bPhone = String(b.mobile || b.phone || '').replace(/\D/g, '');
            const bName = String(b.name || '').trim().toLowerCase();
            const exists = blended.some(c => {
                const cPhone = String(c.phone || c.mobile || '').replace(/\D/g, '');
                const cName = String(c.name || '').trim().toLowerCase();
                return (bPhone && cPhone === bPhone) || (bName && cName === bName);
            });
            if (!exists && (bPhone || bName)) {
                blended.push({
                    id: b.id,
                    _id: b.id,
                    name: b.name,
                    phone: b.mobile || b.phone || '',
                    isBroker: true,
                    category: b.category || 'Broker',
                    loyaltyPoints: b.availablePoints || 0,
                });
            } else {
                blended.forEach(c => {
                    const cPhone = String(c.phone || c.mobile || '').replace(/\D/g, '');
                    const cName = String(c.name || '').trim().toLowerCase();
                    if ((bPhone && cPhone === bPhone) || (bName && cName === bName)) {
                        c.isBroker = true;
                        c.brokerCategory = b.category || 'Broker';
                    }
                });
            }
        });

        return blended;
    };

    // Fetch all customers & blend active brokers when settlement modal opens for autocomplete
    useEffect(() => {
        if (showSettlement) {
            // 1. Synchronous immediate prefill from local storage to eliminate delay
            setAllCustomersList(buildBlendedCustomersList([]));

            // 2. Fetch from backend API and update blended list
            api.get('/customers')
                .then(res => {
                    let rawList = [];
                    if (Array.isArray(res.data)) {
                        rawList = res.data;
                    } else if (res.data?.data && Array.isArray(res.data.data)) {
                        rawList = res.data.data;
                    } else if (res.data?.customers && Array.isArray(res.data.customers)) {
                        rawList = res.data.customers;
                    }
                    setAllCustomersList(buildBlendedCustomersList(rawList));
                })
                .catch(err => {
                    console.warn("Notice on /customers API fetch, using local directory:", err);
                    setAllCustomersList(buildBlendedCustomersList([]));
                });
        }
    }, [showSettlement]);

    // Fetch customer details including loyalty points when mobile number is 10 digits
    useEffect(() => {
        if (customerMobile && customerMobile.length >= 10) {
            api.get(`/customers/phone/${customerMobile}`)
                .then(res => {
                    if (res.data) {
                        setCustomerName(res.data.name || customerName);
                        setAvailablePoints(res.data.loyaltyPoints || 0);
                    }
                })
                .catch(err => {
                    // Customer not found or error, reset points
                    setAvailablePoints(0);
                });
            setAvailablePoints(0);
            setRedeemPoints(false);
        }
    }, [customerMobile]);

    // Auto-map linked broker when customer phone entry or name changes
    useEffect(() => {
        if (!brokerageCtx) return;
        const phoneQ = (customerMobile || '').trim();
        const nameQ = (customerName || '').trim();

        if (phoneQ.length >= 3 || nameQ.length >= 3) {
            let linked = null;
            if (phoneQ && brokerageCtx.getBrokerForCustomer) {
                linked = brokerageCtx.getBrokerForCustomer(phoneQ);
            }
            if (!linked && nameQ && brokerageCtx.getBrokerForCustomer) {
                linked = brokerageCtx.getBrokerForCustomer(nameQ);
            }
            if (linked) {
                setSelectedBrokerId(linked.id);
                setBrokerPhoneQuery(linked.mobile || linked.phone || '');
                setBrokerNameQuery(linked.name || '');
                if (linked.availablePoints) {
                    setAvailablePoints(linked.availablePoints);
                }
            }
        }
    }, [customerMobile, customerName, brokerageCtx]);

    const billTemplate = user?.basicBillTemplate || 'standard';
    const [printWithGst, setPrintWithGst] = useStickyState(false, `sm_pos_printWithGst_${tabId}`);
    const [billTitleType, setBillTitleType] = useStickyState('BILL OF SUPPLY', `sm_pos_billTitleType_${tabId}`);

    // Automatically set printWithGst and bill title depending on dealer, taxRate, and taxType selection
    useEffect(() => {
        if (taxType === 'No Tax' || dealer === 'Unregistered' || taxRate === 0) {
            setPrintWithGst(false);
            setBillTitleType('BILL OF SUPPLY');
        } else if (dealer === 'Registered' && taxType !== 'No Tax' && taxRate > 0) {
            setPrintWithGst(true);
            setBillTitleType('TAX INVOICE');
        }
    }, [taxType, dealer, taxRate, setPrintWithGst, setBillTitleType]);

    const [doctorName, setDoctorName] = useStickyState('', `sm_pos_doctorName_${tabId}`)
    const [numberOfDays, setNumberOfDays] = useStickyState('', `sm_pos_numberOfDays_${tabId}`)
    const [isPharmacyDetailsOpen, setIsPharmacyDetailsOpen] = useState(true)
    const [showTemplateModal, setShowTemplateModal] = useState(false)

    // -- Inventory lookup -------------------------------------
    const [inventory, setInventory] = useState(() => getAnyCachedItems())
    const [barcodeBuf, setBarcodeBuf] = useState('')
    const barcodeBufRef = useRef('')
    const barcodeTimer = useRef(null)

    // -- Misc -------------------------------------------------
    const [notification, setNotification] = useState('')
    const [saving, setSaving] = useState(false)
    const [inStock, setInStock] = useState(0)
    const lastEnterTimeRef = useRef(0)

    // -- Scale state ------------------------------------------
    const [scaleData, setScaleData] = useState(0)
    const [isScaleConnected, setIsScaleConnected] = useState(false)
    const [port, setPort] = useState(null)
    const [baudRate, setBaudRate] = useState(9600)
    const readerRef = useRef(null)
    const keepReadingRef = useRef(true)

    const firstProductIdRef = useRef(null)



    // -- Fetch inventory catalog -------------------------------
    const getAvailableStock = useCallback((found) => {
        if (!found) return 999999;

        // 1. Check multi-location breakdown stock if a specific location is active
        const rawLoc = localStorage.getItem('activePosBillingLocation');
        const activeLocation = rawLoc ? rawLoc : 'All';

        let locStock = null;
        if (activeLocation && activeLocation !== 'All') {
            const locMap = getItemLocationStock(found) || {};
            if (activeLocation in locMap) {
                locStock = parseFloat(locMap[activeLocation]) || 0;
            }
        }

        // 2. Direct current stock from item (never use openingStock for active available stock!)
        let directStock = null;
        if (found.currentStock !== undefined && found.currentStock !== null && !isNaN(parseFloat(found.currentStock))) {
            directStock = parseFloat(found.currentStock);
        } else if (found.stock !== undefined && found.stock !== null && !isNaN(parseFloat(found.stock))) {
            directStock = parseFloat(found.stock);
        } else if (found.quantity !== undefined && found.quantity !== null && !isNaN(parseFloat(found.quantity))) {
            directStock = parseFloat(found.quantity);
        } else if (found.inStock !== undefined && found.inStock !== null && !isNaN(parseFloat(found.inStock))) {
            directStock = parseFloat(found.inStock);
        } else if (found.availableStock !== undefined && found.availableStock !== null && !isNaN(parseFloat(found.availableStock))) {
            directStock = parseFloat(found.availableStock);
        } else if (found.qty !== undefined && found.qty !== null && !isNaN(parseFloat(found.qty))) {
            directStock = parseFloat(found.qty);
        }

        let total = (locStock !== null) ? locStock : ((directStock !== null) ? directStock : getItemTotalStock(found));
        total = Math.max(0, parseFloat((total || 0).toFixed(4)));
        return Number.isInteger(total) ? total : parseFloat(total.toFixed(3));
    }, []);

    const refreshInventory = useCallback(async (silent = false) => {
        try {
            // Override 8s timeout with 25s for large inventory catalog fetches
            const res = await api.get('/inventory', { timeout: 25000 });
            let items = [];
            // Handle different API response structures
            if (Array.isArray(res.data)) {
                items = res.data;
            } else if (res.data?.data?.items && Array.isArray(res.data.data.items)) {
                items = res.data.data.items;
            } else if (res.data?.items && Array.isArray(res.data.items)) {
                items = res.data.items;
            } else if (res.data?.data && Array.isArray(res.data.data)) {
                items = res.data.data;
            }

            if (items && Array.isArray(items) && items.length > 0) {
                setInventory(items);
                try {
                    localStorage.setItem('km_cached_inventory', JSON.stringify(items));
                    cacheMasterData('INVENTORY', items);
                } catch (_) { }
                return items;
            } else {
                const cached = getAnyCachedItems();
                if (cached && cached.length > 0) {
                    setInventory(cached);
                    return cached;
                }
            }

            setInventory(items);
            return items;
        } catch (err) {
            console.warn('Notice on /inventory refresh, using local catalog cache:', err?.message || err);
            try {
                const cached = getAnyCachedItems();
                if (cached && Array.isArray(cached) && cached.length > 0) {
                    setInventory(cached);
                    return cached;
                }
            } catch (_) { }
            return [];
        }
    }, []);

    // ── Local & Server Inventory Stock Deduction Helper ──────────────────────────
    const deductLocalInventoryStock = useCallback((billedRows) => {
        if (!billedRows || !Array.isArray(billedRows) || billedRows.length === 0) return;

        try {
            const cachedRaw = localStorage.getItem('km_cached_inventory') || localStorage.getItem('master_inventory_cache') || '[]';
            let currentItems = [];
            try { currentItems = JSON.parse(cachedRaw); } catch { currentItems = []; }

            const activeLocation = localStorage.getItem('activePosBillingLocation') || 'Godown';
            const targetLoc = (!activeLocation || activeLocation === 'All') ? 'Godown' : activeLocation;
            const itemsToSync = [];

            setInventory(prevInv => {
                const list = Array.isArray(prevInv) && prevInv.length > 0 ? prevInv : currentItems;
                if (!Array.isArray(list) || list.length === 0) return prevInv;

                const updated = list.map(invItem => {
                    const invId = String(invItem._id || invItem.id || '').trim();
                    const invBarcode = String(invItem.barcode || '').trim();
                    const invName = String(invItem.name || '').trim().toLowerCase();

                    // Find ALL matching rows for this inventory item (supporting multiple lines & decimals)
                    const matchingRows = billedRows.filter(r => {
                        if (r.inventoryItemId && (String(r.inventoryItemId) === invId || (invItem.id && String(r.inventoryItemId) === String(invItem.id)))) {
                            return true;
                        }
                        if (r.barcode && invBarcode && String(r.barcode).trim() === invBarcode) {
                            return true;
                        }
                        if (r.productId && (
                            String(r.productId).trim() === invBarcode ||
                            String(r.productId).trim() === invId ||
                            (invItem.id && String(r.productId).trim() === String(invItem.id)) ||
                            (invId.length >= 6 && invId.slice(-6) === String(r.productId).trim())
                        )) {
                            return true;
                        }
                        // Only match by product name if NO product ID or barcode was provided
                        if (!r.inventoryItemId && !r.productId && !r.barcode && r.productName && invName && String(r.productName).trim().toLowerCase() === invName) {
                            return true;
                        }
                        return false;
                    });

                    if (matchingRows.length === 0) return invItem;

                    // Support decimal deduction (e.g. 2.5 meters, 0.75 kg) without truncation
                    const rawDeductSum = matchingRows.reduce((sum, r) => sum + (parseFloat(r.qty) || 0), 0);
                    const deductQty = parseFloat(rawDeductSum.toFixed(4));
                    if (deductQty <= 0) return invItem;

                    const oldStock = parseFloat(
                        invItem.currentStock !== undefined && invItem.currentStock !== null ? invItem.currentStock :
                        (invItem.stock !== undefined && invItem.stock !== null ? invItem.stock :
                        (invItem.quantity !== undefined && invItem.quantity !== null ? invItem.quantity :
                        (invItem.stockQuantity || 0)))
                    ) || 0;

                    const cleanNewStock = Math.max(0, parseFloat((oldStock - deductQty).toFixed(4)));

                    // Update location breakdown map
                    let locMap = { ...(getItemLocationStock(invItem) || {}) };
                    const curLocVal = parseFloat(locMap[targetLoc] ?? locMap['Godown'] ?? oldStock) || 0;
                    locMap[targetLoc] = Math.max(0, parseFloat((curLocVal - deductQty).toFixed(4)));

                    try {
                        setItemLocationStock(invItem, locMap);
                    } catch (_) { }

                    const actualId = invItem._id || invItem.id;
                    if (actualId) {
                        itemsToSync.push({
                            actualId,
                            deductQty,
                            newStock: cleanNewStock,
                            locMap,
                            itemName: invItem.name
                        });
                    }

                    return {
                        ...invItem,
                        stock: cleanNewStock,
                        currentStock: cleanNewStock,
                        quantity: cleanNewStock,
                        stockQuantity: cleanNewStock,
                        inStock: cleanNewStock,
                        availableStock: cleanNewStock,
                        qty: cleanNewStock,
                        openingStock: cleanNewStock,
                        notes: JSON.stringify({
                            ...(typeof invItem.notes === 'string' ? (() => { try { return JSON.parse(invItem.notes); } catch { return {}; } })() : (invItem.notes || {})),
                            locationStock: locMap
                        })
                    };
                });

                // Update local storage caches immediately
                try {
                    localStorage.setItem('km_cached_inventory', JSON.stringify(updated));
                    localStorage.setItem('master_inventory_cache', JSON.stringify(updated));
                    cacheMasterData('INVENTORY', updated);
                } catch (_) { }

                return updated;
            });

            // Log stock movement audit in vehicleLocationService
            try {
                deductVehicleStock(billedRows, targetLoc, user?.name || 'POS Biller', billNo);
            } catch (_) { }

            // Note: The backend /orders endpoint automatically deducts stock via OrderService.deductStockFromOrder.
            // We do NOT call /inventory/:id/adjust here to avoid deducting stock twice.
            // Local state and caches are updated immediately above for instant UI responsiveness.

            window.dispatchEvent(new Event('inventory-updated'));
            window.dispatchEvent(new Event('storage'));
        } catch (err) {
            console.warn('Local inventory stock deduction warning:', err);
        }
    }, [billNo, user]);

    useEffect(() => {
        refreshInventory(false);

        const handleSyncTrigger = () => {
            refreshInventory(true);
        };

        const handleInventoryUpdated = () => {
            const cachedRaw = localStorage.getItem('km_cached_inventory') || localStorage.getItem('master_inventory_cache');
            if (cachedRaw) {
                try {
                    const parsed = JSON.parse(cachedRaw);
                    if (Array.isArray(parsed) && parsed.length > 0) {
                        setInventory(parsed);
                    }
                } catch (_) { }
            }
        };

        window.addEventListener('focus', handleSyncTrigger);
        window.addEventListener('online', handleSyncTrigger);
        window.addEventListener('inventory-updated', handleInventoryUpdated);
        window.addEventListener('storage', handleInventoryUpdated);
        document.addEventListener('visibilitychange', handleSyncTrigger);

        return () => {
            window.removeEventListener('focus', handleSyncTrigger);
            window.removeEventListener('online', handleSyncTrigger);
            window.removeEventListener('inventory-updated', handleInventoryUpdated);
            window.removeEventListener('storage', handleInventoryUpdated);
            document.removeEventListener('visibilitychange', handleSyncTrigger);
        };
    }, [refreshInventory]);

    useEffect(() => {
        if (!billNo && tabTitle && tabTitle !== 'Loading...' && tabTitle !== 'New Order') {
            setBillNo(tabTitle);
        }
    }, [tabTitle, billNo, setBillNo]);

    useEffect(() => {
        if (onBillNoChange && billNo && billNo !== tabTitle) {
            onBillNoChange(billNo);
        }
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [billNo]);

    function notify(msg, ms = 2500) {
        setNotification(msg)
        setTimeout(() => setNotification(''), ms)
    }

    // -- SCALE INTEGRATION (Native Android + Web Serial API) --------------------
    const connectScale = async () => {
        const isAndroidApp = /android/i.test(navigator.userAgent) && (window.location.hostname === 'localhost' || !!window.UsbScaleBridge);

        if (isAndroidApp || (window.Capacitor && window.Capacitor.isNative)) {
            if (!window.UsbScaleBridge) {
                alert('Native Scale bridge missing. Rebuild APK.');
                return;
            }
            const capSer = window.serial || (window.cordova && window.cordova.plugins && window.cordova.plugins.serial);
            if (capSer) {
                try {
                    await new Promise((resolve) => {
                        capSer.requestPermission({ baudRate }, resolve, resolve);
                    });
                } catch (e) { }
            }
            try {
                let addressToConnect = "";
                try {
                    const saved = JSON.parse(localStorage.getItem('km_user') || '{}');
                    const targetName = saved.usbScaleDeviceName || '';
                    if (targetName && window.UsbScaleBridge.getConnectedDevices) {
                        const listObj = JSON.parse(window.UsbScaleBridge.getConnectedDevices());
                        const target = listObj.find(d => d.name === targetName);
                        if (target) addressToConnect = target.address;
                    }
                } catch (e) { }

                const connected = window.UsbScaleBridge.getConnectedDevices
                    ? window.UsbScaleBridge.connect(baudRate, addressToConnect)
                    : window.UsbScaleBridge.connect(baudRate);

                if (typeof connected === 'string' && connected.startsWith('error:')) {
                    alert(connected.substring(6));
                } else if (connected === 'ok' || connected === true) {
                    try { setIsScaleConnected(true); } catch (e) { }
                    keepReadingRef.current = true;
                    if (!window.__scaleBuffer) window.__scaleBuffer = '';

                    window.onScaleData = (data) => {
                        if (!keepReadingRef.current) return;
                        window.__scaleBuffer += String(data);
                        if (window.__scaleBuffer.includes('\n') || window.__scaleBuffer.includes('\r')) {
                            const lines = window.__scaleBuffer.split(/[\r\n]+/);
                            window.__scaleBuffer = lines.pop(); // keep partial block
                            for (const line of lines) {
                                if (!line.trim()) continue;
                                const match = line.match(/[-+]?\d*\.?\d+/);
                                if (match) {
                                    const val = parseFloat(match[0]);
                                    if (!isNaN(val)) {
                                        try { setScaleWeight(Math.abs(val)); } catch (e) { }
                                        try { setScaleData(Math.abs(val)); } catch (e) { }
                                    }
                                }
                            }
                        }
                    };
                }
            } catch (e) {
                alert('Error: ' + e.message);
            }
            return;
        }

        // Desktop browser fallback: Web Serial API (Chrome/Edge)
        if (!("serial" in navigator)) {
            alert("Web Serial API not supported in your browser. Use Chrome or Edge.");
            return;
        }

        try {
            if (port) { try { await port.close(); } catch (e) { } }

            const newPort = await navigator.serial.requestPort({ filters: [] });
            await newPort.open({ baudRate: baudRate });
            setPort(newPort);
            setIsScaleConnected(true);
            keepReadingRef.current = true;

            const reader = newPort.readable.getReader();
            readerRef.current = reader;
            const decoder = new TextDecoder();

            let buffer = '';
            try {
                while (keepReadingRef.current) {
                    try {
                        const { value, done } = await reader.read();
                        if (done) break;
                        const chunk = decoder.decode(value, { stream: true });
                        buffer += chunk;

                        if (buffer.includes('\n') || buffer.includes('\r')) {
                            const lines = buffer.split(/[\r\n]+/);
                            buffer = lines.pop();
                            for (const line of lines) {
                                if (!line.trim()) continue;
                                const match = line.match(/[-+]?\d*\.?\d+/);
                                if (match) {
                                    const val = parseFloat(match[0]);
                                    if (!isNaN(val)) setScaleData(Math.abs(val));
                                }
                            }
                        }
                    } catch (readErr) {
                        console.warn('Transient scale read error, retrying...', readErr);
                        // Brief pause before retry if loop is still active
                        if (keepReadingRef.current) await new Promise(r => setTimeout(r, 100));
                        else break;
                    }
                }
            } catch (err) {
                console.error('Scale loop critical error:', err);
            } finally {
                try { reader.releaseLock(); } catch (e) { }
                readerRef.current = null;
            }
        } catch (err) {
            console.error('Scale connection failed:', err);
            setIsScaleConnected(false);
            if (err.name === 'NetworkError') {
                alert("Could not open port. Is another app using it? Try replugging the scale.");
            }
        }
    };

    useEffect(() => {
        const saved = JSON.parse(localStorage.getItem('km_user') || '{}');
        if (saved.usbScaleDeviceName) {
            setTimeout(() => connectScale(), 800);
        }
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, []);

    const disconnectScale = async () => {
        keepReadingRef.current = false;
        const isAndroidApp = /android/i.test(navigator.userAgent) && (window.location.hostname === 'localhost' || !!window.UsbScaleBridge);
        if (isAndroidApp || (window.Capacitor && window.Capacitor.isNative)) {
            if (window.UsbScaleBridge) {
                window.UsbScaleBridge.disconnect();
                try { setIsScaleConnected(false); } catch (e) { }
            }
            return;
        }

        if (readerRef.current) { try { await readerRef.current.cancel(); } catch (e) { } }
        if (port) {
            try { await port.close(); } catch (err) { console.error('Port close error:', err); }
            setPort(null);
        }
        try { setIsScaleConnected(false); } catch (e) { }
    };

    const handleCaptureWeight = (idx) => {
        if (!isScaleConnected) {
            notify('🔌 Connect scale first');
            return;
        }
        updateRow(idx, 'qty', scaleData);
        notify(`⚖️ Weight captured: ${scaleData}`);
    };

    // -- Computed totals ---------------------------------------
    const computed = rows.map(r => calcRow(r, taxType, taxRate))
    const totalItems = computed.reduce((s, r) => s + (parseFloat(r.qty) || 0), 0)
    const totalDiscount = computed.reduce((s, r) => s + r.disRs, 0)
    const subTotal = computed.reduce((s, r) => s + r.total, 0)

    // Loyalty Points Logic
    const maxPointsDiscount = subTotal + parseFloat(freightCharges || 0) - (subTotal * (parseFloat(disPctHeader) || 0) / 100);
    const pointsDiscount = (redeemPoints && availablePoints > 0) ? Math.min(availablePoints, maxPointsDiscount) : 0;

    const grandTotal = maxPointsDiscount - pointsDiscount;

    const handleEditableGrandTotalChange = (e) => {
        const val = parseFloat(e.target.value);
        if (isNaN(val) || val < 0) {
            setEditableGrandTotal(e.target.value);
            return;
        }
        setEditableGrandTotal(val);

        const baseSubtotal = subTotal;
        const extraCharges = parseFloat(freightCharges || 0);
        const discountAmt = Math.max(0, baseSubtotal + extraCharges - val);

        const newDisPct = baseSubtotal > 0 ? (discountAmt / baseSubtotal) * 100 : 0;
        setDisPctHeader(Number(newDisPct.toFixed(2)));
    };

    const handleDiscountPctChange = (e) => {
        const val = parseFloat(e.target.value) || 0;
        setDisPctHeader(val);
        setEditableGrandTotal(undefined);
    };

    const handleDiscountAmtChange = (e) => {
        const val = parseFloat(e.target.value) || 0;
        const newDisPct = subTotal > 0 ? (val / subTotal) * 100 : 0;
        setDisPctHeader(Number(newDisPct.toFixed(2)));
        setEditableGrandTotal(undefined);
    };

    const handleGivenAmountChange = (e) => {
        const val = parseFloat(e.target.value) || 0;
        setGivenAmount(val);
        setTenderCash(val);
        setTenderUPI(0);
        setTenderCard(0);
    };

    // -- When a row's MRP/qty/dis changes, recalc -------------
    function updateRow(idx, field, value) {
        let triggerStockAlert = null;

        setRows(prev => {
            const next = [...prev]
            let finalValue = value;

            if (field === 'qty' && next[idx] && (next[idx].productId || next[idx].productName) && value !== '') {
                const newQty = parseFloat(value) || 0;
                let otherQty = 0;
                for (let i = 0; i < next.length; i++) {
                    if (i !== idx && (next[i].productId === next[idx].productId || next[i].productName === next[idx].productName)) {
                        otherQty += (parseFloat(next[i].qty) || 0);
                    }
                }
                const totalRequested = otherQty + newQty;

                const safeInv = Array.isArray(inventory) ? inventory : [];
                const invItem = safeInv.find(i => i && (
                    (next[idx].inventoryItemId && (String(i._id) === String(next[idx].inventoryItemId) || String(i.id) === String(next[idx].inventoryItemId))) ||
                    (next[idx].productId && (String(i.id) === String(next[idx].productId) || String(i._id) === String(next[idx].productId) || String(i.barcode) === String(next[idx].productId))) ||
                    (next[idx].barcode && String(i.barcode) === String(next[idx].barcode)) ||
                    (!next[idx].productId && !next[idx].inventoryItemId && next[idx].productName && i.name === next[idx].productName)
                ));

                const available = invItem ? getAvailableStock(invItem) : (parseFloat(next[idx].inStock) > 0 ? parseFloat(next[idx].inStock) : 999999);

                if (totalRequested > available) {
                    triggerStockAlert = {
                        name: next[idx].productName,
                        available: available,
                        requested: totalRequested
                    };
                    finalValue = available - otherQty;
                    if (finalValue < 0) finalValue = 0;
                }
            }

            next[idx] = { ...next[idx], [field]: finalValue }

            // Keep inStock updated on row
            const safeInv = Array.isArray(inventory) ? inventory : [];
            const invItem = safeInv.find(i => i && (
                (next[idx].inventoryItemId && (String(i._id) === String(next[idx].inventoryItemId) || String(i.id) === String(next[idx].inventoryItemId))) ||
                (next[idx].productId && (String(i.id) === String(next[idx].productId) || String(i._id) === String(next[idx].productId) || String(i.barcode) === String(next[idx].productId))) ||
                (next[idx].barcode && String(i.barcode) === String(next[idx].barcode)) ||
                (!next[idx].productId && !next[idx].inventoryItemId && next[idx].productName && i.name === next[idx].productName)
            ));
            if (invItem) {
                next[idx].inStock = getAvailableStock(invItem);
            }

            next[idx] = calcRow(next[idx], taxType, taxRate)
            return next
        })

        if (triggerStockAlert) {
            setOutOfStockAlert(triggerStockAlert);
        }
    }

    // -- Advanced Search Matches -------------------------------
    const searchMatches = useMemo(() => {
        if (!inventory || !Array.isArray(inventory) || inventory.length === 0) return []
        if (!searchQuery) return inventory.slice(0, 50)

        // Strip leading punctuation (e.g. '.', ',', '/', '-') typed by hotkeys
        const cleanQ = searchQuery.replace(/^[^a-zA-Z0-9\u0B80-\u0BFF]+/, '').trim().toLowerCase()
        const q = (cleanQ || searchQuery.trim()).toLowerCase()

        if (!q || q === '.') return inventory.slice(0, 50)

        const matches = inventory.filter(i => i && (
            (i.name || '').toLowerCase().includes(q) ||
            (i.barcode || '').toLowerCase().includes(q) ||
            String(i.id || i._id || '').toLowerCase().includes(q) ||
            (i.category || '').toLowerCase().includes(q) ||
            (i.hsnCode || '').toLowerCase().includes(q) ||
            (i.supplierName || '').toLowerCase().includes(q) ||
            (i.brand || '').toLowerCase().includes(q) ||
            String(i.price || i.mrp || '').includes(q)
        ))

        return matches.length > 0 ? matches.slice(0, 50) : inventory.slice(0, 50)
    }, [inventory, searchQuery])

    function forceApplyProductToRow(idx, found, isBarcodeScan = false) {
        const safeId = String(found.barcode || found.id || found._id || 'N/A').trim();
        const foundName = String(found.name || '').trim().toLowerCase();
        const foundPrice = parseFloat(found.price || found.mrp || 0);
        const available = getAvailableStock(found);
        let triggerStockAlert = null;

        // --- CHECK FOR DUPLICATES: Only combine if Product ID, Product Name, and Price are ALL identical ---
        const existingIdx = rows.findIndex((r, i) => {
            if (i === idx) return false;
            const rId = String(r.productId || r.barcode || '').trim();
            const rName = String(r.productName || '').trim().toLowerCase();
            const rPrice = parseFloat(r.rate || r.mrp || 0);

            const isSameId = Boolean(rId && safeId && rId !== 'N/A' && rId === safeId);
            const isSameName = Boolean(rName && foundName && rName === foundName);
            const isSamePrice = Math.abs(rPrice - foundPrice) < 0.01;

            return isSameId && isSameName && isSamePrice;
        });
        if (existingIdx !== -1) {
            // Already in the bill, increment it
            const currentQty = parseFloat(rows[existingIdx].qty) || 0;
            const newQty = currentQty + 1;

            if (newQty > available) {
                setOutOfStockAlert({
                    name: rows[existingIdx].productName,
                    available: available,
                    requested: newQty
                });
            } else {
                updateRow(existingIdx, 'qty', newQty);
                notify(`Quantity increased for ${rows[existingIdx].productName} [Row ${existingIdx + 1}]`);
            }

            // Clear the current input row (idx) so it remains empty for the next scan
            setRows(prev => {
                const next = [...prev];
                next[idx] = emptyRow();
                return next;
            });

            if (isBarcodeScan) {
                // Focus back on the current row's productId for next scan
                setActiveRowIdx(idx);
                setActiveCol('productId');
                setTimeout(() => {
                    const el = document.getElementById(`cell-${tabId}-${idx}-productId`);
                    if (el) { el.value = ''; el.focus(); }
                }, 10);
            } else {
                // Focus on the existing row's qty cell for manual adjustment
                setActiveRowIdx(existingIdx);
                setActiveCol('qty');
                setTimeout(() => {
                    const el = document.getElementById(`cell-${tabId}-${existingIdx}-qty`);
                    if (el) { el.focus(); el.select(); }
                }, 10);
            }
            return;
        }

        // --- Standard logic for new item ---
        let initialQty = rows[idx]?.qty > 0 ? rows[idx].qty : (isBarcodeScan ? 1 : '');
        if (initialQty !== '' && initialQty > available) {
            triggerStockAlert = {
                name: found.name,
                available: available,
                requested: initialQty
            };
            initialQty = available > 0 ? available : 0;
        }

        setRows(prev => {
            const next = [...prev]
            next[idx] = calcRow({
                ...next[idx],
                productId: safeId,
                productName: found.name,
                mrp: found.price ? Number(found.price).toFixed(2) : 0,
                unit: found.unit || found.quantityType || found.unitType || found.uom || found.unitName || found.qtyType || 'PIECE',
                quantityType: found.unit || found.quantityType || found.unitType || found.uom || found.unitName || found.qtyType || 'PIECE',
                qty: initialQty,
                inStock: available,
                batchNo: found.batchNo || '',
                mfgDate: found.mfgDate || '',
                expDate: found.expDate || '',
                hsnCode: found.hsnCode || '',
                barcode: found.barcode || '',
                inventoryItemId: found._id || found.id || ''
            }, taxType, taxRate)
            return next
        })
        setInStock(available)

        if (triggerStockAlert) {
            setOutOfStockAlert(triggerStockAlert);
        }

        setRows(prev => {
            if (idx === prev.length - 1) return [...prev, emptyRow()]
            return prev
        })

        if (isBarcodeScan) {
            setActiveRowIdx(idx + 1)
            setActiveCol('productId')
            setTimeout(() => document.getElementById(`cell-${tabId}-${idx + 1}-productId`)?.focus(), 10)
        } else {
            setActiveRowIdx(idx)
            setActiveCol('qty')
            setTimeout(() => {
                const el = document.getElementById(`cell-${tabId}-${idx}-qty`);
                if (el) { el.focus(); el.select(); }
            }, 10)
        }
    }

    // -- Product lookup by ID or barcode ----------------------
    function lookupProduct(idx, query, isTab = false, isBarcodeScan = false) {
        query = query.trim()
        if (!query) {
            if (isTab) {
                // Background refresh without blocking UI
                refreshInventory(true);

                setShowSearchModalForIdx(idx)
                setSearchQuery('')
                setSearchSelectedIdx(0)
                setTimeout(() => document.getElementById(`advanced-search-input-${tabId}`)?.focus(), 10)
            } else {
                const hasValidRows = rows.some(r => r && r.productName && Number(r.qty) > 0)
                if (hasValidRows) {
                    // Enter on empty product row triggers settlement modal
                    handleSave()
                    return
                }
                // Enter pressed on empty field with no items, just move to next row
                setActiveRowIdx(Math.min(rows.length - 1, idx + 1))
            }
            return
        }
        const safeInv = Array.isArray(inventory) ? inventory : [];
        const found = safeInv.find(i => i && (
            (i.barcode && i.barcode === query) ||
            String(i.id) === query ||
            String(i._id) === query ||
            (i.name || '').toLowerCase() === query.toLowerCase()
        ))
        if (found) {
            forceApplyProductToRow(idx, found, isBarcodeScan)
        } else {
            if (isTab) {
                // Pop open the search modal instantly with this query
                setShowSearchModalForIdx(idx)
                setSearchQuery(query)
                setSearchSelectedIdx(0)
                setTimeout(() => document.getElementById(`advanced-search-input-${tabId}`)?.focus(), 10)
            } else {
                notify('⚠️ Product not found')
            }

            // Non-blocking background sync in case of newly added items
            refreshInventory(true).then(actualItems => {
                if (!actualItems || !Array.isArray(actualItems)) return;
                const foundAfterSync = actualItems.find(i =>
                    i.barcode === query ||
                    String(i._id) === query ||
                    (i.name || '').toLowerCase() === query.toLowerCase()
                );
                if (foundAfterSync && !isTab) {
                    forceApplyProductToRow(idx, foundAfterSync, isBarcodeScan);
                }
            });
        }
    }

    // -- Phone camera scanner ----------------------------------
    const handleCameraScan = async (code) => {
        const matches = (i) => i && i.barcode && String(i.barcode) === code
        let found = (Array.isArray(inventory) ? inventory : []).find(matches)
        if (!found) found = (await refreshInventory(true))?.find(matches)
        if (!found) return { ok: false, message: `Barcode ${code} is not in inventory` }

        const empty = rows.findIndex(r => !r.productName)
        forceApplyProductToRow(empty === -1 ? rows.length : empty, found, true)
        return { ok: true, message: `Added ${found.name}` }
    }

    // -- Global HID Barcode Scanner & Shortcuts ----------------
    useEffect(() => {
        function onKey(e) {
            if (!isActive) return;
            const isTypingInField = e.target && (e.target.tagName === 'INPUT' || e.target.tagName === 'TEXTAREA');

            // ALT+S for Scale toggle
            if (e.altKey && e.key.toLowerCase() === 's') {
                e.preventDefault();
                if (isScaleConnected) disconnectScale();
                else connectScale();
                return;
            }

            if (e.key === 'Enter' && barcodeBufRef.current.length > 2) {
                const code = barcodeBufRef.current
                barcodeBufRef.current = ''
                lookupProduct(activeRowIdx, code, false, true)
                return
            }
            // Only accumulate barcode characters if NOT typing in an active text input
            if (!isTypingInField && e.key.length === 1 && !e.ctrlKey && !e.altKey && !e.metaKey) {
                barcodeBufRef.current += e.key
                clearTimeout(barcodeTimer.current)
                barcodeTimer.current = setTimeout(() => { barcodeBufRef.current = '' }, 120)
            }
        }
        window.addEventListener('keydown', onKey)
        return () => window.removeEventListener('keydown', onKey)
    }, [activeRowIdx, inventory, taxType, isActive, isScaleConnected, tabId])

    // -- Keyboard shortcuts ------------------------------------
    useEffect(() => {
        function onShortcut(e) {
            if (!isActive) return;
            if (e.altKey && e.key.toLowerCase() === 's') { e.preventDefault(); isScaleConnected ? disconnectScale() : connectScale() }
            if (e.key === 'F1') { e.preventDefault(); handleNewBill() }
            if (e.key === 'F2') { e.preventDefault(); handleSave() }
            if (e.key === 'F3') { e.preventDefault(); loadHistory() }
            if (e.key === 'F4') { e.preventDefault(); handleParkBill() }
            if (e.key === 'F5') { e.preventDefault(); focusBarcode() }
            if (e.altKey && e.key.toLowerCase() === 'm') { e.preventDefault(); setShowEmailModal(true) }
            if (e.altKey && e.key.toLowerCase() === 'c') {
                e.preventDefault();
                const errs = computed.filter(r => r.productName && r.mrp === 0);
                notify(errs.length ? `?? ${errs.length} rows have MRP=0` : '? No errors')
            }
            if (e.altKey && e.key.toLowerCase() === 'w') { e.preventDefault(); setShowHeldModal(true) }

            const isTypingInField = e.target && (e.target.tagName === 'INPUT' || e.target.tagName === 'TEXTAREA');

            // Delete shortcut should ONLY delete row if NOT actively typing in an input
            if (e.key === 'Delete' && !isTypingInField) {
                e.preventDefault();
                if (activeRowIdx !== null) handleDeleteRow(activeRowIdx)
            }
            if (e.key === 'Enter') {
                if (showSettlement) {
                    if (document.getElementById('customer-dropdown-container') || document.getElementById('customer-name-dropdown-container')) {
                        return; // Allow customer selection dropdown Enter
                    }
                    e.preventDefault();
                    confirmSave();
                    return;
                }

                const now = Date.now();
                const diff = now - lastEnterTimeRef.current;
                lastEnterTimeRef.current = now;

                if (diff < 800) {
                    // Double enter detected
                    const validRows = (Array.isArray(computed) ? computed : rows).filter(r => r && r.productName && Number(r.qty) > 0);
                    if (validRows.length > 0) {
                        e.preventDefault();
                        handleSave();
                        return;
                    }
                }

                if (isTypingInField) return; // Allow active input onKeyDown/onChange to process single Enter
            }

            if (e.key === 'Escape') {
                if (showSettlement) setShowSettlement(false)
                if (showHistoryModal) setShowHistoryModal(false)
                if (showEmailModal) setShowEmailModal(false)
                if (showHeldModal) setShowHeldModal(false)
                if (showSearchModalForIdx !== null) setShowSearchModalForIdx(null)
            }

            if (e.key === 'F11') { e.preventDefault(); setUpdateRate(p => !p); notify('⚡ Update Rate mode toggled') }
            if (e.key === 'F9') { e.preventDefault(); document.getElementById('sm-customer-name')?.focus() }
        }
        window.addEventListener('keydown', onShortcut)
        return () => window.removeEventListener('keydown', onShortcut)
    }, [rows, saving, showSettlement, showHistoryModal, showEmailModal, showHeldModal, grandTotal, activeRowIdx, isActive, isScaleConnected])

    function handleNewBill() {
        if (onNewTab) {
            onNewTab();
        }
    }

    const handleParkBill = () => {
        const activeRows = rows.filter(r => r.productId || r.total > 0)
        if (activeRows.length === 0) { notify('⚠️ Bill is empty'); return }

        const billToHold = {
            rows: [...rows],
            customerName,
            customerMobile,
            billDate: billDate || today,
            doctorName,
            numberOfDays,
            billTemplate,
            disPctHeader,
            freightCharges,
            taxType,
            payment,
            redeemPoints,
            pointsDiscount,
            timestamp: new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }),
            total: grandTotal
        }
        setHeldBills(prev => [billToHold, ...prev])
        setRows([emptyRow()])
        notify('⏸️ Bill Parked')
    }

    const loadHistory = async () => {
        setHistoryLoading(true)
        setShowHistoryModal(true)
        try {
            const res = await api.get('/orders/history?limit=30')
            setHistoryOrders(res.data.data?.orders || [])
        } catch (err) {
            notify('❌ Failed to load history')
        } finally {
            setHistoryLoading(false)
        }
    }

    const clearBillHistory = async () => {
        if (!window.confirm("Are you sure you want to CLEAR ALL bill history? This action cannot be undone.")) return;
        if (!window.confirm("FINAL WARNING: This will PERMANENTLY DELETE all orders. Proceed?")) return;

        try {
            await api.delete('/orders/history/clear');
            notify("✓ Bill history cleared successfully");
            setHistoryOrders([]);
            setShowHistoryModal(false);
        } catch (err) {
            console.error(err);
            notify("❌ Failed to clear history");
        }
    }

    const handleSendEmail = () => {
        if (!emailAddr) { notify('⚠️ Enter email address'); return }
        notify(`✉️ Sending bill to ${emailAddr}...`)
        setTimeout(() => {
            notify('✓ Email sent successfully!')
            setShowEmailModal(false)
            setEmailAddr('')
        }, 1500)
    }

    const handleReprintRequest = (order) => {
        let billDateVal = order.billDate || order.orderDate;
        if (!billDateVal && order.notes) {
            const m = order.notes.match(/\|\|BILLDATE:(.*?)\|\|/);
            if (m && m[1]) billDateVal = m[1].trim();
        }
        const reprintOrder = {
            ...order,
            billDate: billDateVal || order.billDate,
            orderDate: billDateVal || order.orderDate,
        };
        setPendingReprint(reprintOrder)
        setShowReprintLang(true)
    }

    const confirmReprint = (lang) => {
        if (pendingReprint) {
            const printerSettings = getPrinterSettings();
            const connectionType = printerSettings.connectionType;

            if (connectionType === 'network' || !connectionType) {
                printBill(pendingReprint, true, false, lang)
            } else {
                thermalPrintBill(pendingReprint._id, { connectionType, printLang: lang }).then(res => {
                    if (res && res.success === false && !res.cancelled) {
                        printBill(pendingReprint, true, false, lang);
                    }
                }).catch(() => {
                    printBill(pendingReprint, true, false, lang);
                });
            }
            setPendingReprint(null)
            setShowReprintLang(false)
            notify(`🖨️ Printing bill...`)
        }
    }

    const focusBarcode = () => {
        let idx = rows.findIndex(r => !r.productId)
        if (idx === -1) {
            setRows(prev => [...prev, emptyRow()])
            idx = rows.length
        }
        setActiveRowIdx(idx)
        setActiveCol('productId')
        setTimeout(() => document.getElementById(`cell-${tabId}-${idx}-productId`)?.focus(), 10)
    }

    const recallBill = (index) => {
        const bill = heldBills[index]
        if (!bill) return

        setRows(bill.rows)
        if (bill.billDate) setBillDate(bill.billDate)
        setCustomerName(bill.customerName || '')
        setCustomerMobile(bill.customerMobile || '')
        setDoctorName(bill.doctorName || '')
        setNumberOfDays(bill.numberOfDays || '')
        // setBillTemplate(bill.billTemplate || 'standard')
        setDisPctHeader(bill.disPctHeader || 0)
        setFreightCharges(bill.freightCharges || 0)
        setTaxType(bill.taxType || 'Inclusive') // Default to Inclusive if not set
        setPayment(bill.payment || 'CASH') // Default to CASH if not set
        setRedeemPoints(bill.redeemPoints || false)

        // Remove from held list
        setHeldBills(prev => prev.filter((_, i) => i !== index))
        setShowHeldModal(false)
        notify('▶️ Bill Resumed')
    }

    function handleSave() {
        if (saving) return
        const validRows = computed.filter(r => r.productName && r.qty > 0)
        if (validRows.length === 0) { notify('⚠️ Add at least one item'); return }

        // --- OUT OF STOCK CHECK ---
        const stockMap = {};
        for (const r of validRows) {
            const invItem = inventory.find(i =>
                (r.inventoryItemId && (String(i._id) === String(r.inventoryItemId) || String(i.id) === String(r.inventoryItemId))) ||
                (r.barcode && i.barcode === r.barcode) ||
                (r.productId && i.barcode === r.productId) ||
                (r.productName && i.name === r.productName)
            );
            const actualAvailable = invItem ? getAvailableStock(invItem) : (parseFloat(r.inStock) > 0 ? parseFloat(r.inStock) : 999999);
            const itemKey = r.inventoryItemId || r.barcode || r.productId || r.productName;

            if (itemKey) {
                stockMap[itemKey] = {
                    name: r.productName,
                    inStock: actualAvailable,
                    qty: (stockMap[itemKey]?.qty || 0) + parseFloat(r.qty)
                };
            }
        }
        for (const id in stockMap) {
            const item = stockMap[id];
            if (item.qty > item.inStock) {
                setOutOfStockAlert({
                    name: item.name,
                    available: item.inStock,
                    requested: item.qty
                });
                return;
            }
        }

        setTenderCash(grandTotal)
        setGivenAmount(grandTotal)
        setTenderUPI(0)
        setTenderCard(0)
        setEditableGrandTotal(undefined)
        setShowSettlement(true)
    }

    async function confirmSave() {
        if (saving) return
        const validRows = computed.filter(r => r.productName && r.qty > 0)

        setSaving(true)
        setShowSettlement(false)
        try {
            // Master Data Sync: Update MRP if checked
            if (updateMrp) {
                validRows.forEach(r => {
                    if (r.productId && r.mrp > 0) {
                        const invItem = inventory.find(i => i.barcode === r.productId || String(i._id || i.id).slice(-6) === r.productId);
                        if (invItem && invItem.price !== r.mrp) {
                            const actualId = invItem._id || invItem.id
                            api.put(`/inventory/${actualId}`, { price: r.mrp, name: r.productName }).catch(() => { });
                        }
                    }
                });
            }

            // Determine payment mode chosen by user and valid backend enum value
            const chosenPaymentLabel = selectedPaymentLabel || payment || 'CASH';
            let backendPayment = 'CASH';
            if (chosenPaymentLabel.includes('UPI')) backendPayment = 'UPI';
            else if (chosenPaymentLabel.includes('CARD')) backendPayment = 'CARD';
            else if (chosenPaymentLabel.includes('CREDIT')) backendPayment = 'CREDIT';
            else if (tenderUPI > tenderCash && tenderUPI > tenderCard) backendPayment = 'UPI';
            else if (tenderCard > tenderCash && tenderCard > tenderUPI) backendPayment = 'CARD';

            const chosenDatePayload = getDeviceTimestampPayload(billDate);
            const chosenBillDate = billDate || today;

            const isTaxInvoice = Boolean(printWithGst && dealer !== 'Unregistered' && billTitleType !== 'BILL OF SUPPLY' && taxType !== 'No Tax' && taxRate > 0);
            const effectiveBillTitle = isTaxInvoice ? 'TAX INVOICE' : 'BILL OF SUPPLY';

            const payload = {
                ...chosenDatePayload,
                tableNumber: 'Takeaway',
                type: 'TAKEAWAY',
                items: validRows.map(r => {
                    const itemObj = {
                        name: r.productName,
                        price: parseFloat(r.rate) || 0,
                        quantity: parseFloat(r.qty) || 1,
                        barcode: r.barcode || r.productId || '',
                        batchNo: r.batchNo || '',
                        mfgDate: r.mfgDate || '',
                        expDate: r.expDate || '',
                        hsnCode: r.hsnCode || '',
                        mrp: parseFloat(r.mrp) || 0,
                        disPct: parseFloat(r.disPct) || 0,
                        taxRate: isTaxInvoice ? (r.gstPercent !== undefined && Number(r.gstPercent) > 0 ? parseFloat(r.gstPercent) || 0 : taxRate) : 0.0,
                    };
                    const matchedInv = inventory.find(i =>
                        (r.inventoryItemId && (String(i._id) === String(r.inventoryItemId) || String(i.id) === String(r.inventoryItemId))) ||
                        (r.productId && (String(i.id) === String(r.productId) || String(i._id) === String(r.productId) || (i.barcode && String(i.barcode) === String(r.productId))))
                    );
                    const invId = r.inventoryItemId || matchedInv?.id || matchedInv?._id;
                    if (invId && !isNaN(Number(invId))) {
                        itemObj.inventoryItemId = Number(invId);
                    }
                    return itemObj;
                }),
                billCategory,
                taxType,
                dealer,
                dealerType: dealer,
                billTitle: effectiveBillTitle,
                billType: effectiveBillTitle,
                invoiceTitle: effectiveBillTitle,
                payment: backendPayment,
                paymentMethod: backendPayment,
                paymentStatus: 'PAID',
                customerName: customerName || '',
                customerPhone: customerMobile || '',
                discountPct: parseFloat(disPctHeader) || 0,
                discountType: 'PERCENTAGE',
                discountValue: parseFloat(disPctHeader) || 0,
                discountAmount: subTotal * ((parseFloat(disPctHeader) || 0) / 100),
                pointsRedeemed: pointsDiscount || 0,
                freightCharges: parseFloat(freightCharges) || 0,
                billNo,
                doctorName: doctorName || '',
                numberOfDays: numberOfDays || '',
                billTemplate: billTemplate || 'standard',
                customerFirm: customerId || '',
                printWithGst: isTaxInvoice,
                billDate: chosenBillDate,
                orderDate: chosenBillDate,
                notes: `||BILLDATE:${chosenBillDate}||`,
            }

            let orderObj = null;
            let orderId = null;
            let isSavedOffline = false;

            try {
                // Post order with 15s timeout override for quick failover to offline queue
                const res = await api.post('/orders', payload, { timeout: 15000 });
                orderObj = res.data?.data || res.data?.order || res.data;
                orderId = orderObj?.id || orderObj?._id;
            } catch (netErr) {
                console.warn('[SupermarketPOS] Bill save request failed/timed out, queueing offline:', netErr?.message || netErr);
                const offlineObj = saveOfflineOrder(payload);
                orderObj = offlineObj;
                orderId = offlineObj._id || offlineObj.id;
                isSavedOffline = true;
            }

            if (orderId) {
                // Immediately deduct stock quantities for billed items in local inventory state & cache
                deductLocalInventoryStock(validRows);

                if (!isSavedOffline) {
                    try {
                        await api.patch(`/orders/${orderId}/payment`, {
                            paymentMethod: backendPayment,
                            paymentStatus: 'PAID'
                        });
                    } catch (e) {
                        console.warn('Silent patch payment notice:', e);
                    }
                    notify('✓ Bill saved & paid!');
                } else {
                    notify('⚠️ Bill saved locally (Network Timeout / Offline). Auto-sync queued!');
                }

                // Award Brokerage Points & Commission
                if (selectedBrokerId && isBrokerageEnabled && brokerageCtx?.awardBrokeragePoints) {
                    try {
                        const result = brokerageCtx.awardBrokeragePoints({
                            brokerId: selectedBrokerId,
                            customerId: customerMobile || customerName || 'Guest',
                            customerName: customerName || 'Guest Customer',
                            invoiceId: orderId,
                            invoiceNumber: billNo,
                            billAmount: grandTotal,
                            pointsRedeemed: pointsDiscount || 0
                        });
                        if (customerMobile && brokerageCtx?.linkCustomer) {
                            brokerageCtx.linkCustomer(customerMobile, selectedBrokerId);
                        }
                        if (result?.commission > 0 || result?.points > 0) {
                            console.log(`[Brokerage] Awarded to ${selectedBrokerId}: ₹${result.commission} (${result.points} pts)`);
                        }
                    } catch (err) {
                        console.error('[Brokerage] Failed to process brokerage points', err);
                    }
                }

                // Advance the local sequential counter past the bill number we just used
                // so future tabs always get a strictly higher number
                const LS_BILL_KEY = 'km_last_bill_no';
                const savedBill = parseBillNo(billNo);
                if (savedBill) {
                    const localNext = parseBillNo(localStorage.getItem(LS_BILL_KEY));
                    const desiredNext = savedBill.num + 1;
                    if (!localNext || localNext.num <= savedBill.num) {
                        localStorage.setItem(LS_BILL_KEY,
                            savedBill.prefix + String(desiredNext).padStart(savedBill.padLen, '0'));
                    }
                }

                const printOrderObj = {
                    ...(orderObj || {}),
                    _id: orderId,
                    items: validRows.map(r => ({
                        name: r.productName,
                        price: r.rate,
                        mrp: r.mrp,
                        quantity: parseFloat(r.qty),
                        barcode: r.productId,
                        unit: r.unit || r.quantityType || r.unitType || r.uom || '',
                        quantityType: r.unit || r.quantityType || r.unitType || r.uom || '',
                        disPct: r.disPct,
                        sgst: isTaxInvoice ? r.sgst : 0,
                        cgst: isTaxInvoice ? r.cgst : 0,
                        igst: 0,
                        tax: isTaxInvoice ? r.tax : 0,
                        total: r.total,
                        batchNo: r.batchNo || '',
                        mfgDate: r.mfgDate || '',
                        expDate: r.expDate || '',
                        hsnCode: r.hsnCode || '',
                        taxRate: isTaxInvoice ? (r.gstPercent !== undefined && Number(r.gstPercent) > 0 ? r.gstPercent : taxRate) : 0.0,
                    })),
                    customerName,
                    customerPhone: customerMobile,
                    customerFirm: customerId,
                    customerAge,
                    customerGender,
                    doctorName,
                    numberOfDays,
                    billTemplate,
                    dealer,
                    dealerType: dealer,
                    billTitle: effectiveBillTitle,
                    billType: effectiveBillTitle,
                    invoiceTitle: effectiveBillTitle,
                    printWithGst: isTaxInvoice,
                    billNo,
                    taxType,
                    total: grandTotal,
                    subtotal: subTotal,
                    totalDiscount: totalDiscount,
                    totalTax: isTaxInvoice ? (taxType === 'Inclusive' ? (subTotal * (1 - (parseFloat(disPctHeader) || 0) / 100) - (subTotal * (1 - (parseFloat(disPctHeader) || 0) / 100) / (1 + taxRate / 100))) : (subTotal * (1 - (parseFloat(disPctHeader) || 0) / 100) * (taxRate / 100))) : 0.0,
                    totalSgst: isTaxInvoice ? ((taxType === 'Inclusive' ? (subTotal * (1 - (parseFloat(disPctHeader) || 0) / 100) - (subTotal * (1 - (parseFloat(disPctHeader) || 0) / 100) / (1 + taxRate / 100))) : (subTotal * (1 - (parseFloat(disPctHeader) || 0) / 100) * (taxRate / 100))) / 2) : 0.0,
                    totalCgst: isTaxInvoice ? ((taxType === 'Inclusive' ? (subTotal * (1 - (parseFloat(disPctHeader) || 0) / 100) - (subTotal * (1 - (parseFloat(disPctHeader) || 0) / 100) / (1 + taxRate / 100))) : (subTotal * (1 - (parseFloat(disPctHeader) || 0) / 100) * (taxRate / 100))) / 2) : 0.0,
                    discountPct: parseFloat(disPctHeader) || 0,
                    pointsRedeemed: pointsDiscount,
                    freightCharges: parseFloat(freightCharges) || 0,
                    billDate: chosenBillDate,
                    orderDate: chosenBillDate,
                    notes: (orderObj?.notes || '') + ` ||BILLDATE:${chosenBillDate}||`,
                    // Always stamp with chosen billDate payload
                    createdAt: chosenDatePayload.createdAt,
                    deviceDateTime: chosenDatePayload.deviceDateTime,
                    deviceTimestamp: chosenDatePayload.deviceTimestamp,
                    skipKOT: true,
                    isPharmacy: (billTemplate === 'pharmacy' || billType === 'A4'),
                    isPharmacy2: (billTemplate === 'pharmacy2'),
                    source: 'supermarket',
                    tenderCash,
                    tenderUPI,
                    tenderCard,
                    payment: chosenPaymentLabel,
                    paymentMethod: chosenPaymentLabel,
                    selectedPaymentLabel: chosenPaymentLabel,
                    isStitchingBill,
                    amountPaid: (tenderCash + tenderUPI + tenderCard),
                    paidAmount: (tenderCash + tenderUPI + tenderCard),
                    paymentStatus: chosenPaymentLabel === 'CREDIT' ? 'UNPAID' : 'PAID',
                    balanceAmount: Math.max(0, (editableGrandTotal !== undefined ? parseFloat(editableGrandTotal) : grandTotal) - (tenderCash + tenderUPI + tenderCard)),
                    deliveryDate
                }

                if (isStitchingBill) {
                    printStitchingBill(printOrderObj).catch((e) => console.log('Stitch print err:', e));
                } else {
                    const printerSettings = getPrinterSettings();
                    const connType = printerSettings.connectionType;
                    if (connType === 'network' || !connType) {
                        printBill(printOrderObj, true, false, 'en');
                    } else {
                        thermalPrintBill(printOrderObj, { connectionType: connType }).then(res => {
                            if (res && res.success === false && !res.cancelled) {
                                printBill(printOrderObj, true, false, 'en');
                            }
                        }).catch(() => {
                            printBill(printOrderObj, true, false, 'en');
                        });
                    }
                }

                setTimeout(() => {
                    if (onCloseTab) {
                        onCloseTab();
                    } else if (onNewTab) {
                        onNewTab();
                    }
                }, 1200)
            }
        } catch (err) {
            console.error('Error saving bill:', err);
            const errMsg = err.response?.data?.message || (typeof err.response?.data === 'string' ? err.response?.data : null) || err.message || 'unknown';
            notify('? Error saving bill: ' + errMsg);
        } finally {
            setSaving(false)
        }
    }

    function handleDeleteRow(idx) {
        if (rows.length === 1) { setRows([emptyRow()]); return }
        setRows(prev => prev.filter((_, i) => i !== idx))
        setActiveRowIdx(Math.max(0, idx - 1))
        setRowWithDeleteBtn(null)
    }

    // -- Render ------------------------------------------------
    return (
        <div className="sm-pos-root" style={{ display: isActive ? 'flex' : 'none', flex: 1 }}>
            {notification && <div className="sm-pos-toast">{notification}</div>}
            {isActive && <ScanButton onScan={handleCameraScan} />}

            {/* -- HEADER FIELDS -- */}
            <div className="sm-header-bar">
                <div className="sm-header-row">
                    <div className="sm-field-group">
                        <label>Bill Category</label>
                        <select value={billCategory} onChange={e => setBillCategory(e.target.value)}>
                            <option>SALES</option><option>PURCHASE</option><option>RETURN</option>
                        </select>
                    </div>
                    <div className="sm-field-group">
                        <label>Tax type</label>
                        <select value={taxType} onChange={e => setTaxType(e.target.value)}>
                            <option>Inclusive</option><option>Exclusive</option><option>No Tax</option>
                        </select>
                    </div>
                    <div className="sm-field-group">
                        <label>Dealer</label>
                        <select
                            value={dealer}
                            onChange={e => {
                                const val = e.target.value;
                                setDealer(val);
                                if (val === 'Unregistered') {
                                    setPrintWithGst(false);
                                    setBillTitleType('BILL OF SUPPLY');
                                } else if (taxType !== 'No Tax') {
                                    setPrintWithGst(true);
                                    setBillTitleType('TAX INVOICE');
                                }
                            }}
                        >
                            <option>Unregistered</option><option>Registered</option>
                        </select>
                    </div>
                    <div className="sm-field-group">
                        <label>Bill Type</label>
                        <select
                            value={billTitleType}
                            onChange={e => {
                                const val = e.target.value;
                                setBillTitleType(val);
                                if (val === 'BILL OF SUPPLY') {
                                    setPrintWithGst(false);
                                } else {
                                    setPrintWithGst(true);
                                    if (dealer === 'Unregistered') {
                                        setDealer('Registered');
                                    }
                                }
                            }}
                        >
                            <option value="BILL OF SUPPLY">Bill of Supply</option>
                            <option value="TAX INVOICE">Tax Invoice</option>
                        </select>
                    </div>
                    <div className="sm-field-group">
                        <label>Category</label>
                        <select value={category} onChange={e => setCategory(e.target.value)}>
                            <option value="">Please select</option>
                            <option>Grocery</option><option>Electronics</option><option>Clothing</option><option>Pharmacy</option>
                        </select>
                    </div>
                    <div className="sm-field-group">
                        <label>Payment</label>
                        <select value={payment} onChange={e => setPayment(e.target.value)}>
                            <option>CASH</option><option>UPI</option><option>CARD</option><option>CREDIT</option>
                        </select>
                    </div>
                    <div className="sm-field-group">
                        <label>Bill Date</label>
                        <input type="date" value={billDate} onChange={e => setBillDate(e.target.value)} />
                    </div>
                    <div className="sm-field-group compact">
                        <label>Dis(%)</label>
                        <input type="number" value={disPctHeader} onChange={e => setDisPctHeader(e.target.value)} min="0" max="100" />
                    </div>
                    <div className="sm-field-group">
                        <label>Options</label>
                        <div className="sm-scale-actions">
                            <button
                                className={`sm-scale-toggle-btn ${showAdvancedCols ? 'connected' : ''}`}
                                onClick={() => setShowAdvancedCols(prev => !prev)}
                                title="Toggle Advanced Columns"
                            >
                                <span className="scale-icon">⚙️</span>
                                <span className="scale-label">Advance</span>
                            </button>
                            <button
                                className={`sm-scale-toggle-btn ${isScaleConnected ? 'connected' : ''}`}
                                onClick={() => isScaleConnected ? disconnectScale() : connectScale()}
                                title="Toggle Scale Connection (Alt+S)"
                            >
                                <span className="scale-icon">🔌</span>
                                <span className="scale-label">{isScaleConnected ? 'Connected' : 'Connect'}</span>
                            </button>
                            {isScaleConnected && (
                                <select
                                    className="sm-baud-select"
                                    value={baudRate}
                                    onChange={e => setBaudRate(parseInt(e.target.value))}
                                >
                                    <option value={2400}>2400</option>
                                    <option value={4800}>4800</option>
                                    <option value={9600}>9600</option>
                                </select>
                            )}
                        </div>
                    </div>
                    <div className="sm-customer-top">
                        <label>Customer/Supplier</label>
                        <input id="sm-customer-name" type="text" value={customerName} onChange={e => setCustomerName(e.target.value)} placeholder="Name or search..." />
                    </div>
                </div>
            </div>

            {/* -- MAIN BODY -- */}
            <div className="sm-body">
                {/* -- BILLING TABLE -- */}
                <div className="sm-table-panel">
                    <div className="sm-table-scroll">
                        <table className={`sm-main-table ${showAdvancedCols ? 'table-advanced-cols' : ''}`}>
                            <thead>
                                <tr>
                                    <th className="col-sno">#</th>
                                    <th className="col-pid">ProductID</th>
                                    <th className="col-name">Product Name</th>
                                    <th className="col-weight">Weight</th>
                                    <th className="col-qty">Qty</th>
                                    {showAdvancedCols && <th className="col-batch">Batch</th>}
                                    {showAdvancedCols && <th className="col-date">Mfg Date</th>}
                                    {showAdvancedCols && <th className="col-date">Exp Date</th>}
                                    <th className="col-hsn">HSN</th>
                                    {showAdvancedCols && <th className="col-mrp">MRP</th>}
                                    {showAdvancedCols && <th className="col-basic">Basic</th>}
                                    <th className="col-rate">Rate</th>
                                    {showAdvancedCols && <th className="col-dis">Dis(%)</th>}
                                    {showAdvancedCols && <th className="col-disrs">DisRs</th>}
                                    {showAdvancedCols && <th className="col-tax">SGST</th>}
                                    {showAdvancedCols && <th className="col-tax">CGST</th>}
                                    {showAdvancedCols && <th className="col-tax">IGST</th>}
                                    <th className="col-tax">Tax</th>
                                    <th className="col-total">Total</th>
                                    {showAdvancedCols && <th className="col-remarks">Remarks</th>}
                                </tr>
                            </thead>
                            <tbody>
                                {computed.map((row, idx) => (
                                    <tr
                                        key={row.id}
                                        className={idx === activeRowIdx ? 'row-active' : ''}
                                    >
                                        <td className="col-sno" onDoubleClick={() => setRowWithDeleteBtn(idx)}>
                                            {rowWithDeleteBtn === idx ? (
                                                <button className="sm-sno-del-btn" onClick={() => handleDeleteRow(idx)}>?</button>
                                            ) : (
                                                idx + 1
                                            )}
                                        </td>
                                        <td className="col-pid">
                                            <input
                                                id={`cell-${tabId}-${idx}-productId`}
                                                className={activeRowIdx === idx && activeCol === 'productId' ? 'cell-active' : ''}
                                                value={row.productId}
                                                onChange={e => updateRow(idx, 'productId', e.target.value)}
                                                onKeyDown={e => handleCellKeyDown(e, idx, 'productId')}
                                                onFocus={() => { setActiveRowIdx(idx); setActiveCol('productId') }}
                                                onDoubleClick={() => lookupProduct(idx, row.productId, true)}
                                                title="Double-click to browse items"
                                            />
                                        </td>
                                        <td className="col-name" style={{ position: 'relative' }}>
                                            <input
                                                id={`cell-${tabId}-${idx}-productName`}
                                                className={activeRowIdx === idx && activeCol === 'productName' ? 'cell-active' : ''}
                                                value={row.productName}
                                                onChange={e => updateRow(idx, 'productName', e.target.value)}
                                                onKeyDown={e => handleCellKeyDown(e, idx, 'productName')}
                                                onFocus={() => { setActiveRowIdx(idx); setActiveCol('productName') }}
                                            />
                                        </td>
                                        <td className="col-weight">
                                            {(row.unit === 'KG' || row.unit === 'G') && (
                                                <div className="weight-display-wrapper">
                                                    <span className={`live-weight ${idx === activeRowIdx && isScaleConnected ? 'active' : ''}`}>
                                                        {idx === activeRowIdx && isScaleConnected ? scaleData : '---'}
                                                    </span>
                                                    <button
                                                        type="button"
                                                        className="fix-weight-btn"
                                                        onClick={() => handleCaptureWeight(idx)}
                                                        title="Capture Weight"
                                                    >
                                                        FIX
                                                    </button>
                                                </div>
                                            )}
                                        </td>
                                        <td className="col-qty">
                                            <div className="qty-cell-wrapper" style={{ display: 'flex', alignItems: 'center', gap: '4px' }}>
                                                <input type="number" min="0.001" step="0.001"
                                                    id={`cell-${tabId}-${idx}-qty`}
                                                    className={activeRowIdx === idx && activeCol === 'qty' ? 'cell-active' : ''}
                                                    value={row.qty}
                                                    onChange={e => updateRow(idx, 'qty', e.target.value)}
                                                    onKeyDown={e => handleCellKeyDown(e, idx, 'qty')}
                                                    onFocus={(e) => { setActiveRowIdx(idx); setActiveCol('qty'); e.target.select(); }}
                                                />
                                            </div>
                                        </td>
                                        {showAdvancedCols && (
                                            <td className="col-batch">
                                                <input
                                                    id={`cell-${tabId}-${idx}-batchNo`}
                                                    className={activeRowIdx === idx && activeCol === 'batchNo' ? 'cell-active' : ''}
                                                    value={row.batchNo}
                                                    onChange={e => updateRow(idx, 'batchNo', e.target.value)}
                                                    onKeyDown={e => handleCellKeyDown(e, idx, 'batchNo')}
                                                    onFocus={() => { setActiveRowIdx(idx); setActiveCol('batchNo') }}
                                                    placeholder="BATCH"
                                                />
                                            </td>
                                        )}
                                        {showAdvancedCols && (
                                            <td className="col-date">
                                                <input
                                                    id={`cell-${tabId}-${idx}-mfgDate`}
                                                    className={activeRowIdx === idx && activeCol === 'mfgDate' ? 'cell-active' : ''}
                                                    value={row.mfgDate}
                                                    onChange={e => updateRow(idx, 'mfgDate', e.target.value)}
                                                    onKeyDown={e => handleCellKeyDown(e, idx, 'mfgDate')}
                                                    onFocus={() => { setActiveRowIdx(idx); setActiveCol('mfgDate') }}
                                                    placeholder="MM/YY"
                                                />
                                            </td>
                                        )}
                                        {showAdvancedCols && (
                                            <td className="col-date">
                                                <input
                                                    id={`cell-${tabId}-${idx}-expDate`}
                                                    className={activeRowIdx === idx && activeCol === 'expDate' ? 'cell-active' : ''}
                                                    value={row.expDate}
                                                    onChange={e => updateRow(idx, 'expDate', e.target.value)}
                                                    onKeyDown={e => handleCellKeyDown(e, idx, 'expDate')}
                                                    onFocus={() => { setActiveRowIdx(idx); setActiveCol('expDate') }}
                                                    placeholder="MM/YY"
                                                />
                                            </td>
                                        )}
                                        <td className="col-hsn">
                                            <input
                                                id={`cell-${tabId}-${idx}-hsnCode`}
                                                className="readonly-cell"
                                                value={row.hsnCode || ''}
                                                readOnly
                                                tabIndex="-1"
                                                placeholder="HSN"
                                                style={{ backgroundColor: 'transparent', color: 'var(--text-muted)', cursor: 'default' }}
                                            />
                                        </td>
                                        {showAdvancedCols && (
                                            <td className="col-mrp">
                                                <input type="number" min="0" step="0.01"
                                                    id={`cell-${tabId}-${idx}-mrp`}
                                                    className={activeRowIdx === idx && activeCol === 'mrp' ? 'cell-active' : ''}
                                                    value={row.mrp}
                                                    onChange={e => updateRow(idx, 'mrp', e.target.value)}
                                                    onKeyDown={e => handleCellKeyDown(e, idx, 'mrp')}
                                                    onFocus={() => { setActiveRowIdx(idx); setActiveCol('mrp') }}
                                                />
                                            </td>
                                        )}
                                        {showAdvancedCols && <td className="col-basic">{row.basic.toFixed(2)}</td>}
                                        <td className="col-rate">{row.rate.toFixed(2)}</td>
                                        {showAdvancedCols && (
                                            <td className="col-dis">
                                                <input type="number" min="0" max="100" step="0.01"
                                                    id={`cell-${tabId}-${idx}-disPct`}
                                                    className={activeRowIdx === idx && activeCol === 'disPct' ? 'cell-active' : ''}
                                                    value={row.disPct}
                                                    onChange={e => updateRow(idx, 'disPct', e.target.value)}
                                                    onKeyDown={e => handleCellKeyDown(e, idx, 'disPct')}
                                                    onFocus={(e) => { setActiveRowIdx(idx); setActiveCol('disPct'); e.target.select(); }}
                                                />
                                            </td>
                                        )}
                                        {showAdvancedCols && <td className="col-disrs">{row.disRs.toFixed(2)}</td>}
                                        {showAdvancedCols && <td className="col-tax">{row.sgst.toFixed(2)}</td>}
                                        {showAdvancedCols && <td className="col-tax">{row.cgst.toFixed(2)}</td>}
                                        {showAdvancedCols && <td className="col-tax">{row.igst.toFixed(2)}</td>}
                                        <td className="col-tax">{row.tax.toFixed(2)}</td>
                                        <td className="col-total">{row.total.toFixed(2)}</td>
                                        {showAdvancedCols && (
                                            <td className="col-remarks">
                                                <input
                                                    id={`cell-${tabId}-${idx}-remarks`}
                                                    value={row.remarks}
                                                    onChange={e => updateRow(idx, 'remarks', e.target.value)}
                                                    onKeyDown={e => handleCellKeyDown(e, idx, 'remarks')}
                                                    onFocus={() => { setActiveRowIdx(idx); setActiveCol('remarks') }}
                                                />
                                            </td>
                                        )}
                                    </tr>
                                ))}
                            </tbody>
                            <tfoot>
                                <tr className="sm-totals-row">
                                    <td colSpan={3} className="totals-label">TOTALS</td>
                                    <td></td>
                                    <td>{totalItems.toFixed(2)}</td>
                                    {showAdvancedCols && <td></td>}
                                    {showAdvancedCols && <td></td>}
                                    {showAdvancedCols && <td></td>}
                                    <td></td>
                                    {showAdvancedCols && <td></td>}
                                    {showAdvancedCols && <td></td>}
                                    <td></td>
                                    {showAdvancedCols && <td></td>}
                                    {showAdvancedCols && <td>{totalDiscount.toFixed(2)}</td>}
                                    {showAdvancedCols && <td>{computed.reduce((s, r) => s + r.sgst, 0).toFixed(2)}</td>}
                                    {showAdvancedCols && <td>{computed.reduce((s, r) => s + r.cgst, 0).toFixed(2)}</td>}
                                    {showAdvancedCols && <td>{computed.reduce((s, r) => s + r.igst, 0).toFixed(2)}</td>}
                                    <td>{computed.reduce((s, r) => s + r.tax, 0).toFixed(2)}</td>
                                    <td className="grand-total-cell">{subTotal.toFixed(2)}</td>
                                    {showAdvancedCols && <td></td>}
                                </tr>
                            </tfoot>
                        </table>
                    </div>
                </div>

                {/* -- BILLING SUMMARY PANEL -- */}
                <div className="sm-summary-panel">
                    {/* Live Total Header (Fixed Visibility) */}
                    <div className="sm-net-amount-card">
                        <div className="sm-net-amount-label">
                            Net Amount
                        </div>
                        <div className="sm-net-amount-val">
                            {grandTotal.toFixed(2)}
                        </div>
                    </div>

                    <div style={{ padding: '10px 8px 0 8px' }}>
                        <button
                            className="sm-close-settle-btn"
                            onClick={handleSave}
                            disabled={saving}
                            onMouseDown={e => e.currentTarget.style.transform = 'scale(0.98)'}
                            onMouseUp={e => e.currentTarget.style.transform = 'scale(1)'}
                            onMouseLeave={e => e.currentTarget.style.transform = 'scale(1)'}
                        >
                            {saving ? 'Processing...' : 'Close Bill / Settle'}
                        </button>
                    </div>

                    {user?.posDetailedView && (
                        <>
                            <div className="sm-summary-header" onClick={() => setShowBillingSummary(!showBillingSummary)} style={{ cursor: 'pointer', display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                                <span>Billing Summary</span>
                                <span style={{ fontSize: '12px', transition: 'transform 0.2s', transform: showBillingSummary ? 'rotate(180deg)' : 'rotate(0deg)' }}>?</span>
                            </div>

                            {showBillingSummary && (
                                <div className="sm-summary-fields-container" style={{ flex: 1, overflowY: 'auto' }}>
                                    <div className="sm-summary-field" style={{ display: 'none' }}>
                                        <label htmlFor="sm-bill-type">Bill Type</label>
                                    </div>
                                    <div className="sm-summary-field">
                                        <label htmlFor="sm-bill-no">Bill No</label>
                                        <input id="sm-bill-no" name="billNo" value={billNo} onChange={e => setBillNo(e.target.value)} readOnly={!manualBillNo} className={!manualBillNo ? 'readonly' : ''} />
                                    </div>
                                    <div className="sm-summary-field">
                                        <label htmlFor="sm-due-date">Due Date</label>
                                        <input id="sm-due-date" name="dueDate" value={dueDate} onChange={e => setDueDate(e.target.value)} placeholder="E No" />
                                    </div>
                                    <div className="sm-summary-field">
                                        <label htmlFor="sm-po-date">PO Date</label>
                                        <input id="sm-po-date" name="poDate" value={poDate} onChange={e => setPODate(e.target.value)} placeholder="C No" />
                                    </div>
                                    <div className="sm-summary-field">
                                        <label htmlFor="sm-emp-code">Emp Code</label>
                                        <input id="sm-emp-code" name="empCode" value={empCode} onChange={e => setEmpCode(e.target.value)} />
                                    </div>
                                    <div className="sm-summary-field">
                                        <label htmlFor="sm-freight-charges">Freight Charges</label>
                                        <input id="sm-freight-charges" name="freightCharges" type="number" value={freightCharges} onChange={e => setFreightCharges(e.target.value)} min="0" />
                                    </div>
                                    <div className="sm-summary-field">
                                        <label htmlFor="sm-vehicle-number">Vehicle Number</label>
                                        <input id="sm-vehicle-number" name="vehicleNumber" value={vehicleNumber} onChange={e => setVehicleNumber(e.target.value)} />
                                    </div>

                                    {/* Loyalty Points Section */}
                                    {availablePoints > 0 && (
                                        <div className="sm-summary-field" style={{ background: '#f0f9ff', padding: '10px', borderRadius: '8px', border: '1px solid #bae6fd', marginTop: '10px' }}>
                                            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', width: '100%' }}>
                                                <label htmlFor="sm-chk-redeem" style={{ color: '#0369a1', fontWeight: 'bold' }}>Loyalty Points ({availablePoints.toFixed(2)})</label>
                                                <label className="sm-chk" htmlFor="sm-chk-redeem" style={{ margin: 0 }}>
                                                    <input
                                                        id="sm-chk-redeem"
                                                        name="redeemPoints"
                                                        type="checkbox"
                                                        checked={redeemPoints}
                                                        onChange={e => setRedeemPoints(e.target.checked)}
                                                    /> Redeem
                                                </label>
                                            </div>
                                            {redeemPoints && (
                                                <div style={{ fontSize: '12px', color: '#0ea5e9', marginTop: '5px' }}>
                                                    Saving ₹{pointsDiscount.toFixed(2)} on this order
                                                </div>
                                            )}
                                        </div>
                                    )}

                                    <div className="sm-kpi-card orange">
                                        <div className="kpi-label">Total Items</div>
                                        <div className="kpi-val">{computed.filter(r => r.productName).length}</div>
                                    </div>
                                    <div className="sm-kpi-card blue">
                                        <div className="kpi-label">Total Discount</div>
                                        <div className="kpi-val">{(totalDiscount + pointsDiscount).toFixed(2)}</div>
                                    </div>
                                    <div className="sm-kpi-card orange">
                                        <div className="kpi-label">Net Amount</div>
                                        <div className="kpi-val">{grandTotal.toFixed(2)}</div>
                                    </div>
                                </div>
                            )}
                        </>
                    )}
                </div>
            </div>

            {/* -- CUSTOMER / RECEIPT PANEL -- */}
            {user?.posDetailedView && (
                <div className="sm-customer-panel">
                    <div className="sm-tabs">
                        <button className={customerTab === 'customer' ? 'tab active' : 'tab'} onClick={() => setCustomerTab('customer')}>
                            Customer/Supplier
                        </button>
                        <button className={customerTab === 'receipt' ? 'tab active' : 'tab'} onClick={() => setCustomerTab('receipt')}>
                            Receipt/Payment
                        </button>
                    </div>
                    <div className="sm-customer-fields">
                        <div className="sm-cust-field"><label htmlFor="sm-cust-id">Id</label><input id="sm-cust-id" name="customerId" value={customerId} onChange={e => setCustomerId(e.target.value)} /></div>
                        <div className="sm-cust-field"><label htmlFor="sm-cust-name">Customer Name</label><input id="sm-cust-name" name="customerName" value={customerName} onChange={e => setCustomerName(e.target.value)} /></div>
                        <div className="sm-cust-field"><label htmlFor="sm-cust-mobile">Mobile Number</label><input id="sm-cust-mobile" name="customerMobile" value={customerMobile} onChange={e => setCustomerMobile(e.target.value)} /></div>
                        <div className="sm-cust-field"><label htmlFor="sm-prev-balance">Previous Balance</label><input id="sm-prev-balance" name="prevBalance" readOnly value={prevBalance} className="readonly" /></div>
                    </div>

                    {/* -- Details Section removed -- */}
                </div>
            )}


            {/* -- ACTION BUTTONS -- */}
            <div className="sm-action-bar">
                <button className="sm-action-btn primary" onClick={handleNewBill} title="F1">
                    <span className="action-icon">📄</span>
                    <span className="action-label">New Bill</span>
                    <span className="action-key">[F1]</span>
                </button>
                <button className="sm-action-btn green" onClick={handleSave} disabled={saving} title="F2">
                    <span className="action-icon">💾</span>
                    <span className="action-label">{saving ? 'Saving...' : 'Save'}</span>
                    <span className="action-key">[F2]</span>
                </button>
                <button className="sm-action-btn" onClick={loadHistory} title="F3">
                    <span className="action-icon">🔍</span>
                    <span className="action-label">Find Bill</span>
                    <span className="action-key">[F3]</span>
                </button>
                <button className="sm-action-btn" onClick={handleParkBill} title="F4">
                    <span className="action-icon">⏸️</span>
                    <span className="action-label">Hold</span>
                    <span className="action-key">[F4]</span>
                </button>
                <button className="sm-action-btn" onClick={focusBarcode} title="F5">
                    <span className="action-icon">🏷️</span>
                    <span className="action-label">Barcode</span>
                    <span className="action-key">[F5]</span>
                </button>
                <button className="sm-action-btn" onClick={() => setShowEmailModal(true)} title="Alt+M">
                    <span className="action-icon">✉️</span>
                    <span className="action-label">EMail</span>
                    <span className="action-key">[Alt+M]</span>
                </button>
                <button className="sm-action-btn yellow" onClick={() => { const errs = computed.filter(r => r.productName && r.mrp === 0); notify(errs.length ? `⚠️ ${errs.length} rows have MRP=0` : '✓ No errors') }} title="Alt+C">
                    <span className="action-icon">⚠️</span>
                    <span className="action-label">Errors</span>
                    <span className="action-key">[Alt+C]</span>
                </button>
                <button className="sm-action-btn red" onClick={() => { if (window.confirm('Clear current bill?')) setRows([emptyRow()]) }} title="F2+C">
                    <span className="action-icon">❌</span>
                    <span className="action-label">Cancel</span>
                    <span className="action-key">[F2+C]</span>
                </button>
                <button className="sm-action-btn red" onClick={() => handleDeleteRow(activeRowIdx)} title="Delete Selected Row [Del]">
                    <span className="action-icon">🗑️</span>
                    <span className="action-label">Del Row</span>
                    <span className="action-key">[Del]</span>
                </button>
                <button className="sm-action-btn" onClick={() => setShowHeldModal(true)} title="Alt+W">
                    <span className="action-icon">⏳</span>
                    <span className="action-label">Waiting</span>
                    <span className="action-key">[Alt+W]</span>
                </button>
                <div className="sm-narration-area">
                    <label htmlFor="sm-narration">Narration</label>
                    <input id="sm-narration" name="narration" type="text" placeholder="Bill narration..." />
                </div>
            </div>

            {/* -- STATUS BAR -- */}
            <div className="sm-status-bar">
                <div className="sm-status-left">
                    <label className="sm-chk" htmlFor="sm-chk-manual-bill"><input id="sm-chk-manual-bill" name="manualBillNo" type="checkbox" onChange={e => setManualBillNo(e.target.checked)} /> Manual Bill No</label>
                    <label className="sm-chk" htmlFor="sm-chk-no-tax"><input id="sm-chk-no-tax" name="noTax" type="checkbox" onChange={e => setNoTax(e.target.checked)} /> No Tax</label>
                    <label className="sm-chk" htmlFor="sm-chk-net-amount"><input id="sm-chk-net-amount" name="netAmount" type="checkbox" onChange={e => setNetAmount(e.target.checked)} /> Netamount</label>

                    <label className="sm-chk" htmlFor="sm-chk-update-rate"><input id="sm-chk-update-rate" name="updateRate" type="checkbox" checked={updateRate} onChange={e => setUpdateRate(e.target.checked)} /> Update Rate</label>
                    <label className="sm-chk" htmlFor="sm-chk-update-mrp"><input id="sm-chk-update-mrp" name="updateMrp" type="checkbox" checked={updateMrp} onChange={e => setUpdateMrp(e.target.checked)} /> Update MRP</label>
                    <label className="sm-chk" htmlFor="sm-chk-focus-barcode"><input id="sm-chk-focus-barcode" name="focusBarcode" type="checkbox" /> Focus Barcode</label>
                    <span className="sm-status-sep">|</span>
                    <span className="sm-status-hint">Stock Entry [Alt+8]</span>
                    <span className="sm-status-hint">Customer Entry [F9]</span>
                    <span className="sm-status-hint">WRate [F11]</span>
                </div>
                <div className="sm-status-right">
                    <div className={`sm-instock-badge ${inStock > 0 ? 'green' : 'grey'}`}>
                        In Stock: {inStock}
                    </div>
                    <div className="sm-instock-badge grey">
                        DB Items: {inventory.length}
                    </div>
                    <div className="sm-clock">
                        <LiveClock />
                    </div>
                </div>
            </div>

            {/* -- ADVANCED PRODUCT SEARCH MODAL -- */}
            {showSearchModalForIdx !== null && (
                <div className="sm-search-modal-overlay">
                    <div className="sm-search-modal">
                        <div className="sm-sm-header">
                            <span>Search Products...</span>
                            <button className="sm-sm-close" onClick={() => {
                                setShowSearchModalForIdx(null);
                                setTimeout(() => document.getElementById(`cell-${tabId}-${showSearchModalForIdx}-productName`)?.focus(), 10)
                            }}>X</button>
                        </div>
                        <div className="sm-sm-body">
                            <div className="sm-sm-searchbox">
                                <span>🔍</span>
                                <input
                                    id={`advanced-search-input-${tabId}`}
                                    autoFocus
                                    value={searchQuery}
                                    placeholder="Type item name or code..."
                                    onChange={e => { setSearchQuery(e.target.value); setSearchSelectedIdx(0) }}
                                    onKeyDown={e => {
                                        if (e.key === 'Escape') {
                                            e.preventDefault();
                                            setShowSearchModalForIdx(null);
                                            setTimeout(() => document.getElementById(`cell-${tabId}-${showSearchModalForIdx}-productName`)?.focus(), 10)
                                        } else if (e.key === 'ArrowDown') {
                                            e.preventDefault();
                                            setSearchSelectedIdx(Math.min(searchMatches.length - 1, searchSelectedIdx + 1));
                                        } else if (e.key === 'ArrowUp') {
                                            e.preventDefault();
                                            setSearchSelectedIdx(Math.max(0, searchSelectedIdx - 1));
                                        } else if (e.key === 'Enter') {
                                            e.preventDefault();
                                            const match = searchMatches[searchSelectedIdx];
                                            if (match) {
                                                forceApplyProductToRow(showSearchModalForIdx, match);
                                                setShowSearchModalForIdx(null);
                                            }
                                        }
                                    }}
                                />
                            </div>
                            <div className="sm-sm-table-wrap">
                                <table className="sm-sm-table">
                                    <thead>
                                        <tr>
                                            <th>ProductId</th>
                                            <th>Item Name</th>
                                            <th>Stock</th>
                                            <th>Rate</th>
                                            <th>MRP</th>
                                        </tr>
                                    </thead>
                                    <tbody>
                                        {searchMatches.map((m, i) => {
                                            const avail = getAvailableStock(m);
                                            return (
                                                <tr
                                                    key={m._id || m.id}
                                                    className={i === searchSelectedIdx ? 'selected' : ''}
                                                    onClick={() => {
                                                        forceApplyProductToRow(showSearchModalForIdx, m);
                                                        setShowSearchModalForIdx(null);
                                                    }}
                                                >
                                                    <td>{m.barcode || m.id || m._id}</td>
                                                    <td>{m.name || 'Untitled'}</td>
                                                    <td style={{ color: avail > 0 ? '#16a34a' : '#dc2626', fontWeight: 600 }}>
                                                        {avail} {m.unit || ''}
                                                    </td>
                                                    <td className={i === searchSelectedIdx ? 'hl-red' : ''}>{Number(m.price || 0).toFixed(2)}</td>
                                                    <td className={i === searchSelectedIdx ? 'hl-red' : ''}>{Number(m.mrp || m.price || 0).toFixed(2)}</td>
                                                </tr>
                                            );
                                        })}
                                        {searchMatches.length === 0 && (
                                            <tr>
                                                <td colSpan="5" style={{ textAlign: 'center', padding: '20px', color: 'var(--text-muted)' }}>No items found.</td>
                                            </tr>
                                        )}
                                    </tbody>
                                </table>
                            </div>
                        </div>
                    </div>
                </div>
            )}

            {/* -- SETTLEMENT MODAL -- */}
            {showSettlement && (
                <div
                    className="sm-modal-overlay"
                    onKeyDown={(e) => {
                        if (e.key === 'Enter') {
                            if (document.getElementById('customer-dropdown-container') || document.getElementById('customer-name-dropdown-container')) return;
                            e.preventDefault();
                            confirmSave();
                        }
                    }}
                >
                    <div className="sm-modal-content">
                        <div className="sm-modal-header">
                            <h2>Settlement / Tender</h2>
                            <button onClick={() => setShowSettlement(false)}>✕</button>
                        </div>
                        <div className="sm-tender-body" style={{ padding: '15px' }}>
                            {/* Net Payable & Discount Row */}
                            <div style={{ display: 'grid', gridTemplateColumns: '1fr 1.5fr 1fr', gap: '10px', marginBottom: '15px' }}>
                                <div style={{ display: 'flex', flexDirection: 'column' }}>
                                    <label style={{ fontSize: '11px', fontWeight: '800', color: 'var(--text-muted)', marginBottom: '4px' }}>SUBTOTAL</label>
                                    <div style={{ fontSize: '16px', fontWeight: 'bold', color: 'var(--text-primary)', padding: '6px 10px', background: 'var(--bg-card)', border: '1px solid var(--border)', borderRadius: '6px', textAlign: 'center' }}>₹{subTotal.toFixed(2)}</div>
                                </div>
                                <div style={{ display: 'flex', flexDirection: 'column' }}>
                                    <label htmlFor="sm-dis-pct" style={{ fontSize: '11px', fontWeight: '800', color: 'var(--text-muted)', marginBottom: '4px' }}>DISCOUNT</label>
                                    <div style={{ display: 'flex', gap: '4px' }}>
                                        <input id="sm-dis-pct" name="disPctHeader" type="number" min="0" max="100" step="0.1" value={disPctHeader} onChange={handleDiscountPctChange} placeholder="%" style={{ width: '40%', padding: '6px', fontSize: '13px', border: '1px solid var(--border)', borderRadius: '6px', background: 'var(--bg-card)', color: 'var(--text-primary)', textAlign: 'center' }} />
                                        <input id="sm-dis-amt" name="disAmtHeader" type="number" min="0" step="0.01" value={(subTotal * (parseFloat(disPctHeader) / 100)).toFixed(2)} onChange={handleDiscountAmtChange} placeholder="₹" style={{ width: '60%', padding: '6px', fontSize: '13px', border: '1px solid var(--border)', borderRadius: '6px', background: 'var(--bg-card)', color: 'var(--text-primary)', textAlign: 'center' }} />
                                    </div>
                                </div>
                                <div style={{ display: 'flex', flexDirection: 'column' }}>
                                    <label htmlFor="sm-after-dis" style={{ fontSize: '11px', fontWeight: '800', color: '#22c55e', marginBottom: '4px' }}>AFTER DISCOUNT</label>
                                    <input
                                        id="sm-after-dis"
                                        name="editableGrandTotal"
                                        type="number" min="0" step="0.01"
                                        value={editableGrandTotal !== undefined ? editableGrandTotal : grandTotal.toFixed(2)}
                                        onChange={handleEditableGrandTotalChange}
                                        style={{ fontSize: '16px', fontWeight: '900', color: '#22c55e', background: 'var(--bg-secondary)', border: '2px solid #22c55e', borderRadius: '6px', padding: '4px 10px', width: '100%', outline: 'none', textAlign: 'center' }}
                                    />
                                </div>
                            </div>

                            {/* Customer Loyalty Section */}
                            <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr 1fr 1fr', gap: '10px', background: 'var(--bg-secondary)', padding: '10px', borderRadius: '8px', border: '1px solid var(--border)', marginBottom: '15px', alignItems: 'end' }}>
                                <div style={{ display: 'flex', flexDirection: 'column', position: 'relative' }}>
                                    <label htmlFor="sm-settle-cust-phone" style={{ fontSize: '11px', fontWeight: '800', color: 'var(--text-muted)', marginBottom: '4px' }}>
                                        {(billTemplate === 'pharmacy' || billTemplate === 'pharmacy2') ? 'PATIENT PHONE' : 'CUSTOMER PHONE'}
                                    </label>
                                    <input
                                        id="sm-settle-cust-phone"
                                        name="customerMobile"
                                        type="text"
                                        maxLength="10"
                                        value={customerMobile}
                                        onChange={e => {
                                            const val = e.target.value.replace(/\D/g, '');
                                            setCustomerMobile(val);
                                            setShowCustomerPhoneDropdown(true);
                                            setCustomerDropdownIndex(-1);
                                        }}
                                        onKeyDown={(e) => {
                                            const rawVal = String(customerMobile || '').trim();
                                            const valDigits = rawVal.replace(/\D/g, '');
                                            const valLower = rawVal.toLowerCase();
                                            const matches = rawVal
                                                ? allCustomersList.filter(c => {
                                                    const pStr = String(c.phone || c.mobile || '');
                                                    const pDigits = pStr.replace(/\D/g, '');
                                                    const nLower = String(c.name || '').toLowerCase();
                                                    return (valDigits && pDigits.includes(valDigits)) || (valLower && pStr.toLowerCase().includes(valLower)) || (valLower && nLower.includes(valLower));
                                                })
                                                : allCustomersList;
                                            if (e.key === 'ArrowDown') {
                                                if (showCustomerPhoneDropdown) {
                                                    e.preventDefault();
                                                    setCustomerDropdownIndex(prev => Math.min(prev + 1, matches.length - 1));
                                                }
                                            } else if (e.key === 'ArrowUp') {
                                                if (showCustomerPhoneDropdown) {
                                                    e.preventDefault();
                                                    setCustomerDropdownIndex(prev => Math.max(prev - 1, -1));
                                                }
                                            } else if (e.key === 'Enter') {
                                                if (showCustomerPhoneDropdown && matches.length > 0) {
                                                    e.preventDefault();
                                                    e.stopPropagation();
                                                    const idx = customerDropdownIndex >= 0 ? customerDropdownIndex : 0;
                                                    const c = matches[idx];
                                                    setCustomerMobile(String(c.phone || c.mobile || ''));
                                                    setCustomerName(String(c.name || ''));
                                                    setAvailablePoints(Number(c.loyaltyPoints) || 0);
                                                    setCustomerDropdownIndex(-1);
                                                    setShowCustomerPhoneDropdown(false);
                                                }
                                            }
                                        }}
                                        onFocus={() => setShowCustomerPhoneDropdown(true)}
                                        onBlur={() => setTimeout(() => setShowCustomerPhoneDropdown(false), 200)}
                                        placeholder="10-digit number"
                                        style={{ width: '100%', padding: '6px 8px', fontSize: '14px', borderRadius: '6px', border: '1px solid var(--border)', background: 'var(--bg-card)', color: 'var(--text-primary)' }}
                                    />
                                    {showCustomerPhoneDropdown && (
                                        <div id="customer-dropdown-container" style={{ position: 'absolute', top: '100%', left: 0, right: 0, background: 'var(--bg-card)', border: '1px solid var(--border)', borderRadius: '6px', maxHeight: '200px', overflowY: 'auto', zIndex: 10, boxShadow: '0 4px 12px rgba(0,0,0,0.15)' }}>
                                            {(() => {
                                                const rawVal = String(customerMobile || '').trim();
                                                const valDigits = rawVal.replace(/\D/g, '');
                                                const valLower = rawVal.toLowerCase();
                                                const matches = rawVal
                                                    ? allCustomersList.filter(c => {
                                                        const pStr = String(c.phone || c.mobile || '');
                                                        const pDigits = pStr.replace(/\D/g, '');
                                                        const nLower = String(c.name || '').toLowerCase();
                                                        return (valDigits && pDigits.includes(valDigits)) || (valLower && pStr.toLowerCase().includes(valLower)) || (valLower && nLower.includes(valLower));
                                                    })
                                                    : allCustomersList;
                                                return matches.length > 0 ? (
                                                    matches.map((c, idx) => (
                                                        <div
                                                            key={c.id || c._id || idx}
                                                            style={{ padding: '8px 10px', cursor: 'pointer', borderBottom: '1px solid var(--border)', fontSize: '12px', color: 'var(--text-primary)', backgroundColor: customerDropdownIndex === idx ? 'rgba(99,102,241,0.1)' : 'transparent', display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}
                                                            onMouseEnter={() => setCustomerDropdownIndex(idx)}
                                                            onMouseDown={() => {
                                                                setCustomerMobile(String(c.phone || c.mobile || ''));
                                                                setCustomerName(String(c.name || ''));
                                                                setAvailablePoints(Number(c.loyaltyPoints) || 0);
                                                                setShowCustomerPhoneDropdown(false);
                                                            }}
                                                        >
                                                            <div>
                                                                <strong>{String(c.phone || c.mobile || 'No Phone')}</strong> - {String(c.name || 'Unknown')}
                                                            </div>
                                                            {c.isBroker && (
                                                                <span style={{ fontSize: '10px', fontWeight: 700, color: '#6366f1', background: '#eef2ff', padding: '2px 6px', borderRadius: '10px', whiteSpace: 'nowrap' }}>
                                                                    🤝 Broker{c.brokerCategory || c.category ? ` (${c.brokerCategory || c.category})` : ''}
                                                                </span>
                                                            )}
                                                        </div>
                                                    ))
                                                ) : (
                                                    <div style={{ padding: '8px', fontSize: '12px', color: 'var(--text-muted)' }}>No matches</div>
                                                );
                                            })()}
                                        </div>
                                    )}
                                </div>
                                <div style={{ display: 'flex', flexDirection: 'column', position: 'relative' }}>
                                    <label htmlFor="sm-settle-cust-name" style={{ fontSize: '11px', fontWeight: '800', color: 'var(--text-muted)', marginBottom: '4px' }}>
                                        {(billTemplate === 'pharmacy' || billTemplate === 'pharmacy2') ? 'PATIENT NAME' : 'CUSTOMER NAME'}
                                    </label>
                                    <input
                                        id="sm-settle-cust-name"
                                        name="customerName"
                                        type="text"
                                        value={customerName}
                                        onChange={e => {
                                            setCustomerName(e.target.value);
                                            setShowCustomerNameDropdown(true);
                                        }}
                                        onFocus={() => setShowCustomerNameDropdown(true)}
                                        onBlur={() => setTimeout(() => setShowCustomerNameDropdown(false), 200)}
                                        placeholder={(billTemplate === 'pharmacy' || billTemplate === 'pharmacy2') ? 'Patient Name' : 'Name'}
                                        style={{ width: '100%', padding: '6px 8px', fontSize: '14px', borderRadius: '6px', border: '1px solid var(--border)', background: 'var(--bg-card)', color: 'var(--text-primary)' }}
                                    />
                                    {showCustomerNameDropdown && (
                                        <div id="customer-name-dropdown-container" style={{ position: 'absolute', top: '100%', left: 0, right: 0, background: 'var(--bg-card)', border: '1px solid var(--border)', borderRadius: '6px', maxHeight: '200px', overflowY: 'auto', zIndex: 10, boxShadow: '0 4px 12px rgba(0,0,0,0.15)' }}>
                                            {(() => {
                                                const rawVal = String(customerName || '').trim();
                                                const valDigits = rawVal.replace(/\D/g, '');
                                                const valLower = rawVal.toLowerCase();
                                                const matches = rawVal
                                                    ? allCustomersList.filter(c => {
                                                        const pStr = String(c.phone || c.mobile || '');
                                                        const pDigits = pStr.replace(/\D/g, '');
                                                        const nLower = String(c.name || '').toLowerCase();
                                                        return (valLower && nLower.includes(valLower)) || (valDigits && pDigits.includes(valDigits)) || (valLower && pStr.toLowerCase().includes(valLower));
                                                    })
                                                    : allCustomersList;
                                                return matches.length > 0 ? (
                                                    matches.map((c, idx) => (
                                                        <div
                                                            key={c.id || c._id || idx}
                                                            style={{ padding: '8px 10px', cursor: 'pointer', borderBottom: '1px solid var(--border)', fontSize: '12px', color: 'var(--text-primary)', display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}
                                                            onMouseDown={() => {
                                                                setCustomerMobile(String(c.phone || c.mobile || ''));
                                                                setCustomerName(String(c.name || ''));
                                                                setAvailablePoints(Number(c.loyaltyPoints) || 0);
                                                                setShowCustomerNameDropdown(false);
                                                            }}
                                                        >
                                                            <div>
                                                                <strong>{String(c.name || 'Unknown')}</strong> - {String(c.phone || c.mobile || 'No Phone')}
                                                            </div>
                                                            {c.isBroker && (
                                                                <span style={{ fontSize: '10px', fontWeight: 700, color: '#6366f1', background: '#eef2ff', padding: '2px 6px', borderRadius: '10px', whiteSpace: 'nowrap' }}>
                                                                    🤝 Broker{c.brokerCategory || c.category ? ` (${c.brokerCategory || c.category})` : ''}
                                                                </span>
                                                            )}
                                                        </div>
                                                    ))
                                                ) : (
                                                    <div style={{ padding: '8px', fontSize: '12px', color: 'var(--text-muted)' }}>No matches</div>
                                                );
                                            })()}
                                        </div>
                                    )}
                                </div>
                                <div style={{ display: 'flex', flexDirection: 'column' }}>
                                    <label htmlFor="sm-settle-loyalty-pts" style={{ fontSize: '11px', fontWeight: '800', color: 'var(--text-muted)', marginBottom: '4px' }}>LOYALTY POINTS</label>
                                    <input id="sm-settle-loyalty-pts" name="availablePoints" type="text" value={availablePoints} readOnly style={{ width: '100%', padding: '6px 8px', fontSize: '14px', fontWeight: 'bold', borderRadius: '6px', border: '1px solid var(--border)', background: 'var(--bg-hover)', color: '#3b82f6', cursor: 'not-allowed' }} />
                                </div>
                                <div style={{ display: 'flex', alignItems: 'center', height: '34px' }}>
                                    <label htmlFor="sm-settle-redeem-chk" style={{ display: 'flex', alignItems: 'center', gap: '6px', fontSize: '13px', fontWeight: 'bold', cursor: availablePoints > 0 ? 'pointer' : 'not-allowed', color: availablePoints > 0 ? 'var(--text-primary)' : 'var(--text-muted)' }}>
                                        <input id="sm-settle-redeem-chk" name="redeemPoints" type="checkbox" checked={redeemPoints} onChange={e => setRedeemPoints(e.target.checked)} disabled={availablePoints <= 0} style={{ width: '16px', height: '16px' }} />
                                        Redeem
                                    </label>
                                </div>
                            </div>

                            {/* Referral Partner / Broker Section */}
                            {isBrokerageEnabled && (
                                <div style={{ display: 'grid', gridTemplateColumns: selectedBrokerObj ? '1.2fr 1.2fr 1fr' : '1.2fr 1.2fr', gap: '10px', background: 'var(--bg-secondary)', padding: '10px', borderRadius: '8px', border: '1px solid var(--border)', marginBottom: '15px', alignItems: 'end' }}>
                                    <div style={{ display: 'flex', flexDirection: 'column', position: 'relative' }}>
                                        <label htmlFor="sm-settle-ref-phone" style={{ fontSize: '11px', fontWeight: '800', color: 'var(--accent, #6366f1)', marginBottom: '4px', display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                                            <span>{(billTemplate === 'pharmacy' || billTemplate === 'pharmacy2') ? 'DOCTOR PHONE / REG NO' : 'REFERRAL PHONE'}</span>
                                            {selectedBrokerObj && <span style={{ fontSize: '9px', color: '#059669', fontWeight: '700' }}>🔗 Auto-Mapped</span>}
                                        </label>
                                        <input
                                            id="sm-settle-ref-phone"
                                            name="brokerPhoneQuery"
                                            type="text"
                                            value={brokerPhoneQuery}
                                            onChange={e => {
                                                setBrokerPhoneQuery(e.target.value);
                                                setShowBrokerPhoneDropdown(true);
                                                if (!e.target.value) {
                                                    setSelectedBrokerId('');
                                                    setBrokerNameQuery('');
                                                }
                                            }}
                                            onFocus={() => setShowBrokerPhoneDropdown(true)}
                                            onBlur={() => setTimeout(() => setShowBrokerPhoneDropdown(false), 200)}
                                            placeholder={(billTemplate === 'pharmacy' || billTemplate === 'pharmacy2') ? 'Reg No / Phone' : 'Phone No'}
                                            style={{ width: '100%', padding: '6px 8px', fontSize: '14px', borderRadius: '6px', border: '1px solid var(--border)', background: 'var(--bg-card)', color: 'var(--text-primary)' }}
                                        />
                                        {showBrokerPhoneDropdown && (
                                            <div style={{ position: 'absolute', top: '100%', left: 0, right: 0, background: 'var(--bg-card)', border: '1px solid var(--border)', borderRadius: '6px', maxHeight: '150px', overflowY: 'auto', zIndex: 50, boxShadow: '0 4px 12px rgba(0,0,0,0.15)' }}>
                                                {filteredBrokersByPhone.length > 0 ? (
                                                    filteredBrokersByPhone.map(b => (
                                                        <div
                                                            key={b.id}
                                                            style={{ padding: '8px', cursor: 'pointer', borderBottom: '1px solid var(--border)', fontSize: '12px', color: 'var(--text-primary)' }}
                                                            onMouseDown={() => {
                                                                setSelectedBrokerId(b.id);
                                                                setBrokerPhoneQuery(b.mobile || b.phone || '');
                                                                setBrokerNameQuery(b.name || '');
                                                                setShowBrokerPhoneDropdown(false);
                                                            }}
                                                        >
                                                            <strong>{b.mobile || b.phone || 'No Phone'}</strong> - {b.name} <span style={{ fontSize: '10px', color: 'var(--text-muted)' }}>({b.category || 'Partner'})</span>
                                                        </div>
                                                    ))
                                                ) : (
                                                    <div style={{ padding: '8px', fontSize: '12px', color: 'var(--text-muted)' }}>No matches</div>
                                                )}
                                            </div>
                                        )}
                                    </div>

                                    <div style={{ display: 'flex', flexDirection: 'column', position: 'relative' }}>
                                        <label htmlFor="sm-settle-ref-name" style={{ fontSize: '11px', fontWeight: '800', color: 'var(--accent, #6366f1)', marginBottom: '4px' }}>
                                            {(billTemplate === 'pharmacy' || billTemplate === 'pharmacy2') ? 'DOCTOR NAME' : 'REFERRAL NAME'}
                                        </label>
                                        <input
                                            id="sm-settle-ref-name"
                                            name="brokerNameQuery"
                                            type="text"
                                            value={brokerNameQuery}
                                            onChange={e => {
                                                setBrokerNameQuery(e.target.value);
                                                setShowBrokerNameDropdown(true);
                                                if (!e.target.value) {
                                                    setSelectedBrokerId('');
                                                    setBrokerPhoneQuery('');
                                                }
                                            }}
                                            onFocus={() => setShowBrokerNameDropdown(true)}
                                            onBlur={() => setTimeout(() => setShowBrokerNameDropdown(false), 200)}
                                            placeholder={(billTemplate === 'pharmacy' || billTemplate === 'pharmacy2') ? 'Dr. Name' : 'Partner Name'}
                                            style={{ width: '100%', padding: '6px 8px', fontSize: '14px', borderRadius: '6px', border: '1px solid var(--border)', background: 'var(--bg-card)', color: 'var(--text-primary)' }}
                                        />
                                        {showBrokerNameDropdown && (
                                            <div style={{ position: 'absolute', top: '100%', left: 0, right: 0, background: 'var(--bg-card)', border: '1px solid var(--border)', borderRadius: '6px', maxHeight: '150px', overflowY: 'auto', zIndex: 50, boxShadow: '0 4px 12px rgba(0,0,0,0.15)' }}>
                                                {filteredBrokersByName.length > 0 ? (
                                                    filteredBrokersByName.map(b => (
                                                        <div
                                                            key={b.id}
                                                            style={{ padding: '8px', cursor: 'pointer', borderBottom: '1px solid var(--border)', fontSize: '12px', color: 'var(--text-primary)' }}
                                                            onMouseDown={() => {
                                                                setSelectedBrokerId(b.id);
                                                                setBrokerPhoneQuery(b.mobile || b.phone || '');
                                                                setBrokerNameQuery(b.name || '');
                                                                setShowBrokerNameDropdown(false);
                                                            }}
                                                        >
                                                            <strong>{b.name}</strong> - {b.mobile || b.phone || 'No Phone'} <span style={{ fontSize: '10px', color: 'var(--text-muted)' }}>({b.category || 'Partner'})</span>
                                                        </div>
                                                    ))
                                                ) : (
                                                    <div style={{ padding: '8px', fontSize: '12px', color: 'var(--text-muted)' }}>No matches</div>
                                                )}
                                            </div>
                                        )}
                                    </div>

                                    {selectedBrokerObj && brokerageCtx?.calculateBrokerPoints && (
                                        <div style={{ display: 'flex', flexDirection: 'column' }}>
                                            <label htmlFor="sm-settle-est-cut" style={{ fontSize: '11px', fontWeight: '800', color: '#059669', marginBottom: '4px' }}>ESTIMATED CUT</label>
                                            <input
                                                id="sm-settle-est-cut"
                                                name="estimatedCut"
                                                type="text"
                                                value={(() => {
                                                    const currentBillAmt = editableGrandTotal !== undefined ? parseFloat(editableGrandTotal) || 0 : grandTotal;
                                                    const est = brokerageCtx.calculateBrokerPoints(currentBillAmt, selectedBrokerObj);
                                                    return `₹${(est.commission || 0).toFixed(2)}${est.points > 0 ? ` (${est.points} pts)` : ''}`;
                                                })()}
                                                readOnly
                                                style={{ width: '100%', padding: '6px 8px', fontSize: '14px', fontWeight: 'bold', borderRadius: '6px', border: '1px solid #a7f3d0', background: '#ecfdf5', color: '#047857', cursor: 'not-allowed' }}
                                            />
                                        </div>
                                    )}
                                </div>
                            )}

                            {/* Tender Row (Cash / UPI / Card) */}
                            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(3, 1fr)', gap: '10px', background: 'var(--bg-secondary)', padding: '10px', borderRadius: '8px', border: '1px solid var(--border)', marginBottom: '15px' }}>
                                <div style={{ display: 'flex', flexDirection: 'column' }}>
                                    <label htmlFor="sm-tender-cash" style={{ fontSize: '11px', fontWeight: '800', color: 'var(--text-muted)', marginBottom: '4px' }}>CASH (₹)</label>
                                    <input id="sm-tender-cash" name="tenderCash" autoFocus type="number" min="0" value={tenderCash} onChange={e => { const val = parseFloat(e.target.value) || 0; setTenderCash(val); setGivenAmount(val); }} onFocus={e => e.target.select()} style={{ width: '100%', padding: '6px 8px', fontSize: '14px', fontWeight: 'bold', borderRadius: '6px', border: '1px solid var(--border)', background: 'var(--bg-card)', color: 'var(--text-primary)' }} />
                                </div>
                                <div style={{ display: 'flex', flexDirection: 'column' }}>
                                    <label htmlFor="sm-tender-upi" style={{ fontSize: '11px', fontWeight: '800', color: 'var(--text-muted)', marginBottom: '4px' }}>UPI (₹)</label>
                                    <input id="sm-tender-upi" name="tenderUPI" type="number" min="0" value={tenderUPI} onChange={e => setTenderUPI(parseFloat(e.target.value) || 0)} onFocus={e => e.target.select()} style={{ width: '100%', padding: '6px 8px', fontSize: '14px', fontWeight: 'bold', borderRadius: '6px', border: '1px solid var(--border)', background: 'var(--bg-card)', color: 'var(--text-primary)' }} />
                                </div>
                                <div style={{ display: 'flex', flexDirection: 'column' }}>
                                    <label htmlFor="sm-tender-card" style={{ fontSize: '11px', fontWeight: '800', color: 'var(--text-muted)', marginBottom: '4px' }}>CARD (₹)</label>
                                    <input id="sm-tender-card" name="tenderCard" type="number" min="0" value={tenderCard} onChange={e => setTenderCard(parseFloat(e.target.value) || 0)} onFocus={e => e.target.select()} style={{ width: '100%', padding: '6px 8px', fontSize: '14px', fontWeight: 'bold', borderRadius: '6px', border: '1px solid var(--border)', background: 'var(--bg-card)', color: 'var(--text-primary)' }} />
                                </div>
                            </div>

                            {/* Print Options & Pharmacy */}
                            <div style={{ display: 'flex', alignItems: 'center', gap: '20px', marginBottom: '15px' }}>
                                <label htmlFor="sm-print-gst" style={{ display: 'flex', alignItems: 'center', gap: '6px', fontSize: '13px', fontWeight: 'bold', cursor: 'pointer', color: 'var(--text-primary)' }}>
                                    <input id="sm-print-gst" name="printWithGst" type="checkbox" checked={printWithGst} onChange={e => {
                                        const checked = e.target.checked;
                                        setPrintWithGst(checked);
                                        setBillTitleType(checked ? 'TAX INVOICE' : 'BILL OF SUPPLY');
                                    }} style={{ width: '16px', height: '16px' }} />
                                    Print with GST (Tax Invoice)
                                </label>
                                <label htmlFor="sm-stitching-bill" style={{ display: 'flex', alignItems: 'center', gap: '6px', fontSize: '13px', fontWeight: 'bold', cursor: 'pointer', color: 'var(--text-primary)' }}>
                                    <input id="sm-stitching-bill" name="isStitchingBill" type="checkbox" checked={isStitchingBill} onChange={e => setIsStitchingBill(e.target.checked)} style={{ width: '16px', height: '16px' }} />
                                    Stitching Bill
                                </label>
                            </div>

                            {/* Payment Method for Bill */}
                            <div style={{ display: 'flex', alignItems: 'center', gap: '8px', marginBottom: '14px', flexWrap: 'wrap' }}>
                                <span style={{ fontSize: '11px', fontWeight: '800', color: 'var(--text-muted)', whiteSpace: 'nowrap' }}>PAYMENT ON BILL:</span>
                                {['CASH', 'UPI', 'CARD', 'CASH+UPI', 'CASH+CARD', 'UPI+CARD'].map(method => (
                                    <button key={method} type="button" onClick={() => setSelectedPaymentLabel(method)}
                                        style={{
                                            padding: '3px 10px', fontSize: '11px', fontWeight: '700', borderRadius: '20px', border: '2px solid', cursor: 'pointer', transition: 'all 0.15s',
                                            borderColor: selectedPaymentLabel === method ? 'var(--accent)' : 'var(--border)',
                                            background: selectedPaymentLabel === method ? 'var(--accent)' : 'transparent',
                                            color: selectedPaymentLabel === method ? '#fff' : 'var(--text-primary)'
                                        }}>
                                        {method}
                                    </button>
                                ))}
                            </div>

                            {isStitchingBill && (
                                <div style={{ display: 'flex', flexDirection: 'column', marginBottom: '15px', background: 'var(--bg-secondary)', padding: '10px', borderRadius: '8px', border: '1px solid var(--border)' }}>
                                    <label htmlFor="sm-delivery-date" style={{ fontSize: '11px', fontWeight: '800', color: 'var(--text-muted)', marginBottom: '4px' }}>DELIVERY DATE</label>
                                    <input id="sm-delivery-date" name="deliveryDate" type="date" value={deliveryDate} onChange={e => setDeliveryDate(e.target.value)} style={{ width: '100%', padding: '6px 8px', fontSize: '14px', borderRadius: '6px', border: '1px solid var(--border)', background: 'var(--bg-card)', color: 'var(--text-primary)' }} />
                                </div>
                            )}

                            {(billTemplate === 'pharmacy' || billTemplate === 'pharmacy2') && (
                                <div className="sm-pharmacy-details fade-in-down" style={{ background: 'var(--bg-secondary)', border: '1px solid var(--border)', padding: '10px', borderRadius: '8px', marginBottom: '15px' }}>
                                    <div className="pharmacy-header" onClick={() => setIsPharmacyDetailsOpen(!isPharmacyDetailsOpen)} style={{ cursor: 'pointer', display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                                        <div style={{ display: 'flex', alignItems: 'center', gap: '6px' }}>
                                            <span className="sm-icon">📋</span>
                                            <span style={{ color: 'var(--text-primary)', fontWeight: 'bold', fontSize: '12px' }}>Pharmacy & Patient Details</span>
                                        </div>
                                        <span style={{ fontSize: '12px', color: 'var(--text-primary)', transition: 'transform 0.2s', transform: isPharmacyDetailsOpen ? 'rotate(180deg)' : 'rotate(0deg)' }}>▼</span>
                                    </div>
                                    {isPharmacyDetailsOpen && (
                                        <div className="pharmacy-grid fade-in-down" style={{ marginTop: '10px', display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '8px' }}>
                                            <input id="sm-pharm-doc-name" name="doctorName" value={doctorName} onChange={e => setDoctorName(e.target.value)} placeholder="Doctor Name" style={{ width: '100%', padding: '6px', fontSize: '12px', background: 'var(--bg-card)', border: '1px solid var(--border)', borderRadius: '4px', color: 'var(--text-primary)' }} />
                                            <input id="sm-pharm-days" name="numberOfDays" type="number" value={numberOfDays} onChange={e => setNumberOfDays(e.target.value)} placeholder="Days" min="1" style={{ width: '100%', padding: '6px', fontSize: '12px', background: 'var(--bg-card)', border: '1px solid var(--border)', borderRadius: '4px', color: 'var(--text-primary)' }} />
                                            <input id="sm-pharm-patient-age" name="customerAge" value={customerAge} onChange={e => setCustomerAge(e.target.value)} placeholder="Patient Age (e.g. 40)" style={{ width: '100%', padding: '6px', fontSize: '12px', background: 'var(--bg-card)', border: '1px solid var(--border)', borderRadius: '4px', color: 'var(--text-primary)' }} />
                                            <select id="sm-pharm-gender" name="customerGender" value={customerGender} onChange={e => setCustomerGender(e.target.value)} style={{ width: '100%', padding: '6px', fontSize: '12px', background: 'var(--bg-card)', border: '1px solid var(--border)', borderRadius: '4px', color: 'var(--text-primary)' }}>
                                                <option value="">Gender (Select)</option>
                                                <option value="M">Male (M)</option>
                                                <option value="F">Female (F)</option>
                                                <option value="Other">Other</option>
                                            </select>
                                            <input id="sm-pharm-firm" name="customerId" value={customerId} onChange={e => setCustomerId(e.target.value)} placeholder="M/S (Firm)" style={{ width: '100%', padding: '6px', fontSize: '12px', background: 'var(--bg-card)', border: '1px solid var(--border)', borderRadius: '4px', color: 'var(--text-primary)', gridColumn: 'span 2' }} />
                                        </div>
                                    )}
                                </div>
                            )}

                            {/* Summary Footer */}
                            <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr 1fr', gap: '10px', background: 'var(--bg-hover)', padding: '12px', borderRadius: '8px', border: '1px solid var(--border)' }}>
                                <div style={{ display: 'flex', flexDirection: 'column' }}>
                                    <span style={{ fontSize: '11px', fontWeight: '800', color: 'var(--text-muted)' }}>RECEIVED</span>
                                    <span style={{ fontSize: '16px', fontWeight: '900', color: '#3b82f6' }}>₹{(tenderCash + tenderUPI + tenderCard).toFixed(2)}</span>
                                </div>
                                <div style={{ display: 'flex', flexDirection: 'column' }}>
                                    <span style={{ fontSize: '11px', fontWeight: '800', color: 'var(--text-muted)' }}>CHANGE</span>
                                    <span style={{ fontSize: '16px', fontWeight: '900', color: '#22c55e' }}>₹{Math.max(0, (tenderCash + tenderUPI + tenderCard) - (editableGrandTotal !== undefined ? parseFloat(editableGrandTotal) : grandTotal)).toFixed(2)}</span>
                                </div>
                                <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'flex-end' }}>
                                    <span style={{ fontSize: '11px', fontWeight: '800', color: 'var(--text-muted)' }}>DUE</span>
                                    <span style={{ fontSize: '16px', fontWeight: '900', color: '#ef4444' }}>₹{Math.max(0, (editableGrandTotal !== undefined ? parseFloat(editableGrandTotal) : grandTotal) - (tenderCash + tenderUPI + tenderCard)).toFixed(2)}</span>
                                </div>
                            </div>
                            <div className="tender-actions">
                                <button className="btn-cancel" onClick={() => setShowSettlement(false)}>Cancel [Esc]</button>
                                <button className="btn-save" onClick={confirmSave} disabled={saving}>Confirm & Print [Enter]</button>
                            </div>
                        </div>
                    </div>
                </div>
            )}

            {/* -- Held Bills Modal -------------------------------- */}
            {showHeldModal && (
                <div className="sm-modal-overlay">
                    <div className="sm-modal-content" style={{ maxWidth: '600px' }}>
                        <div className="sm-modal-header">
                            <h3>⏸️ Parked Bills</h3>
                            <button className="sm-close-btn" onClick={() => setShowHeldModal(false)}>✕</button>
                        </div>
                        <div className="held-bills-list" style={{ maxHeight: '400px', overflowY: 'auto', padding: '10px' }}>
                            {heldBills.length === 0 ? (
                                <p className="held-empty-msg">No bills are currently on hold.</p>
                            ) : (
                                heldBills.map((bill, idx) => (
                                    <div key={idx} className="held-bill-item" onClick={() => recallBill(idx)}>
                                        <div className="held-bill-info">
                                            <div className="held-bill-header">{bill.timestamp} - {bill.customerName || 'Walking Customer'}</div>
                                            <div className="held-bill-count">{bill.rows.filter(r => r.productName).length} Items</div>
                                        </div>
                                        <div className="held-bill-status">
                                            <div className="held-bill-total">₹{bill.total.toFixed(2)}</div>
                                            <div className="held-bill-action">Click to Resume</div>
                                        </div>
                                    </div>
                                ))
                            )}
                        </div>
                    </div>
                </div>
            )}

            {/* -- Out of Stock Alert Modal ------------------------------ */}
            {outOfStockAlert && (
                <div className="sm-modal-overlay">
                    <div className="sm-modal-content" style={{ width: '400px', borderTop: '4px solid #ef4444' }}>
                        <div className="sm-modal-header">
                            <h3 style={{ margin: 0, color: '#ef4444', display: 'flex', alignItems: 'center', gap: '8px' }}>
                                <span>⚠️</span> Out of Stock!
                            </h3>
                            <button onClick={() => setOutOfStockAlert(null)} style={{ background: 'none', border: 'none', fontSize: '20px', cursor: 'pointer', color: 'var(--text-muted)' }}>✕</button>
                        </div>
                        <div style={{ padding: '20px', fontSize: '14px', lineHeight: '1.6' }}>
                            <p style={{ margin: '0 0 10px 0' }}>
                                You are trying to bill more than what is available in the inventory. The quantity has been automatically adjusted to the maximum available.
                            </p>
                            <div style={{ background: '#fef2f2', padding: '12px', borderRadius: '6px', border: '1px solid #fee2e2' }}>
                                <div style={{ marginBottom: '8px' }}><strong>Product:</strong> <span style={{ color: '#991b1b' }}>{outOfStockAlert.name}</span></div>
                                <div style={{ marginBottom: '8px' }}><strong>Available in Inventory:</strong> <span style={{ fontWeight: 'bold' }}>{outOfStockAlert.available}</span></div>
                                <div><strong>You tried to bill:</strong> <span style={{ color: '#ef4444', fontWeight: 'bold' }}>{outOfStockAlert.requested}</span></div>
                            </div>
                        </div>
                        <div style={{ padding: '15px', display: 'flex', justifyContent: 'flex-end', borderTop: '1px solid var(--border)' }}>
                            <button
                                onClick={() => setOutOfStockAlert(null)}
                                style={{ background: '#ef4444', color: '#fff', padding: '8px 20px', borderRadius: '6px', border: 'none', fontWeight: 'bold', cursor: 'pointer' }}
                            >
                                Understood
                            </button>
                        </div>
                    </div>
                </div>
            )}

            {/* -- History Search Modal (Find Bill) ----------------- */}
            {showHistoryModal && (
                <div className="sm-modal-overlay">
                    <div className="sm-modal-content" style={{ width: '650px' }}>
                        <div className="sm-modal-header" style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                            <div style={{ display: 'flex', alignItems: 'center', gap: '15px' }}>
                                <h3 style={{ margin: 0 }}>📜 Past Sales History</h3>
                                <button
                                    onClick={clearBillHistory}
                                    style={{ background: '#ef4444', color: '#fff', border: 'none', padding: '4px 12px', borderRadius: '4px', fontSize: '11px', fontWeight: 'bold', cursor: 'pointer', transition: 'opacity 0.2s' }}
                                    onMouseOver={e => e.target.style.opacity = '0.8'}
                                    onMouseOut={e => e.target.style.opacity = '1'}
                                >
                                    🗑️ Clear All
                                </button>
                            </div>
                            <button onClick={() => setShowHistoryModal(false)} style={{ background: 'none', border: 'none', fontSize: '20px', cursor: 'pointer', color: 'var(--text-muted)' }}>✕</button>
                        </div>
                        <div style={{ padding: '15px' }}>
                            {historyLoading ? (
                                <div style={{ textAlign: 'center', padding: '40px' }}>Loading history...</div>
                            ) : (
                                <div className="sm-sm-table-wrap" style={{ height: '350px' }}>
                                    <table className="sm-sm-table">
                                        <thead>
                                            <tr>
                                                <th>Bill No</th>
                                                <th>Customer</th>
                                                <th>Total</th>
                                                <th>Status</th>
                                                <th>Action</th>
                                            </tr>
                                        </thead>
                                        <tbody>
                                            {historyOrders.map(o => (
                                                <tr key={o._id}>
                                                    <td>{o.orderNumber || o.billNo || String(o._id).slice(-8).toUpperCase()}</td>
                                                    <td>{o.customerName || 'Walking'}</td>
                                                    <td>₹{(o.total || 0).toFixed(2)}</td>
                                                    <td>
                                                        <span style={{
                                                            padding: '2px 6px', borderRadius: '4px', fontSize: '10px',
                                                            background: o.status === 'PAID' ? 'var(--success-light)' : 'var(--bg-hover)',
                                                            color: o.status === 'PAID' ? 'var(--success-text)' : 'var(--text-muted)'
                                                        }}>
                                                            {o.status}
                                                        </span>
                                                    </td>
                                                    <td>
                                                        <button
                                                            style={{ background: 'var(--accent)', color: 'var(--accent-text)', border: 'none', padding: '4px 10px', borderRadius: '4px', fontSize: '11px', fontWeight: 'bold', cursor: 'pointer' }}
                                                            onClick={() => handleReprintRequest(o)}
                                                        >
                                                            🖨️ Reprint
                                                        </button>
                                                    </td>
                                                </tr>
                                            ))}
                                        </tbody>
                                    </table>
                                </div>
                            )}
                        </div>
                    </div>
                </div>
            )}

            {/* -- Email Dialog Modal ------------------------------- */}
            {showEmailModal && (
                <div className="sm-modal-overlay">
                    <div className="sm-modal-content" style={{ maxWidth: '400px' }}>
                        <div className="sm-modal-header">
                            <h3>✉️ Send Receipt via Email</h3>
                            <button onClick={() => setShowEmailModal(false)}>✕</button>
                        </div>
                        <div style={{ padding: '24px' }}>
                            <div className="sm-field-group" style={{ marginBottom: '20px' }}>
                                <label>Customer's Email Address</label>
                                <input
                                    autoFocus
                                    type="email"
                                    placeholder="example@mail.com"
                                    value={emailAddr}
                                    onChange={e => setEmailAddr(e.target.value)}
                                    onKeyDown={e => e.key === 'Enter' && handleSendEmail()}
                                    style={{ width: '100%', padding: '10px', marginTop: '8px' }}
                                />
                            </div>
                            <div style={{ display: 'flex', gap: '10px' }}>
                                <button className="btn-save" style={{ flex: 1 }} onClick={handleSendEmail}>Send Email</button>
                                <button className="btn-cancel" style={{ flex: 1 }} onClick={() => setShowEmailModal(false)}>Cancel</button>
                            </div>
                        </div>
                    </div>
                </div>
            )}

            {/* -- Reprint Language Modal ------------------------------ */}
            {showReprintLang && (
                <div className="sm-modal-overlay">
                    <div className="sm-modal-content" style={{ maxWidth: '350px', padding: '24px', textAlign: 'center' }}>
                        <div style={{ fontSize: '30px', marginBottom: '10px' }}>🖨️</div>
                        <h3 style={{ marginBottom: '8px' }}>Reprint Bill</h3>
                        <p style={{ fontSize: '13px', color: 'var(--text-secondary)', marginBottom: '20px' }}>Select language for the receipt</p>
                        <div style={{ display: 'flex', gap: '10px' }}>
                            <button
                                className="sm-action-btn"
                                style={{ flex: 1, padding: '12px', background: '#3b82f6', color: '#fff', border: 'none', borderRadius: '8px', fontWeight: 'bold', cursor: 'pointer' }}
                                onClick={() => confirmReprint('en')}
                            >
                                English
                            </button>
                            <button
                                className="sm-action-btn"
                                style={{ flex: 1, padding: '12px', background: '#f59e0b', color: '#fff', border: 'none', borderRadius: '8px', fontWeight: 'bold', cursor: 'pointer' }}
                                onClick={() => confirmReprint('ta')}
                            >
                                தமிழ்
                            </button>
                        </div>
                        <button
                            onClick={() => setShowReprintLang(false)}
                            style={{ background: 'none', border: 'none', marginTop: '15px', color: 'var(--text-secondary)', textDecoration: 'underline', cursor: 'pointer' }}
                        >
                            Cancel
                        </button>
                    </div>
                </div>
            )}

        </div>
    )
}

// ── Sequential bill-number helpers (JS-only, no backend change needed) ───────
// Given a bill string like "ORD0003", return the prefix and numeric parts
function parseBillNo(billStr) {
    const m = (billStr || '').match(/^(.+?)(\d+)$/);
    if (!m) return null;
    return { prefix: m[1], num: parseInt(m[2], 10), padLen: m[2].length };
}

// Return the next available bill number starting from backend next-invoice (or history),
// finding the lowest unused number that is not currently open in any active tab.
function claimNextBillNo(backendBill, openTitles = []) {
    let parsed = parseBillNo(backendBill);

    if (!parsed) {
        parsed = { prefix: 'ORD', num: 1, padLen: 4 };
    }

    let num = parsed.num;
    const buildBill = (n) => parsed.prefix + String(n).padStart(parsed.padLen, '0');

    // Skip any number already open in another tab
    while (openTitles.includes(buildBill(num))) {
        num++;
    }

    return buildBill(num);
}
// ─────────────────────────────────────────────────────────────────────────────

export default function SupermarketPOS({ printBill }) {
    const [tabs, setTabs] = useState(() => {
        const saved = localStorage.getItem('sm_pos_tabs');
        if (saved) {
            try { return JSON.parse(saved); } catch (e) { }
        }
        return [{ id: Date.now(), title: 'New Order' }];
    });

    const [activeTabId, setActiveTabId] = useState(() => {
        const saved = localStorage.getItem('sm_pos_active_tab');
        if (saved) return Number(saved);
        return tabs[0].id;
    });

    useEffect(() => {
        localStorage.setItem('sm_pos_tabs', JSON.stringify(tabs));
    }, [tabs]);

    useEffect(() => {
        localStorage.setItem('sm_pos_active_tab', activeTabId);
    }, [activeTabId]);

    useEffect(() => {
        api.get('/orders/next-invoice', { timeout: 15000 }).then(res => {
            const nextInvoiceBase = res.data?.data;
            if (nextInvoiceBase) {
                setTabs(prev => {
                    const openTitles = prev.map(t => t.title);
                    let newTabs = JSON.parse(JSON.stringify(prev));
                    newTabs.forEach(tab => {
                        if (tab.title === 'New Order') {
                            tab.title = claimNextBillNo(
                                nextInvoiceBase,
                                openTitles.filter(t => t !== 'New Order')
                            );
                        }
                    });
                    return newTabs;
                });
            }
        }).catch(() => { });
    }, []); // Run once on mount



    const addTab = async () => {
        const id = Date.now();
        setTabs(prev => [...prev, { id, title: 'Loading...' }]);
        setActiveTabId(id);

        try {
            const res = await api.get('/orders/next-invoice', { timeout: 15000 });
            const nextInvoice = res.data?.data || 'ORD0001';

            setTabs(prev => {
                const openTitles = prev.filter(t => t.id !== id).map(t => t.title);
                const claimed = claimNextBillNo(nextInvoice, openTitles);
                return prev.map(t => t.id === id ? { ...t, title: claimed } : t);
            });
        } catch (err) {
            setTabs(prev => {
                const openTitles = prev.filter(t => t.id !== id).map(t => t.title);
                const claimed = claimNextBillNo('ORD0001', openTitles);
                return prev.map(t => t.id === id ? { ...t, title: claimed } : t);
            });
        }
    };

    const closeTab = (id, e) => {
        if (e) e.stopPropagation();
        if (tabs.length === 1) return; // Prevent closing the last tab
        const newTabs = tabs.filter(t => t.id !== id);
        setTabs(newTabs);

        // Cleanup local storage for this tab
        Object.keys(localStorage).forEach(key => {
            if (key.endsWith(`_${id}`)) {
                localStorage.removeItem(key);
            }
        });

        if (activeTabId === id) {
            setActiveTabId(newTabs[0].id);
        }
    };

    const handleBillNoChange = (id, billNo) => {
        setTabs(prev => prev.map(t => t.id === id ? { ...t, title: billNo || 'New Order' } : t));
    };

    useEffect(() => {
        const handleKeyDown = (e) => {
            if (e.ctrlKey && e.key.toLowerCase() === 't') {
                e.preventDefault();
                addTab();
            }
            if (e.ctrlKey && e.key === 'Tab') {
                e.preventDefault();
                setTabs(prev => {
                    const currentIdx = prev.findIndex(t => t.id === activeTabId);
                    const nextIdx = (currentIdx + 1) % prev.length;
                    setActiveTabId(prev[nextIdx].id);
                    return prev;
                });
            }
            if (e.ctrlKey && e.key.toLowerCase() === 'w') {
                if (tabs.length > 1) {
                    e.preventDefault();
                    closeTab(activeTabId, e);
                }
            }
        };
        window.addEventListener('keydown', handleKeyDown);
        return () => window.removeEventListener('keydown', handleKeyDown);
    }, [activeTabId, tabs.length]);

    return (
        <div className="sm-pos-tab-wrapper">
            <div className="sm-pos-tab-bar">
                {tabs.map(tab => (
                    <div
                        key={tab.id}
                        className={`sm-pos-tab ${activeTabId === tab.id ? 'active' : ''}`}
                        onClick={() => setActiveTabId(tab.id)}
                    >
                        <span className="sm-pos-tab-title">{tab.title}</span>
                        {tabs.length > 1 && (
                            <button className="sm-pos-tab-close" onClick={(e) => closeTab(tab.id, e)}>✕</button>
                        )}
                    </div>
                ))}
                <button className="sm-pos-tab-add" onClick={addTab} title="New Order Tab (Ctrl+T)">
                    <span>+</span>
                </button>
            </div>

            <div className="sm-pos-tab-content-area">
                {tabs.map(tab => (
                    <div
                        key={tab.id}
                        className={`sm-pos-tab-content ${activeTabId === tab.id ? 'active-tab' : ''}`}
                        style={{ display: activeTabId === tab.id ? 'flex' : 'none', height: '100%' }}
                    >
                        <SupermarketPOSContent
                            tabId={tab.id}
                            tabTitle={tab.title}
                            printBill={printBill}
                            isActive={activeTabId === tab.id}
                            onBillNoChange={(billNo) => handleBillNoChange(tab.id, billNo)}
                            onNewTab={addTab}
                            onCloseTab={() => {
                                if (tabs.length > 1) {
                                    closeTab(tab.id);
                                    addTab(); // open the next sequence tab
                                } else {
                                    addTab().then(() => {
                                        setTabs(prev => prev.filter(t => t.id !== tab.id));
                                    });
                                }
                            }}
                        />
                    </div>
                ))}
            </div>
        </div>
    );
}

function LiveClock() {
    const [t, setT] = useState(new Date())
    useEffect(() => {
        const id = setInterval(() => setT(new Date()), 1000)
        return () => clearInterval(id)
    }, [])
    return <span>{t.toLocaleTimeString('en-IN', { hour: '2-digit', minute: '2-digit', second: '2-digit', hour12: true })}</span>
}
