import { getUpiPayment, upiQrHtml } from '../utils/upiQr.js'
import UpiQrPreview from '../components/UpiQrPreview.jsx'
import React, { useEffect, useState, useCallback, useRef } from 'react'
import api from '../api/client.js'
import socket from '../api/socket.js'
import { getPrinterSettings, printBill as networkPrintBill } from '../api/printerUtils.js'
import { useAuth } from '../context/AuthContext.jsx'
import { usePOSMode } from '../context/POSModeContext.jsx'
import logo from '../assets/LOGO.jpeg'
import { useTranslation } from 'react-i18next'
import './Simple.css'

import { getDisplayBillNumber } from './useLinePOS.js'
import { filterOrdersForUser, extractBillerMeta, getEmployeeCode } from '../utils/billNumberUtils.js'
import { formatDeviceTime12, formatDeviceDateTime, getDeviceDate } from '../utils/deviceTimeUtils.js'
import InvoicePdfModal from '../components/InvoicePdfModal.jsx'

const STATUS_COLORS = { open: '#f59e0b', preparing: '#f59e0b', ready: '#3b82f6', served: '#8b5cf6', paid: '#22c55e', completed: '#22c55e', cancelled: '#ef4444' }

const getCachedOrdersHistory = () => {
    try {
        const raw = localStorage.getItem('km_cached_orders_history');
        if (raw) {
            const parsed = JSON.parse(raw);
            if (Array.isArray(parsed) && parsed.length > 0) return parsed;
        }
    } catch (_) { }
    return [];
};

export default function OrdersPage() {
    const getDisplayOrderNumber = (order, allOrders = orders) => {
        return getDisplayBillNumber(order, allOrders);
    };

    const { t } = useTranslation()
    const { user } = useAuth()
    const { isRestaurant, isClothing, isMarket, isDairy, isPoultry: isPoultryMode } = usePOSMode()
    const [orders, setOrders] = useState(() => getCachedOrdersHistory())
    const [menuItems, setMenuItems] = useState([])
    const [loading, setLoading] = useState(() => getCachedOrdersHistory().length === 0)
    const [pdfOrder, setPdfOrder] = useState(null)
    const [pdfAutoDownload, setPdfAutoDownload] = useState(true)
    const [viewBillOrder, setViewBillOrder] = useState(null)

    const getOrderCustomerInfo = useCallback((order) => {
        if (!order) return { name: '', phone: '', address: '' };
        let name = order.customerName || order.partyName || order.shopName || (typeof order.customer === 'string' ? order.customer : order.customer?.name) || '';
        let phone = order.customerPhone || order.customerMobile || order.phone || order.contact || order.customer?.phone || '';
        let address = order.customerAddress || order.address || '';

        // Check saved invoice override if edited previously
        const keys = [order.id, order._id, order.billNumber, order.billNo, order.orderNumber, order.offlineId].filter(Boolean);
        for (const k of keys) {
            try {
                const raw = localStorage.getItem(`km_invoice_override_${k}`);
                if (raw) {
                    const parsed = JSON.parse(raw);
                    if (parsed?.partyDetails) {
                        if (!name && parsed.partyDetails.name && parsed.partyDetails.name !== 'WALK-IN CUSTOMER') name = parsed.partyDetails.name;
                        if (!phone && parsed.partyDetails.phone) phone = parsed.partyDetails.phone;
                        if (!address && parsed.partyDetails.address) address = parsed.partyDetails.address;
                    }
                    break;
                }
            } catch (_) { }
        }

        // Check embedded tailoring job notes if present
        if ((!name || !phone) && order.notes && typeof order.notes === 'string' && order.notes.includes('||TAILORING_JOB:')) {
            try {
                const m = order.notes.match(/\|\|TAILORING_JOB:(.*?)\|\|/);
                if (m && m[1]) {
                    const tj = JSON.parse(m[1]);
                    if (!name && tj.customerName) name = tj.customerName;
                    if (!phone && tj.customerPhone) phone = tj.customerPhone;
                }
            } catch (_) { }
        }

        return {
            name: String(name || '').trim(),
            phone: String(phone || '').trim(),
            address: String(address || '').trim()
        };
    }, []);

    // Print Queue logic
    const queueRef = useRef([]);
    const isPrintingRef = useRef(false);

    // Print language modal
    const [showPrintLangModal, setShowPrintLangModal] = useState(false)
    const [pendingPrintOrder, setPendingPrintOrder] = useState(null)

    // Filters
    const [filterDate, setFilterDate] = useState('')
    const [filterType, setFilterType] = useState('All')
    const [filterStatus, setFilterStatus] = useState('All')
    const [filterEmployee, setFilterEmployee] = useState('All')
    const [searchTerm, setSearchTerm] = useState('')

    const loadOrders = useCallback(() => {
        setLoading(prev => orders.length === 0 ? true : prev)
        const params = new URLSearchParams()
        params.append('limit', '250')
        if (filterDate) params.append('date', filterDate)
        if (filterType !== 'All') params.append('orderType', filterType)
        if (filterStatus !== 'All') params.append('status', filterStatus)

        api.get(`/orders/history?${params.toString()}`).then(async r => {
            let fetched = r.data.data?.orders || [];

            // Auto fallback: If date filter was set but returned 0 items, try fetching all recent orders
            if (fetched.length === 0 && filterDate && filterType === 'All' && filterStatus === 'All' && !searchTerm) {
                try {
                    const fallbackRes = await api.get('/orders/history?limit=100');
                    const fallbackItems = fallbackRes.data.data?.orders || [];
                    if (fallbackItems.length > 0) {
                        fetched = fallbackItems;
                    }
                } catch (_) { }
            }

            try {
                // Merge offline queue orders from OfflineSyncService (Line POS offline bills)
                const rawQueue = localStorage.getItem('km_offline_orders_queue');
                if (rawQueue) {
                    const queueList = JSON.parse(rawQueue);
                    const queueOnly = queueList.filter(qo => !fetched.some(fb =>
                        fb.orderNumber === qo.orderNumber ||
                        fb.billNumber === qo.billNumber ||
                        (fb.notes && qo.billNumber && fb.notes.includes(`||BILLNO:${qo.billNumber}||`))
                    ));
                    const formattedQueue = queueOnly.map(qo => ({
                        ...qo,
                        source: qo.source || 'line_pos',
                        orderType: qo.orderType || 'LINE_POS',
                        status: qo.status || 'PAID',
                        items: (qo.items || []).map(i => ({
                            name: i.name || i.itemName || 'Item',
                            price: i.price || i.rate || 0,
                            quantity: i.quantity || i.qty || 1,
                            itemType: i.itemType,
                            isReturn: i.isReturn,
                            isFree: i.isFree,
                        }))
                    }));
                    fetched = [...formattedQueue, ...fetched];
                }
            } catch (e) { console.warn('Failed merging offline queue orders', e); }

            try {
                const rawLocal = localStorage.getItem('poultry_history_bills');
                if (rawLocal) {
                    const localBills = JSON.parse(rawLocal);
                    const localOnly = localBills.filter(lb => !fetched.some(fb => fb.orderNumber === lb.billNumber || fb.billNumber === lb.billNumber || fb.notes?.includes(`||BILLNO:${lb.billNumber}||`)));
                    const formattedLocal = localOnly.map(lb => ({
                        _id: lb._id,
                        id: lb.id,
                        orderNumber: lb.billNumber,
                        billNumber: lb.billNumber,
                        source: 'poultry',
                        orderType: 'takeaway',
                        status: lb.status === 'PENDING' ? 'PENDING' : 'PAID',
                        total: lb.total,
                        items: (lb.items || []).map(i => ({
                            menuItemId: i.menuItemId,
                            name: i.itemName || i.name || 'Item',
                            price: i.rate || i.price || 0,
                            quantity: i.quantity || i.qty || 0,
                            amount: i.amount
                        })),
                        createdAt: lb.createdAt || new Date().toISOString(),
                        paymentMethod: lb.paymentMethod || 'CASH',
                        notes: lb.notes || `||BILLNO:${lb.billNumber}||`
                    }));

                    fetched = [...formattedLocal, ...fetched];
                }
            } catch (e) { console.warn('Failed merging offline poultry bills', e); }

            // Normalize bills that contain ||BILLDATE:...||
            fetched = fetched.map(o => {
                let bDate = o.billDate || o.orderDate;
                if (!bDate && o.notes && typeof o.notes === 'string') {
                    const m = o.notes.match(/\|\|BILLDATE:(.*?)\|\|/);
                    if (m && m[1]) bDate = m[1].trim();
                }
                if (bDate && /^\d{4}-\d{2}-\d{2}$/.test(bDate)) {
                    const d = getDeviceDate({ ...o, billDate: bDate });
                    return {
                        ...o,
                        billDate: bDate,
                        orderDate: bDate,
                        createdAt: d.toISOString(),
                        deviceDateTime: d.toISOString(),
                        deviceTimestamp: d.getTime(),
                    };
                }
                return o;
            });

            if (filterDate) {
                fetched = fetched.filter(o => {
                    const bDate = o.billDate || o.orderDate || (o.createdAt ? o.createdAt.slice(0, 10) : '');
                    return bDate === filterDate;
                });
            }

            fetched.sort((a, b) => new Date(b.createdAt) - new Date(a.createdAt));
            setOrders(fetched);
            try {
                if (fetched.length > 0) {
                    localStorage.setItem('km_cached_orders_history', JSON.stringify(fetched.slice(0, 100)));
                }
            } catch (_) { }
        }).catch(() => { }).finally(() => setLoading(false))
    }, [filterDate, filterType, filterStatus])

    useEffect(() => {
        loadOrders()

        // Socket listener for real-time updates
        const restaurantId = user?._id || user?.parentOwnerId;
        if (socket && restaurantId) {
            const joinRoom = () => socket.emit('join:restaurant', String(restaurantId));
            if (socket.connected) joinRoom();
            socket.on('connect', joinRoom);

            // Refresh on any relevant update
            const refresh = () => loadOrders();
            socket.on('kot:new', refresh);
            socket.on('kot:update', refresh);
            socket.on('kot:statusUpdate', refresh);
            socket.on('billing:newRequest', refresh);
            socket.on('billing:printed', refresh);

            window.addEventListener('offline-sync-completed', refresh);

            return () => {
                socket.off('connect', joinRoom);
                socket.off('kot:new', refresh);
                socket.off('kot:update', refresh);
                socket.off('kot:statusUpdate', refresh);
                socket.off('billing:newRequest', refresh);
                socket.off('billing:printed', refresh);
                window.removeEventListener('offline-sync-completed', refresh);
            }
        } else {
            const refresh = () => loadOrders();
            window.addEventListener('offline-sync-completed', refresh);
            return () => window.removeEventListener('offline-sync-completed', refresh);
        }
    }, [loadOrders, user]);

    useEffect(() => {
        api.get('/menu').then(res => {
            const items = res.data.data?.menuItems || res.data.data?.items || []
            setMenuItems(items)
        }).catch(() => { })
    }, [])

    // Print bill directly without language modal prompt
    const handlePrintClick = async (order) => {
        const printerSettings = getPrinterSettings();
        const connectionType = printerSettings.connectionType;
        const printLang = localStorage.getItem('printLanguage') || 'en';

        if (connectionType === 'network' || !connectionType) {
            printBill(order, printLang);
        } else {
            try {
                const res = await networkPrintBill(order, { connectionType, printLang });
                if (res && res.success === false && !res.cancelled) {
                    console.warn('Thermal print failed, falling back to browser print:', res.message);
                    printBill(order, printLang);
                }
            } catch (err) {
                console.warn('Thermal print error, falling back to browser print:', err);
                printBill(order, printLang);
            }
        }
    };

    const printBill = (order, printLang = 'en') => {
        const restaurantName = user?.restaurantName || 'RESTAURANT';
        const logoUrl = user?.logo ? (user.logo.startsWith('http') ? user.logo : window.location.origin + user.logo) : (logo.startsWith('http') ? logo : window.location.origin + logo);
        const logoImg = `<img src="${logoUrl}" class="logo" alt="logo" />`;

        const newJobs = [
            { order, type: 'CUSTOMER COPY', isKot: false, printLang },
            { order, type: 'KITCHEN COPY', isKot: true, printLang }
        ];

        queueRef.current.push(...newJobs);

        if (!isPrintingRef.current) {
            processQueue(logoImg, restaurantName);
        }
    };

    const processQueue = async (logoImg, restaurantName) => {
        if (isPrintingRef.current || queueRef.current.length === 0) return;
        isPrintingRef.current = true;

        const printIframe = document.getElementById('orders-print-iframe');
        if (!printIframe) {
            console.error('Print iframe not found');
            isPrintingRef.current = false;
            return;
        }
        const printWindow = printIframe.contentWindow || printIframe.contentDocument;
        const kmUser = JSON.parse(localStorage.getItem('km_user') || '{}');
        const darknessLevel = Number(kmUser.printerDarkness || 50);
        const darknessCss = darknessLevel <= 25
            ? '* { font-weight: 400 !important; -webkit-text-stroke: 0 !important; } body { font-weight: 400 !important; color: #333 !important; } h2, h3, th, td, div, span, .bold, .total { font-weight: 500 !important; color: #222 !important; }'
            : darknessLevel >= 100
                ? '* { font-weight: 900 !important; -webkit-text-stroke: 0.5px #000 !important; } body { font-weight: 900 !important; color: #000 !important; }'
                : darknessLevel >= 75
                    ? '* { font-weight: 800 !important; } body { font-weight: 800 !important; color: #000 !important; }'
                    : 'body { font-weight: 500; color: #000; }';

        while (queueRef.current.length > 0) {
            const job = queueRef.current.shift();
            const { order, type, isKot, printLang = 'en' } = job;
            const displayName = order.tableNumber || (order.tokenNumber ? `Token ${order.tokenNumber}` : 'Takeaway');

            const getBillBody = () => {
                const items = order.items || [];
                const totalItemsCount = items.reduce((acc, item) => acc + item.quantity, 0);
                const rawConfiguredTax = user?.gstPercentage !== undefined && user?.gstPercentage !== null && user?.gstPercentage !== ''
                    ? user.gstPercentage
                    : (user?.taxRate !== undefined && user?.taxRate !== null && user?.taxRate !== '' ? user.taxRate : null);
                const taxRate = rawConfiguredTax !== null && !isNaN(Number(rawConfiguredTax)) ? Number(rawConfiguredTax) : 0;
                const sgstPct = taxRate / 2;
                const cgstPct = taxRate / 2;
                const effectiveTaxType = order.taxType || user?.taxType || 'Inclusive';
                const isPrintWithGst = (order.taxAmount !== undefined ? order.taxAmount > 0 : true) && taxRate > 0;

                const originalSubtotal = items.reduce((s, item) => {
                    const price = parseFloat(item.price || 0);
                    const qty = parseFloat(item.quantity || 0);
                    let basePrice;
                    if (isPrintWithGst) {
                        if (effectiveTaxType === 'Exclusive') {
                            basePrice = price;
                        } else {
                            const itemTaxRate = typeof item.taxRate === 'number' ? item.taxRate : taxRate;
                            basePrice = price / (1 + itemTaxRate / 100);
                        }
                    } else {
                        basePrice = price;
                    }
                    return s + (basePrice * qty);
                }, 0);

                const discountRate = order.discountPct !== undefined
                    ? (parseFloat(order.discountPct) || 0)
                    : (originalSubtotal > 0 ? (parseFloat(order.discountAmount || 0) / originalSubtotal) * 100 : 0);

                const discountAmount = originalSubtotal * (discountRate / 100);
                const netSubtotal = originalSubtotal - discountAmount;
                const taxableSubtotal = netSubtotal;

                let totalGstAmount = 0;
                if (isPrintWithGst) {
                    items.forEach(item => {
                        const price = parseFloat(item.price || 0);
                        const qty = parseFloat(item.quantity || 0);
                        const itemTaxRate = typeof item.taxRate === 'number' ? item.taxRate : taxRate;
                        const finalItemPrice = price * (1 - discountRate / 100);

                        if (effectiveTaxType === 'Inclusive') {
                            const itemBaseRate = finalItemPrice / (1 + itemTaxRate / 100);
                            totalGstAmount += (finalItemPrice - itemBaseRate) * qty;
                        } else {
                            totalGstAmount += finalItemPrice * (itemTaxRate / 100) * qty;
                        }
                    });
                }

                const sgstAmount = totalGstAmount / 2;
                const cgstAmount = totalGstAmount / 2;

                const extraChargesTotal = order.extraCharges ? order.extraCharges.reduce((s, c) => s + Number(c.amount || 0), 0) : 0;
                const grandTotal = (netSubtotal + totalGstAmount + extraChargesTotal).toFixed(2);

                return `
                <div class="${isKot ? 'kot-section' : 'customer-section'}">
                    <div class="header center">
                        <div style="font-size: 11px; margin-bottom: 2px; border: 1px solid #000; display: inline-block; padding: 1px 5px; font-weight: bold;">${type}</div>
                        <br/>
                        ${logoImg}
                        <div class="bold" style="font-size: 20px; text-transform: uppercase; margin: 3px 0; font-weight: bold;">${restaurantName}</div>
                        ${(!isKot && isPrintWithGst) ? `<div style="font-size: 15px; margin-bottom: 3px; font-weight: normal;">GSTIN: ${user?.gstNumber || 'N/A'}</div>` : ''}
                        <div style="border-top: 1px solid #000; border-bottom: 1px solid #000; margin: 4px 0; padding: 3px 0;">
                            <div style="display: flex; justify-content: space-between; font-size: 15px; padding: 0 5px; font-weight: normal;">
                                <span>Bill No: <span>${getDisplayOrderNumber(order)}</span></span>
                                ${isRestaurant ? `<span>Table: <span>${displayName}</span></span>` : `<span>Mode: <span>${isClothing ? 'Clothing' : isMarket ? 'Supermarket' : isDairy ? 'Dairy' : isPoultryMode ? 'Poultry' : 'Counter'}</span></span>`}
                            </div>
                        </div>
                        <div style="font-size: 15px; font-weight: normal;">Date: ${formatDeviceDateTime(order)}</div>
                        ${(!isKot && (order.customerName || order.customerPhone)) ? `
                        <div style="text-align: left; font-size: 14px; padding: 3px 5px 0; border-top: 1px dashed #000; margin-top: 3px;">
                            ${order.customerName ? `<div>Customer: <strong>${order.customerName}</strong></div>` : ''}
                            ${order.customerPhone ? `<div>Contact: <strong>${order.customerPhone}</strong></div>` : ''}
                        </div>` : ''}
                    </div>
                    <table>
                        <thead>
                            <tr style="border-bottom: 1px solid #000; font-size: ${printLang === 'ta' ? '12px' : '15px'}; font-weight: bold;">
                                <th style="text-align: left; width: 42%;">${printLang === 'ta' ? 'பொருள்' : 'Item'}</th>
                                <th style="text-align: center; width: 15%;">${printLang === 'ta' ? 'அளவு' : 'Qty'}</th>
                                ${!isKot ? `<th style="text-align: right; width: 18%;">${printLang === 'ta' ? 'விலை' : 'Price'}</th>` : ''}
                                ${!isKot ? `<th style="text-align: right; width: 25%;">${printLang === 'ta' ? 'தொகை' : 'Amt'}</th>` : ''}
                            </tr>
                        </thead>
                        <tbody>
                            ${items.map((c, index) => {
                    const matchedMenu = menuItems.find(m => String(m._id) === String(c.menuItemId));
                    const tName = c.tamilName || (matchedMenu ? matchedMenu.tamilName : null);
                    let displayName = (printLang === 'ta' && tName) ? tName : (c.name || '');

                    const rawName = String(c.name || '');
                    const isFr = c.itemType === 'FREE' || c.isFree || c.type === 'FREE' || rawName.toLowerCase().includes('(free)');
                    const isRet = c.itemType === 'RETURN' || c.isReturn || c.type === 'RETURN' || rawName.toLowerCase().includes('(return)') || (Number(c.quantity || c.qty || 0) < 0);

                    if (isRet && !displayName.toLowerCase().includes('(return)')) {
                        displayName += printLang === 'ta' ? ' (திரும்ப பெறப்பட்டது)' : ' (RETURN)';
                    } else if (isFr && !displayName.toLowerCase().includes('(free)')) {
                        displayName += printLang === 'ta' ? ' (இலவசம்)' : ' (FREE)';
                    }

                    const rawQty = Math.abs(parseFloat(c.quantity || c.qty || 1));
                    const displayQty = isRet ? `-${rawQty}` : rawQty;

                    let itemBaseRate, rowTotal;
                    if (isPrintWithGst) {
                        const finalItemPrice = parseFloat(c.price || 0) * (1 - discountRate / 100);
                        const itemTaxRate = typeof c.taxRate === 'number' ? c.taxRate : taxRate;
                        if (effectiveTaxType === 'Exclusive') {
                            itemBaseRate = finalItemPrice;
                        } else {
                            itemBaseRate = finalItemPrice / (1 + itemTaxRate / 100);
                        }
                        rowTotal = isFr ? 0 : (isRet ? -(itemBaseRate * rawQty) : (itemBaseRate * rawQty));
                    } else {
                        const finalItemPrice = parseFloat(c.price || 0) * (1 - discountRate / 100);
                        itemBaseRate = finalItemPrice;
                        rowTotal = isFr ? 0 : (isRet ? -(itemBaseRate * rawQty) : (itemBaseRate * rawQty));
                    }

                    return `
                                <tr>
                                    <td style="padding: 2px 0; font-size: ${printLang === 'ta' ? '12px' : '14px'}; font-weight: bold; padding-right: 2px;">${displayName}</td>
                                    <td style="padding: 2px 0; text-align: center; font-size: ${printLang === 'ta' ? '12px' : '14px'}; font-weight: normal;">${displayQty}</td>
                                    ${!isKot ? `<td style="padding: 2px 0; text-align: right; font-size: ${printLang === 'ta' ? '12px' : '14px'}; font-weight: normal;">${itemBaseRate.toFixed(2)}</td>` : ''}
                                    ${!isKot ? `<td style="padding: 2px 0; text-align: right; font-size: ${printLang === 'ta' ? '12px' : '14px'}; font-weight: normal;">${rowTotal.toFixed(2)}</td>` : ''}
                                </tr>
                                `;
                }).join('')}
                        </tbody>
                    </table>
                    ${!isKot ? `
                        <div class="total-section" style="font-size: 15px; font-weight: normal;">
                            <div style="display: flex; justify-content: space-between; margin-bottom: 2px;">
                                <span>${printLang === 'ta' ? 'மொத்தம்' : 'Gross Total'}:</span>
                                <span>&#8377;${originalSubtotal.toFixed(2)}</span>
                            </div>
                            ${discountAmount > 0 ? `
                            <div style="display: flex; justify-content: space-between; margin-bottom: 2px; color: #555;">
                                <span>Discount (${discountRate.toFixed(2)}%):</span>
                                <span>-&#8377;${discountAmount.toFixed(2)}</span>
                            </div>
                            ` : ''}
                            ${order.extraCharges?.length > 0 ? order.extraCharges.map(charge => `
                            <div style="display: flex; justify-content: space-between; margin-bottom: 2px;">
                                <span>${charge.name}:</span>
                                <span>&#8377;${charge.amount.toFixed(2)}</span>
                            </div>
                            `).join('') : ''}
                            ${isPrintWithGst ? `
                            <div style="display: flex; justify-content: space-between; margin-bottom: 2px; font-size: 12px; border-top: 1px dotted #ccc; padding-top: 2px;">
                                <span>Taxable Value:</span>
                                <span>&#8377;${taxableSubtotal.toFixed(2)}</span>
                            </div>
                            <div style="display: flex; justify-content: space-between; margin-bottom: 2px; font-size: 12px;">
                                <span>SGST (${sgstPct.toFixed(1)}%):</span>
                                <span>&#8377;${sgstAmount.toFixed(2)}</span>
                            </div>
                            <div style="display: flex; justify-content: space-between; margin-bottom: 2px; font-size: 12px;">
                                <span>CGST (${cgstPct.toFixed(1)}%):</span>
                                <span>&#8377;${cgstAmount.toFixed(2)}</span>
                            </div>
                            ` : ''}
                            <div style="display: flex; justify-content: space-between; font-size: 16px; font-weight: bold; margin-top: 5px; border-top: 1px solid #000; padding-top: 3px;">
                                <span>${printLang === 'ta' ? 'மொத்த தொகை' : 'GRAND TOTAL'}:</span>
                                <span>&#8377;${grandTotal}</span>
                            </div>
                        </div>
                        <div style="margin-top: 8px; font-size: 12px; border-top: 1px dashed #ccc; padding-top: 5px;">
                            <div style="font-weight: bold; margin-bottom: 2px;">${printLang === 'ta' ? 'மொத்த பொருட்கள்' : 'Total Items'}: ${totalItemsCount}</div>
                            <div>${printLang === 'ta' ? 'கட்டண முறை' : 'Payment'}: <span class="bold">${order.paymentMethod?.toUpperCase() || 'CASH'}</span></div>
                        </div>
                        ${upiQrHtml(getUpiPayment(grandTotal, order.orderNumber, order.paidAmount))}
                        <div class="footer center">
                            <div class="bold" style="font-size: 14px; margin-bottom: 3px;">${printLang === 'ta' ? 'நன்றி! மீண்டும் வாருங்கள்' : 'Thank You! Visit Again'}</div>
                            <div class="software-ref">Software by ProBloom</div>
                        </div>
                    ` : `
                        <div class="footer center" style="margin-top: 5px; border-top: 1px dashed #000; padding-top: 5px;">
                            <div style="font-weight: bold; margin-bottom: 2px;">Total Items: ${totalItemsCount}</div>
                            <div class="bold" style="font-size: 16px;">ORDER REF: #${getDisplayOrderNumber(order)}</div>
                            <div style="font-size: 11px; margin-top: 3px; font-weight: bold;">(KITCHEN COPY)</div>
                        </div>
                    `}
                </div>
                `;
            };

            const billHTML = `
                <html>
                <head>
                    <title>Bill - ${displayName}</title>
                    <style>
                        @page { margin: 0; size: 80mm auto; }
                        body { 
                            font-family: 'Mukta Malar', 'Latha', system-ui, -apple-system, sans-serif; 
                            width: 72mm; 
                            margin: 0 auto;
                            padding: 2mm 0;
                            box-sizing: border-box;
                            font-size: ${printLang === 'ta' ? '12px' : '14px'};
                            color: #000;
                            overflow-x: hidden;
                            line-height: 1.2;
                            ${darknessCss}
                        }
                        .center { text-align: center; }
                        .bold { font-weight: bold; }
                        .header { margin-bottom: 5px; padding: 2px 0; }
                        table { width: 100%; table-layout: fixed; border-collapse: collapse; margin: 5px 0; }
                        th, td { padding: 0 2px; word-wrap: break-word; overflow-wrap: break-word; }
                        .total-section { border-top: 1px dashed #000; padding: 5px 10px; margin-top: 5px; }
                        .footer { margin-top: 10px; border-top: 1px dashed #000; padding: 5px 10px; font-size: 11px; }
                        .logo { max-height: 55px; max-width: 140px; margin-bottom: 2px; object-fit: contain; }
                        .software-ref { font-size: 9px; margin-top: 5px; color: #444; border-top: 1px dotted #ccc; padding-top: 3px; }
                        @media print { body { width: 80mm; } }
                    </style>
                </head>
                <body>
                    ${getBillBody()}
                </body>
                </html>
            `;

            printWindow.document.open();
            printWindow.document.write(billHTML);
            printWindow.document.close();

            await new Promise(resolve => {
                const img = printWindow.document.querySelector('img');
                if (img && !img.complete) {
                    img.onload = resolve;
                    img.onerror = resolve;
                    setTimeout(resolve, 1000);
                } else {
                    setTimeout(resolve, 300);
                }
            });

            printWindow.print();
            await new Promise(resolve => setTimeout(resolve, 500));
        }

        isPrintingRef.current = false;
    }

    const handleA4Invoice = (order, autoDl = true) => {
        setPdfAutoDownload(autoDl);
        setPdfOrder(order);
    };

    const handleWhatsApp = (order) => {
        const cust = getOrderCustomerInfo(order);
        const text = `*${user?.restaurantName || 'STORE'}*\n\nBill #${getDisplayOrderNumber(order)}${cust.name ? `\nCustomer: ${cust.name}` : ''}\nAmount: ₹${(order.total || order.totalAmount || 0).toFixed(2)}\nStatus: ${order.status}\n\nThank you for your purchase!`;
        const phone = (cust.phone || order.customerPhone || '').replace(/\D/g, '');
        const cleanPhone = phone.length === 10 ? `91${phone}` : phone;
        const url = `https://wa.me/${cleanPhone}?text=${encodeURIComponent(text)}`;
        window.open(url, '_blank');
    };

    const handleDeleteOrder = async (order) => {
        const orderId = order._id || order.id;
        const orderNo = getDisplayOrderNumber(order);
        if (!window.confirm(`Are you sure you want to delete bill #${orderNo}? This will restore stock levels for all items and permanently delete the record.`)) return;
        try {
            if (orderId && !String(orderId).startsWith('offline_')) {
                try {
                    await api.delete(`/orders/${orderId}`);
                } catch (apiErr) {
                    console.warn("Backend order delete failed or item is local-only:", apiErr);
                }
            }

            // Clean from km_offline_orders_queue
            try {
                const rawQueue = localStorage.getItem('km_offline_orders_queue');
                if (rawQueue) {
                    const queueList = JSON.parse(rawQueue);
                    const filtered = queueList.filter(q => q.orderNumber !== orderNo && q.billNumber !== orderNo && q._id !== orderId && q.id !== orderId);
                    localStorage.setItem('km_offline_orders_queue', JSON.stringify(filtered));
                }
            } catch (e) { console.warn("Failed clearing order from km_offline_orders_queue", e); }

            // Clean from poultry_history_bills
            try {
                const rawLocal = localStorage.getItem('poultry_history_bills');
                if (rawLocal) {
                    const localBills = JSON.parse(rawLocal);
                    const filtered = localBills.filter(b => b.billNumber !== orderNo && b.orderNumber !== orderNo && b._id !== orderId && b.id !== orderId);
                    localStorage.setItem('poultry_history_bills', JSON.stringify(filtered));
                }
            } catch (e) { console.warn("Failed clearing order from poultry_history_bills", e); }

            // Clean from poultry_paid_bills
            try {
                const rawPaid = localStorage.getItem('poultry_paid_bills');
                if (rawPaid) {
                    const paidMap = JSON.parse(rawPaid);
                    delete paidMap[orderNo];
                    delete paidMap[orderId];
                    localStorage.setItem('poultry_paid_bills', JSON.stringify(paidMap));
                }
            } catch (e) { }

            alert("Bill deleted successfully");
            loadOrders();
        } catch (err) {
            console.error(err);
            alert("Failed to delete bill: " + (err.response?.data?.message || err.message));
        }
    };

    const isOwnerOrManager = user?.role === 'owner' || user?.role === 'manager' || user?.role === 'stakeholder' || user?.isProBloomAdmin;
    const userFiltered = filterOrdersForUser(orders, user);
    const employeeFiltered = filterEmployee === 'All'
        ? userFiltered
        : userFiltered.filter(o => extractBillerMeta(o).billerName === filterEmployee);

    const normalizedSearch = searchTerm.trim().toLowerCase();
    const displayedOrders = !normalizedSearch
        ? employeeFiltered
        : employeeFiltered.filter(o => {
            const cust = getOrderCustomerInfo(o);
            const billNo = String(getDisplayOrderNumber(o, orders) || '').toLowerCase();
            const rawOrderNo = String(o.orderNumber || o.billNumber || '').toLowerCase();
            const tokenNo = String(o.tokenNumber || '').toLowerCase();
            const biller = String(extractBillerMeta(o).billerName || '').toLowerCase();
            const itemMatch = (o.items || []).some(it => String(it.name || it.itemName || '').toLowerCase().includes(normalizedSearch));
            return (
                cust.name.toLowerCase().includes(normalizedSearch) ||
                cust.phone.toLowerCase().includes(normalizedSearch) ||
                billNo.includes(normalizedSearch) ||
                rawOrderNo.includes(normalizedSearch) ||
                tokenNo.includes(normalizedSearch) ||
                biller.includes(normalizedSearch) ||
                itemMatch
            );
        });

    return (
        <div className="simple-page order-history-page">
            <div className="orders-page-header">
                <div className="header-top">
                    <div>
                        <h1 className="page-title">{t('orders.title')}</h1>
                        <p className="page-subtitle">
                            {isOwnerOrManager ? 'Track and manage past sales across all channels' : 'Your billed sales history for this account'}
                        </p>
                    </div>
                    <div className="stats-pill">
                        <span className="stats-number">{displayedOrders.length}</span>
                        <span className="stats-label">{displayedOrders.length === 1 ? 'Sale Found' : 'Sales Found'}</span>
                    </div>
                </div>

                <div className="filters-container">
                    <div className="filter-group">
                        <label style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                            <span>Date</span>
                            {filterDate && (
                                <button
                                    onClick={() => setFilterDate('')}
                                    style={{
                                        border: 'none',
                                        background: 'none',
                                        color: '#ef4444',
                                        cursor: 'pointer',
                                        fontSize: '11px',
                                        padding: '0 4px',
                                        fontWeight: '600'
                                    }}
                                    title="Show all history without date filter"
                                >
                                    Clear
                                </button>
                            )}
                        </label>
                        <div className="input-wrapper">
                            <span className="input-icon">📅</span>
                            <input
                                type="date"
                                value={filterDate}
                                onChange={(e) => setFilterDate(e.target.value)}
                                className="filter-input"
                            />
                        </div>
                    </div>

                    <div className="filter-group" style={{ minWidth: '220px' }}>
                        <label>Search Customer / Phone</label>
                        <div className="input-wrapper">
                            <span className="input-icon">🔍</span>
                            <input
                                type="text"
                                placeholder="Enter name, phone, or bill #"
                                value={searchTerm}
                                onChange={(e) => setSearchTerm(e.target.value)}
                                className="filter-input"
                            />
                        </div>
                    </div>

                    {(user?.businessType === 'restaurant' && isRestaurant) && (
                        <div className="filter-group">
                            <label>Order Type</label>
                            <div className="input-wrapper">
                                <span className="input-icon">🍽️</span>
                                <select
                                    value={filterType}
                                    onChange={(e) => setFilterType(e.target.value)}
                                    className="filter-input"
                                >
                                    <option value="All">All Types</option>
                                    <option value="LINE_POS">🚚 Line POS</option>
                                    <option value="takeaway">🥡 Takeaway</option>
                                    <option value="dine-in">Dine-In</option>
                                </select>
                            </div>
                        </div>
                    )}

                    <div className="filter-group">
                        <label>Status</label>
                        <div className="input-wrapper">
                            <span className="input-icon">📌</span>
                            <select
                                value={filterStatus}
                                onChange={(e) => setFilterStatus(e.target.value)}
                                className="filter-input"
                            >
                                <option value="All">All Status</option>
                                <option value="paid">Paid</option>
                                <option value="cancelled">Cancelled</option>
                            </select>
                        </div>
                    </div>

                    {isOwnerOrManager && (
                        <div className="filter-group">
                            <label>Employee / Biller</label>
                            <div className="input-wrapper">
                                <span className="input-icon">👤</span>
                                <select
                                    value={filterEmployee}
                                    onChange={(e) => setFilterEmployee(e.target.value)}
                                    className="filter-input"
                                >
                                    <option value="All">All Staff / Owner</option>
                                    {Array.from(new Set(orders.map(o => extractBillerMeta(o).billerName).filter(Boolean))).map(empName => (
                                        <option key={empName} value={empName}>👤 {empName}</option>
                                    ))}
                                </select>
                            </div>
                        </div>
                    )}

                    <div className="filter-group filter-action" style={{ display: 'flex', gap: '10px' }}>
                        <button onClick={loadOrders} className="refresh-btn">
                            <span className="btn-icon">↻</span> Refresh
                        </button>
                        {isOwnerOrManager && (
                            <button
                                onClick={async () => {
                                    if (!window.confirm("Are you sure you want to CLEAR ALL order history? This action cannot be undone.")) return;
                                    if (!window.confirm("FINAL WARNING: This will PERMANENTLY DELETE all orders for your restaurant. Proceed?")) return;
                                    try {
                                        await api.delete('/orders/history/clear');
                                    } catch (e) {
                                        console.warn("Backend history clear notice:", e);
                                    }
                                    try {
                                        localStorage.removeItem('km_offline_orders_queue');
                                        localStorage.removeItem('poultry_history_bills');
                                        localStorage.removeItem('poultry_paid_bills');
                                        localStorage.removeItem('km_offline_orders_counter');
                                    } catch (e) { }
                                    alert("Order history cleared successfully");
                                    setOrders([]);
                                }}
                                className="refresh-btn"
                                style={{ background: '#ef4444', borderColor: '#ef4444', color: '#fff' }}
                            >
                                <span className="btn-icon">🗑️</span> Clear All
                            </button>
                        )}
                    </div>
                </div>
            </div>

            {loading ? (
                <div className="loading-state">
                    <div className="spinner"></div>
                    <p>Loading your orders...</p>
                </div>
            ) : (
                <div className="orders-grid">
                    {displayedOrders.length === 0 ? (
                        <div className="empty-state">
                            <div className="empty-icon">📭</div>
                            <h3>No Orders Found</h3>
                            <p>Try adjusting your filters to see more results.</p>
                        </div>
                    ) : (
                        displayedOrders.map(o => {
                            const isLinePos = o.orderType?.toUpperCase() === 'LINE_POS' || o.source === 'line_pos' || o.tableNumber?.startsWith('SHOP-');
                            const isPoultry = isPoultryMode || o.source === 'poultry' || o.orderType === 'POULTRY_POS';
                            const isClothingOrder = isClothing || o.source === 'clothing' || o.orderType?.toUpperCase() === 'CLOTHING_POS';
                            const isMarketOrder = isMarket || o.source === 'supermarket' || o.orderType?.toUpperCase() === 'SUPERMARKET_POS';
                            const isDairyOrder = isDairy || o.source === 'dairy' || o.orderType?.toUpperCase() === 'DAIRY_POS';
                            const billNo = getDisplayOrderNumber(o);
                            const billerMeta = extractBillerMeta(o);
                            const custInfo = getOrderCustomerInfo(o);

                            const orderTypeLabel = isLinePos ? '🚚 Line POS'
                                : isPoultry ? '🐔 Poultry'
                                : isClothingOrder ? '👗 Clothing'
                                : isMarketOrder ? '🛒 Supermarket'
                                : isDairyOrder ? '🥛 Dairy'
                                : o.orderType?.toLowerCase() === 'takeaway' ? '🥡 Takeaway'
                                : isRestaurant ? '🍽️ Dine-In'
                                : '🧾 Counter Sale';

                            return (
                                <div key={o._id || o.id} className="modern-order-card" style={{
                                    borderLeft: `4px solid ${STATUS_COLORS[o.status?.toLowerCase()] || 'var(--accent)'}`,
                                    border: `1px solid ${STATUS_COLORS[o.status?.toLowerCase()] || 'var(--accent)'}`
                                }}>
                                    <div className="card-header">
                                        <div className="card-header-left" style={{ display: 'flex', flexDirection: 'column', gap: '4px' }}>
                                            <div style={{ display: 'flex', alignItems: 'center', gap: '6px', flexWrap: 'wrap' }}>
                                                <span className={`type-badge ${isLinePos ? 'line-pos' : isPoultry ? 'poultry' : (isClothingOrder || isMarketOrder || isDairyOrder) ? 'takeaway' : (o.orderType || 'takeaway')}`}>
                                                    {orderTypeLabel}
                                                </span>
                                                <span style={{ fontSize: '11px', background: 'rgba(59, 130, 246, 0.1)', color: '#3b82f6', border: '1px solid rgba(59, 130, 246, 0.3)', padding: '2px 8px', borderRadius: '12px', fontWeight: 600 }}>
                                                    👤 Biller: {billerMeta.billerName} {billerMeta.employeeCode ? `(${billerMeta.employeeCode})` : ''}
                                                </span>
                                            </div>
                                            <h3 className="table-identifier">
                                                {isLinePos ? `🚚 ${o.customerName || 'Distributor'} — Bill #${billNo}` :
                                                    isPoultry ? `🐔 Poultry — Bill #${billNo}` :
                                                        (user?.businessType === 'restaurant' && isRestaurant) ? (o.tableNumber ? o.tableNumber : (o.tokenNumber ? `Token ${o.tokenNumber}` : `Bill #${billNo}`)) :
                                                            `Bill #${billNo}`}
                                            </h3>
                                        </div>
                                        <span className="time-badge">
                                            {formatDeviceTime12(o)}
                                        </span>
                                    </div>

                                    <div className="card-body">
                                        {(custInfo.name || custInfo.phone) && (
                                            <div style={{
                                                display: 'flex',
                                                flexWrap: 'wrap',
                                                gap: '10px',
                                                alignItems: 'center',
                                                marginBottom: '10px',
                                                padding: '6px 10px',
                                                borderRadius: '8px',
                                                background: 'var(--surface-2, rgba(15, 23, 42, 0.04))',
                                                border: '1px solid var(--border, rgba(148, 163, 184, 0.2))',
                                                fontSize: '12.5px'
                                            }}>
                                                {custInfo.name && (
                                                    <span style={{ fontWeight: 700, color: 'var(--text-primary)' }}>
                                                        👤 {custInfo.name}
                                                    </span>
                                                )}
                                                {custInfo.phone && (
                                                    <span style={{ color: 'var(--text-secondary)', fontWeight: 600 }}>
                                                        📞 {custInfo.phone}
                                                    </span>
                                                )}
                                            </div>
                                        )}
                                        <div className="items-summary">
                                            <span className="items-count">{o.items?.length || 0} {o.items?.length === 1 ? 'Item' : 'Items'}</span>
                                            <p className="items-preview">
                                                {o.items?.slice(0, 3).map(i => {
                                                    const q = Math.abs(i.quantity ?? i.qty ?? 1);
                                                    const n = i.name || i.itemName || 'Item';
                                                    const isRet = i.itemType === 'RETURN' || i.isReturn || n.includes('(Return)');
                                                    const isFr = i.itemType === 'FREE' || i.isFree || n.includes('(Free)');
                                                    return `${q}x ${n}${isRet ? ' ↩' : isFr ? ' 🎁' : ''}`;
                                                }).join(', ')}
                                                {o.items?.length > 3 && ' ...'}
                                            </p>
                                        </div>

                                        {o.rating && (
                                            <div style={{ marginTop: '12px', padding: '10px', background: 'var(--surface-2)', borderRadius: '8px', border: '1px solid var(--border)' }}>
                                                <div style={{ color: '#FFD700', fontSize: '14px', marginBottom: '4px' }}>
                                                    {'★'.repeat(o.rating)}{'☆'.repeat(5 - o.rating)}
                                                </div>
                                                {o.feedback && (
                                                    <p style={{ fontSize: '13px', color: 'var(--text-secondary)', margin: 0, fontStyle: 'italic' }}>
                                                        "{o.feedback}"
                                                    </p>
                                                )}
                                            </div>
                                        )}
                                    </div>

                                    <div className="card-footer">
                                        <div className="footer-left">
                                            <span className="total-label">Total</span>
                                            <span className="total-amount">&#8377;{(o.total || o.totalAmount || 0).toFixed(2)}</span>
                                        </div>
                                        <div className="footer-right" style={{ display: 'flex', gap: '8px', alignItems: 'center' }}>
                                            <span className={`status-pill status-${o.status.toLowerCase()}`}>
                                                <span className="status-dot"></span>
                                                {o.status}
                                            </span>
                                            <button
                                                className="icon-btn print-action"
                                                onClick={() => setViewBillOrder(o)}
                                                title="View Bill Details"
                                                style={{ color: '#3b82f6' }}
                                            >
                                                👁️
                                            </button>
                                            <button
                                                className="icon-btn print-action"
                                                onClick={() => handlePrintClick(o)}
                                                title="Print Receipt"
                                            >
                                                🧾
                                            </button>
                                            <button
                                                className="icon-btn print-action"
                                                onClick={() => handleA4Invoice(o, true)}
                                                title="Download A4 Invoice"
                                            >
                                                📄
                                            </button>
                                            <button
                                                className="icon-btn print-action"
                                                onClick={() => handleWhatsApp(o)}
                                                title="Send via WhatsApp"
                                                style={{ color: '#25D366' }}
                                            >
                                                💬
                                            </button>
                                            {(user?.role === 'owner' || user?.role === 'manager') && (
                                                <button
                                                    className="icon-btn print-action"
                                                    onClick={() => handleDeleteOrder(o)}
                                                    title="Delete Bill"
                                                    style={{ color: '#ef4444' }}
                                                >
                                                    🗑️
                                                </button>
                                            )}
                                        </div>
                                    </div>
                                </div>
                            );
                        })
                    )}
                </div>
            )}



            {/* Hidden iframe for professional silent printing */}
            <iframe
                id="orders-print-iframe"
                title="orders-print-iframe"
                style={{
                    position: 'absolute',
                    top: '-10000px',
                    left: '-10000px',
                    width: '0px',
                    height: '0px',
                    border: 'none',
                    visibility: 'hidden'
                }}
            />

            {/* View Bill Details Receipt Preview Modal */}
            {viewBillOrder && (() => {
                const vCust = getOrderCustomerInfo(viewBillOrder);
                const vBillNo = getDisplayOrderNumber(viewBillOrder);
                const vBiller = extractBillerMeta(viewBillOrder);
                const vItems = viewBillOrder.items || [];
                const vSubtotal = Number(viewBillOrder.subtotal ?? vItems.reduce((s, it) => s + (Number(it.price || it.rate || 0) * Math.abs(Number(it.quantity ?? it.qty ?? 1))), 0));
                const vDiscount = Number(viewBillOrder.discountAmount || viewBillOrder.discount || 0);
                const vTax = Number(viewBillOrder.taxAmount || viewBillOrder.tax || 0);
                const vTotal = Number(viewBillOrder.total ?? viewBillOrder.totalAmount ?? (vSubtotal - vDiscount + vTax));
                const vPaid = Number(viewBillOrder.paidAmount ?? viewBillOrder.amountPaid ?? vTotal);
                const vDue = Math.max(0, vTotal - vPaid);
                const vPayMode = (viewBillOrder.paymentMethod || viewBillOrder.payment || 'CASH').toUpperCase();

                return (
                    <div
                        onClick={() => setViewBillOrder(null)}
                        style={{
                            position: 'fixed', inset: 0, background: 'rgba(15, 23, 42, 0.65)',
                            backdropFilter: 'blur(4px)', zIndex: 9999,
                            display: 'flex', alignItems: 'center', justifyContent: 'center', padding: '16px'
                        }}
                    >
                        <div
                            onClick={(e) => e.stopPropagation()}
                            style={{
                                background: '#ffffff', color: '#0f172a', width: '100%', maxWidth: '440px',
                                borderRadius: '16px', boxShadow: '0 25px 50px -12px rgba(0,0,0,0.35)',
                                overflow: 'hidden', display: 'flex', flexDirection: 'column', maxHeight: '90vh'
                            }}
                        >
                            {/* Top Modal Bar */}
                            <div style={{
                                background: '#0f172a', color: '#ffffff', padding: '12px 16px',
                                display: 'flex', justifyContent: 'space-between', alignItems: 'center'
                            }}>
                                <span style={{ fontWeight: 700, fontSize: '14px' }}>🧾 Bill Preview — #{vBillNo}</span>
                                <button
                                    onClick={() => setViewBillOrder(null)}
                                    style={{
                                        background: 'rgba(255,255,255,0.12)', border: 'none', color: '#fff',
                                        width: '28px', height: '28px', borderRadius: '6px', cursor: 'pointer', fontWeight: 700
                                    }}
                                >
                                    ✕
                                </button>
                            </div>

                            {/* Printable Receipt Body */}
                            <div style={{ padding: '20px', overflowY: 'auto', fontFamily: "'Inter', system-ui, sans-serif", fontSize: '13px' }}>
                                <div style={{ textAlign: 'center', borderBottom: '1px dashed #94a3b8', paddingBottom: '12px', marginBottom: '12px' }}>
                                    <div style={{ fontSize: '18px', fontWeight: 800, textTransform: 'uppercase', letterSpacing: '0.5px' }}>
                                        {user?.restaurantName || 'ProBloom Store'}
                                    </div>
                                    {user?.address && <div style={{ fontSize: '12px', color: '#475569', marginTop: '2px' }}>{user.address}</div>}
                                    {(user?.phone || user?.mobile) && <div style={{ fontSize: '12px', color: '#475569' }}>Ph: {user.phone || user.mobile}</div>}
                                    {user?.gstNumber && <div style={{ fontSize: '12px', color: '#475569', fontWeight: 600 }}>GSTIN: {user.gstNumber}</div>}
                                </div>

                                {/* Bill & Customer Metadata */}
                                <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '6px 12px', fontSize: '12.5px', borderBottom: '1px dashed #94a3b8', paddingBottom: '12px', marginBottom: '12px' }}>
                                    <div><span style={{ color: '#64748b' }}>Bill No:</span> <strong>{vBillNo}</strong></div>
                                    <div style={{ textAlign: 'right' }}><span style={{ color: '#64748b' }}>Date:</span> <strong>{formatDeviceDateTime(viewBillOrder)}</strong></div>
                                    <div><span style={{ color: '#64748b' }}>Customer:</span> <strong>{vCust.name || 'Walk-in Customer'}</strong></div>
                                    <div style={{ textAlign: 'right' }}><span style={{ color: '#64748b' }}>Contact:</span> <strong>{vCust.phone || '—'}</strong></div>
                                    <div><span style={{ color: '#64748b' }}>Payment:</span> <strong>{vPayMode}</strong></div>
                                    <div style={{ textAlign: 'right' }}><span style={{ color: '#64748b' }}>Biller:</span> <strong>{vBiller.billerName || '—'}</strong></div>
                                </div>

                                {/* Items Table */}
                                <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: '12.5px', marginBottom: '12px' }}>
                                    <thead>
                                        <tr style={{ borderBottom: '1px solid #cbd5e1', color: '#475569', textAlign: 'left' }}>
                                            <th style={{ padding: '6px 0' }}>Item</th>
                                            <th style={{ padding: '6px 4px', textAlign: 'center' }}>Qty</th>
                                            <th style={{ padding: '6px 4px', textAlign: 'right' }}>Rate</th>
                                            <th style={{ padding: '6px 0', textAlign: 'right' }}>Amt</th>
                                        </tr>
                                    </thead>
                                    <tbody>
                                        {vItems.map((it, idx) => {
                                            const qty = Math.abs(Number(it.quantity ?? it.qty ?? 1));
                                            const rate = Number(it.price ?? it.rate ?? 0);
                                            const amt = Number(it.amount ?? (qty * rate));
                                            return (
                                                <tr key={idx} style={{ borderBottom: '1px dashed #e2e8f0' }}>
                                                    <td style={{ padding: '7px 0', fontWeight: 500 }}>{it.name || it.itemName || 'Item'}</td>
                                                    <td style={{ padding: '7px 4px', textAlign: 'center' }}>{qty}</td>
                                                    <td style={{ padding: '7px 4px', textAlign: 'right' }}>{rate.toFixed(2)}</td>
                                                    <td style={{ padding: '7px 0', textAlign: 'right', fontWeight: 600 }}>{amt.toFixed(2)}</td>
                                                </tr>
                                            );
                                        })}
                                    </tbody>
                                </table>

                                {/* Totals Summary */}
                                <div style={{ borderTop: '1px dashed #94a3b8', paddingTop: '10px', display: 'flex', flexDirection: 'column', gap: '4px' }}>
                                    <div style={{ display: 'flex', justifyContent: 'space-between', color: '#475569' }}>
                                        <span>Items: {vItems.length}</span>
                                        <span>Subtotal: ₹{vSubtotal.toFixed(2)}</span>
                                    </div>
                                    {vDiscount > 0 && (
                                        <div style={{ display: 'flex', justifyContent: 'space-between', color: '#16a34a' }}>
                                            <span>Discount</span>
                                            <span>-₹{vDiscount.toFixed(2)}</span>
                                        </div>
                                    )}
                                    {vTax > 0 && (
                                        <div style={{ display: 'flex', justifyContent: 'space-between', color: '#475569' }}>
                                            <span>Tax (GST)</span>
                                            <span>₹{vTax.toFixed(2)}</span>
                                        </div>
                                    )}
                                    <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: '16px', fontWeight: 800, marginTop: '4px', paddingTop: '6px', borderTop: '1px solid #0f172a' }}>
                                        <span>NET TOTAL</span>
                                        <span>₹{vTotal.toFixed(2)}</span>
                                    </div>
                                    <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: '12px', color: '#475569' }}>
                                        <span>Paid: ₹{vPaid.toFixed(2)}</span>
                                        {vDue > 0 && <span style={{ color: '#dc2626', fontWeight: 700 }}>Balance Due: ₹{vDue.toFixed(2)}</span>}
                                    </div>
                                </div>
                                <UpiQrPreview total={vTotal} billNo={vBillNo} paid={vPaid} />
                            </div>

                            {/* Action Buttons */}
                            <div style={{
                                padding: '12px 16px', background: '#f8fafc', borderTop: '1px solid #e2e8f0',
                                display: 'flex', gap: '8px', flexWrap: 'wrap'
                            }}>
                                <button
                                    onClick={() => handlePrintClick(viewBillOrder)}
                                    style={{ flex: 1, padding: '9px 12px', borderRadius: '8px', border: 'none', background: '#0f172a', color: '#fff', fontWeight: 700, cursor: 'pointer', fontSize: '12.5px' }}
                                >
                                    🧾 Print Receipt
                                </button>
                                <button
                                    onClick={() => { const ord = viewBillOrder; setViewBillOrder(null); handleA4Invoice(ord, false); }}
                                    style={{ flex: 1, padding: '9px 12px', borderRadius: '8px', border: '1px solid #cbd5e1', background: '#fff', color: '#0f172a', fontWeight: 700, cursor: 'pointer', fontSize: '12.5px' }}
                                >
                                    📄 A4 Invoice
                                </button>
                                <button
                                    onClick={() => handleWhatsApp(viewBillOrder)}
                                    style={{ padding: '9px 12px', borderRadius: '8px', border: 'none', background: '#22c55e', color: '#fff', fontWeight: 700, cursor: 'pointer', fontSize: '12.5px' }}
                                >
                                    💬 WhatsApp
                                </button>
                            </div>
                        </div>
                    </div>
                );
            })()}

            {/* Tax Invoice / Bill of Supply A4 Modal & Auto-Downloader */}
            {pdfOrder && (
                <InvoicePdfModal
                    order={pdfOrder}
                    inventory={menuItems}
                    onClose={() => setPdfOrder(null)}
                    autoDownload={pdfAutoDownload}
                />
            )}
        </div>
    )
}
