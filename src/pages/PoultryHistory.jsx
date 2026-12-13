import React, { useState, useEffect, useCallback } from 'react';
import api from '../api/client.js';
import socket from '../api/socket.js';
import { filterOrdersForUser, extractBillerMeta } from '../utils/billNumberUtils.js';
import { EditPaymentModal } from './LineMobilePOS.jsx';
import { printBill } from '../api/printerUtils.js';
import './LinePOS.css';
import './PoultryHistory.css';

export default function PoultryHistory() {
    const today = new Date().toISOString().split('T')[0];
    const sevenAgo = new Date(Date.now() - 7 * 86400 * 1000).toISOString().split('T')[0];

    const [bills, setBills] = useState([]);
    const [clients, setClients] = useState([]);
    const [loading, setLoading] = useState(false);
    const [from, setFrom] = useState(sevenAgo);
    const [to, setTo] = useState(today);
    const [clientId, setClientId] = useState('');
    const [statusFilter, setStatusFilter] = useState('');
    const [expandedBill, setExpandedBill] = useState(null);

    // Partial Payment Modal State
    const [payModalOpen, setPayModalOpen] = useState(false);
    const [payTargetBill, setPayTargetBill] = useState(null);
    const [payAmountInput, setPayAmountInput] = useState('');
    const [payMethod, setPayMethod] = useState('CASH');
    const [isSubmittingPay, setIsSubmittingPay] = useState(false);

    const fetchClients = async () => {
        let combined = [];
        try {
            const localClients = localStorage.getItem('poultry_clients');
            if (localClients) {
                combined = JSON.parse(localClients);
            }
        } catch (e) {
            console.warn('Failed to load local clients', e);
        }

        // Also fetch from API to include server customers
        try {
            const res = await api.get('/customers');
            const data = res.data?.data || res.data || [];
            data.forEach(c => {
                const cId = String(c._id || c.id);
                const exists = combined.some(lc => String(lc._id || lc.id) === cId || lc.name?.toLowerCase() === c.name?.toLowerCase());
                if (!exists) {
                    combined.push({ ...c, _id: cId, id: cId });
                }
            });
        } catch (e) { }

        setClients(combined);
    };

    const deleteBill = async (e, bill) => {
        e.stopPropagation();
        const id = bill._id || bill.id;
        if (!id) return;

        if (!window.confirm(`Are you sure you want to delete bill #${bill.billNumber || String(id).slice(-6)}? This action cannot be undone.`)) {
            return;
        }

        try {
            try {
                await api.delete(`/orders/${id}`);
            } catch (err) {
                console.warn('Failed to delete remote order (might only be offline)', err);
            }

            let localBills = [];
            try {
                localBills = JSON.parse(localStorage.getItem('poultry_history_bills')) || [];
            } catch (e) { }

            localBills = localBills.filter(b => (b.id || b._id) !== id);
            localStorage.setItem('poultry_history_bills', JSON.stringify(localBills));

            let overrides = JSON.parse(localStorage.getItem('poultry_paid_bills')) || {};
            if (overrides[id]) {
                delete overrides[id];
                localStorage.setItem('poultry_paid_bills', JSON.stringify(overrides));
            }

            let partials = JSON.parse(localStorage.getItem('poultry_partial_payments')) || {};
            if (partials[id]) {
                delete partials[id];
                localStorage.setItem('poultry_partial_payments', JSON.stringify(partials));
            }

            setBills(prev => prev.filter(b => (b.id || b._id) !== id));
            if (expandedBill === id) setExpandedBill(null);

        } catch (e) {
            console.warn('Failed to delete bill', e);
        }
    };

    const fetchBills = useCallback(async () => {
        setLoading(true);
        try {
            let fetchedBills = [];

            // 1. Fetch remote orders
            try {
                const res = await api.get('/orders/history');
                let genericBills = [];
                if (res.data?.data?.orders && Array.isArray(res.data.data.orders)) {
                    genericBills = res.data.data.orders;
                } else if (res.data?.data && Array.isArray(res.data.data)) {
                    genericBills = res.data.data;
                }

                const remotePoultry = genericBills.filter((b) => b.source === 'poultry' || (b.notes && b.notes.includes('||CLIENTID:')) || (b.notes && b.notes.includes('||BILLNO:')));

                remotePoultry.forEach((b) => {
                    let extractedClientId = null;
                    let extractedClientName = null;
                    let parsedBillNo = b.billNumber || b.orderNumber || b._id || b.id;
                    if (b.notes) {
                        try {
                            const cMatch = b.notes.match(/\|\|CLIENTID:([^|]+)\|\|/);
                            if (cMatch && cMatch[1]) extractedClientId = cMatch[1];
                            const nMatch = b.notes.match(/\|\|CLIENTNAME:([^|]+)\|\|/);
                            if (nMatch && nMatch[1]) extractedClientName = nMatch[1];
                            const bMatch = b.notes.match(/\|\|BILLNO:([^|]+)\|\|/);
                            if (bMatch && bMatch[1]) parsedBillNo = bMatch[1];
                        } catch (e) { }
                    }

                    const uniqueId = b._id || b.id || b.orderId || (parsedBillNo ? `${parsedBillNo}-${Math.random()}` : null);
                    fetchedBills.push({
                        ...b,
                        id: uniqueId,
                        _id: uniqueId,
                        billNumber: parsedBillNo,
                        orderNumber: parsedBillNo,
                        client: extractedClientId ? { id: extractedClientId, _id: extractedClientId, name: extractedClientName } : b.client,
                        clientName: extractedClientName || b.clientName || b.customerName || b.client?.name || 'Walk-in',
                        grandTotal: b.totalAmount || b.grandTotal || b.total || 0,
                        createdAt: b.createdAt || b.orderDate || b.date || new Date().toISOString()
                    });
                });
            } catch (e) {
                console.warn('Failed remote /orders sync', e);
            }

            // 2. Merge with offline Cache
            try {
                const rawLocal = localStorage.getItem('poultry_history_bills');
                if (rawLocal) {
                    const localBills = JSON.parse(rawLocal);
                    localBills.forEach((offlineBill) => {
                        const existsIndex = fetchedBills.findIndex(b => (b.id || b._id) === (offlineBill.id || offlineBill._id));
                        if (existsIndex >= 0) {
                            fetchedBills[existsIndex] = { ...fetchedBills[existsIndex], ...offlineBill, _synced: true };
                        } else {
                            fetchedBills.push(offlineBill);
                        }
                    });
                }
            } catch (e) { }

            // Sort by latest
            fetchedBills.sort((a, b) => new Date(b.createdAt || new Date().toISOString()) - new Date(a.createdAt || new Date().toISOString()));

            // Apply JS-side overriding of Paid/Unpaid/Partial status
            const overrides = JSON.parse(localStorage.getItem('poultry_paid_bills')) || {};
            const partialsMap = JSON.parse(localStorage.getItem('poultry_partial_payments')) || {};

            fetchedBills = fetchedBills.map(b => {
                const id = b._id || b.id;
                const totalAmt = b.grandTotal || b.total || 0;

                // Priority 1: Check partial payment record
                if (partialsMap[id]) {
                    const paid = partialsMap[id].paidAmount || 0;
                    const remaining = Math.max(0, totalAmt - paid);
                    const effectiveStatus = remaining <= 0 ? 'PAID' : (paid > 0 ? 'PARTIAL' : 'UNPAID');
                    return {
                        ...b,
                        paidAmount: paid,
                        creditBalance: remaining,
                        paymentStatus: effectiveStatus,
                        status: effectiveStatus === 'PAID' ? 'PAID' : 'PENDING'
                    };
                }

                // Priority 2: Check full force toggle overrides
                if (overrides[id]) {
                    if (overrides[id].force === 'UNPAID') {
                        return {
                            ...b,
                            paymentMethod: 'CREDIT',
                            status: 'PENDING',
                            paymentStatus: 'UNPAID',
                            paidAmount: 0,
                            creditBalance: totalAmt,
                            _overridden: true
                        };
                    } else if (overrides[id].force === 'PAID' || overrides[id] === true) {
                        return {
                            ...b,
                            paymentMethod: 'CASH',
                            status: 'PAID',
                            paymentStatus: 'PAID',
                            paidAmount: totalAmt,
                            creditBalance: 0,
                            _overridden: true
                        };
                    }
                }

                // Priority 3: Fallback default based on order properties
                const isPaid = b.status === 'PAID' || (b.paymentMethod && b.paymentMethod !== 'CREDIT');
                return {
                    ...b,
                    paidAmount: b.paidAmount !== undefined ? b.paidAmount : (isPaid ? totalAmt : 0),
                    creditBalance: b.creditBalance !== undefined ? b.creditBalance : (isPaid ? 0 : totalAmt),
                    paymentStatus: b.paymentStatus || (isPaid ? 'PAID' : 'UNPAID')
                };
            });

            // Cache merged bills locally
            localStorage.setItem('poultry_history_bills', JSON.stringify(fetchedBills));

            // Filtering in JS
            const fromTime = new Date(from + 'T00:00:00').getTime();
            const toTime = new Date(to + 'T23:59:59').getTime();

            const currentUser = JSON.parse(localStorage.getItem('km_user') || '{}');
            fetchedBills = filterOrdersForUser(fetchedBills, currentUser);

            // Filter logic
            const selectedClientObj = clients.find(c => String(c._id || c.id) === String(clientId));

            fetchedBills = fetchedBills.filter((b) => {
                const bTime = new Date(b.createdAt || new Date().toISOString()).getTime();
                if (bTime < fromTime || bTime > toTime) return false;

                // Robust Client Matching
                if (clientId) {
                    const cidStr = String(clientId).toLowerCase();
                    const cNameStr = selectedClientObj?.name?.trim()?.toLowerCase() || '';

                    const bClientId = String(b.client?.id || b.client?._id || b.clientId || b._realClientId || '').toLowerCase();
                    const bClientName = String(b.clientName || b.client?.name || b.customerName || '').toLowerCase();

                    let notesCId = '';
                    let notesCName = '';
                    if (b.notes) {
                        const cMatch = b.notes.match(/\|\|CLIENTID:([^|]+)\|\|/);
                        if (cMatch && cMatch[1]) notesCId = cMatch[1].toLowerCase();
                        const nMatch = b.notes.match(/\|\|CLIENTNAME:([^|]+)\|\|/);
                        if (nMatch && nMatch[1]) notesCName = nMatch[1].toLowerCase();
                    }

                    const matchesId = (bClientId && bClientId === cidStr) || (notesCId && notesCId === cidStr);
                    const matchesName = cNameStr && (
                        bClientName === cNameStr ||
                        notesCName === cNameStr ||
                        bClientName.includes(cNameStr) ||
                        notesCName.includes(cNameStr)
                    );

                    if (!matchesId && !matchesName) return false;
                }

                // Payment Status Filtering
                if (statusFilter) {
                    if (statusFilter === 'CREDIT') {
                        if (b.paymentMethod !== 'CREDIT' && b.paymentStatus !== 'UNPAID' && b.paymentStatus !== 'PARTIAL' && b.status !== 'PENDING') {
                            return false;
                        }
                    } else {
                        if (b.paymentMethod !== statusFilter && b.status !== statusFilter && b.paymentStatus !== statusFilter) {
                            return false;
                        }
                    }
                }

                return true;
            });

            setBills(fetchedBills);
        } catch (e) {
            console.warn('Poultry bills load error:', e);
        } finally {
            setLoading(false);
        }
    }, [from, to, clientId, statusFilter, clients]);

    useEffect(() => { fetchClients(); }, []);
    useEffect(() => { fetchBills(); }, [fetchBills]);

    // Real-time synchronization
    useEffect(() => {
        if (socket) {
            socket.on('kot:new', fetchBills);
            socket.on('kot:update', fetchBills);
            socket.on('billing:newRequest', fetchBills);

            return () => {
                socket.off('kot:new', fetchBills);
                socket.off('kot:update', fetchBills);
                socket.off('billing:newRequest', fetchBills);
            };
        }
    }, [fetchBills]);

    // Full Paid Toggle Handler
    const togglePaid = async (e, bill) => {
        e.stopPropagation();
        const id = bill._id || bill.id;
        if (!id) return;

        let overrides = JSON.parse(localStorage.getItem('poultry_paid_bills')) || {};
        let partialsMap = JSON.parse(localStorage.getItem('poultry_partial_payments')) || {};

        const isCurrentlyPaid = bill.paymentStatus === 'PAID' || bill.status === 'PAID';

        if (isCurrentlyPaid) {
            overrides[id] = { force: 'UNPAID' };
            if (partialsMap[id]) delete partialsMap[id];
        } else {
            overrides[id] = { force: 'PAID' };
            partialsMap[id] = { paidAmount: bill.grandTotal || bill.total || 0, creditBalance: 0 };
        }

        localStorage.setItem('poultry_paid_bills', JSON.stringify(overrides));
        localStorage.setItem('poultry_partial_payments', JSON.stringify(partialsMap));

        // Sync with API
        try {
            if (!String(id).startsWith('OFFLINE-')) {
                await api.patch(`/orders/${id}/status`, {
                    status: isCurrentlyPaid ? 'PENDING' : 'PAID',
                    paymentStatus: isCurrentlyPaid ? 'UNPAID' : 'PAID',
                    paymentMethod: isCurrentlyPaid ? 'CREDIT' : 'CASH'
                });
            }
        } catch (e) { }

        fetchBills();
    };

    // Open Partial Payment Modal
    const openPayModal = (e, bill) => {
        if (e && e.stopPropagation) e.stopPropagation();
        setPayTargetBill(bill);
        setPayModalOpen(true);
    };

    // Handle Save Edit Payment from EditPaymentModal
    const handleSaveEditPayment = async (orderId, finalPaid, method, shouldPrint) => {
        if (!payTargetBill) return;

        const id = payTargetBill._id || payTargetBill.id;
        const billTotal = payTargetBill.grandTotal || payTargetBill.total || 0;
        const initialPaid = payTargetBill.paidAmount !== undefined ? payTargetBill.paidAmount : (payTargetBill.status === 'PAID' ? billTotal : 0);
        const addAmount = Math.max(0, finalPaid - initialPaid);
        const newBalance = Math.max(0, billTotal - finalPaid);
        const newStatus = newBalance === 0 ? 'PAID' : (finalPaid > 0 ? 'PARTIAL' : 'UNPAID');
        const overpaid = Math.max(0, finalPaid - billTotal);

        setIsSubmittingPay(true);

        try {
            // 1. Update local partial payments map
            let partialsMap = JSON.parse(localStorage.getItem('poultry_partial_payments')) || {};
            partialsMap[id] = {
                paidAmount: finalPaid,
                creditBalance: newBalance,
                lastPaymentDate: new Date().toISOString(),
                lastPaymentAmount: addAmount,
                paymentMethod: method
            };
            localStorage.setItem('poultry_partial_payments', JSON.stringify(partialsMap));

            // Clean full override if set
            let overrides = JSON.parse(localStorage.getItem('poultry_paid_bills')) || {};
            if (newStatus === 'PAID') {
                overrides[id] = { force: 'PAID' };
            } else if (newStatus === 'UNPAID') {
                overrides[id] = { force: 'UNPAID' };
            } else {
                delete overrides[id];
            }
            localStorage.setItem('poultry_paid_bills', JSON.stringify(overrides));

            // 2. Sync with Backend API
            try {
                if (!String(id).startsWith('OFFLINE-')) {
                    if (addAmount > 0) {
                        await api.post(`/orders/${id}/partial-payment`, { paidAmount: addAmount });
                    }
                    await api.patch(`/orders/${id}/status`, {
                        status: newStatus === 'PAID' ? 'PAID' : 'PENDING',
                        paymentStatus: newStatus,
                        paymentMethod: method
                    });
                }
            } catch (err) {
                console.warn('Failed remote partial payment sync (saved locally):', err);
            }

            // 3. Update Client's pending balance in localStorage & Backend
            const cId = payTargetBill.client?.id || payTargetBill.client?._id || payTargetBill._realClientId;
            if (cId) {
                try {
                    const localClientsRaw = localStorage.getItem('poultry_clients');
                    if (localClientsRaw) {
                        const localClients = JSON.parse(localClientsRaw);
                        const idx = localClients.findIndex(c => String(c.id || c._id) === String(cId));
                        if (idx >= 0) {
                            localClients[idx].pendingAmount = Math.max(0, (localClients[idx].pendingAmount || 0) - addAmount);
                            if (overpaid > 0) {
                                localClients[idx].walletCredit = (localClients[idx].walletCredit || 0) + overpaid;
                            }
                            localStorage.setItem('poultry_clients', JSON.stringify(localClients));
                        }
                    }
                } catch (e) { }

                try {
                    const cRes = await api.get(`/customers/${cId}`);
                    const cData = cRes.data?.data || cRes.data;
                    let meta = {};
                    if (cData.email && cData.email.startsWith('||META:')) {
                        try { meta = JSON.parse(cData.email.replace('||META:', '')); } catch (e) { }
                    }
                    meta.pendingAmount = Math.max(0, (meta.pendingAmount || 0) - addAmount);
                    meta.paidAmount = (meta.paidAmount || 0) + (addAmount > 0 ? addAmount : finalPaid);

                    await api.post(`/customers`, {
                        name: cData.name,
                        phone: cData.phone,
                        email: '||META:' + JSON.stringify(meta)
                    });
                } catch (e) { }
            }

            // 4. Handle Receipt Printing
            if (shouldPrint) {
                try {
                    const shop = JSON.parse(localStorage.getItem('km_user') || '{}');
                    printBill({ ...payTargetBill, paidAmount: finalPaid, paymentMethod: method }, shop);
                } catch (pErr) {
                    console.warn('Receipt print failed:', pErr);
                }
            }

            setPayModalOpen(false);
            setPayTargetBill(null);
            fetchBills();

        } catch (e) {
            console.error('Failed to record payment', e);
            alert('Could not save payment entry.');
        } finally {
            setIsSubmittingPay(false);
        }
    };

    // Summary calculations
    const totalRevenue = bills.reduce((s, b) => s + (b.grandTotal || b.total || 0), 0);
    const totalPending = bills.reduce((s, b) => s + (b.creditBalance !== undefined ? b.creditBalance : (b.paymentMethod === 'CREDIT' || b.status === 'PENDING' ? (b.grandTotal || b.total || 0) : 0)), 0);
    const totalCollected = bills.reduce((s, b) => s + (b.paidAmount || (b.status === 'PAID' ? (b.grandTotal || b.total || 0) : 0)), 0);
    const billCount = bills.length;

    const fmtMoney = (n) => '₹' + (n || 0).toLocaleString('en-IN', { maximumFractionDigits: 2 });
    const fmtDate = (d) => d ? new Date(d).toLocaleDateString('en-IN', { day: '2-digit', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' }) : '—';

    const statusBadgeClass = (b) => {
        const ps = (b.paymentStatus || b.status || '').toUpperCase();
        if (ps === 'PAID') return 'ph-badge-green';
        if (ps === 'PARTIAL') return 'ph-badge-orange';
        if (ps === 'UNPAID' || b.paymentMethod === 'CREDIT' || b.status === 'PENDING') return 'ph-badge-orange';
        if (b.paymentMethod === 'UPI') return 'ph-badge-blue';
        if (b.paymentMethod === 'CARD') return 'ph-badge-purple';
        return 'ph-badge-grey';
    };

    return (
        <div className="ph-page">
            {/* Topbar */}
            <div className="ph-topbar">
                <div>
                    <h1 className="ph-title">Ledger</h1>
                    <div className="ph-subtitle">BILLS & LEDGER</div>
                </div>
                <div className="ph-filters">
                    <div className="ph-filter-group">
                        <label>From</label>
                        <input type="date" value={from} onChange={e => setFrom(e.target.value)} className="ph-date-input" />
                    </div>
                    <div className="ph-filter-group">
                        <label>To</label>
                        <input type="date" value={to} onChange={e => setTo(e.target.value)} className="ph-date-input" />
                    </div>
                    <div className="ph-filter-group">
                        <label>Client</label>
                        <select value={clientId} onChange={e => setClientId(e.target.value)} className="ph-select">
                            <option value="">All Clients</option>
                            {clients.map(c => (
                                <option key={c._id || c.id} value={c._id || c.id}>{c.name}</option>
                            ))}
                        </select>
                    </div>
                    <div className="ph-filter-group">
                        <label>Payment</label>
                        <select value={statusFilter} onChange={e => setStatusFilter(e.target.value)} className="ph-select">
                            <option value="">All</option>
                            <option value="CASH">Cash</option>
                            <option value="UPI">UPI</option>
                            <option value="CARD">Card</option>
                            <option value="CREDIT">Credit / Unpaid</option>
                        </select>
                    </div>
                    <div style={{ display: 'flex', gap: '8px' }}>
                        <button className="ph-apply-btn" onClick={fetchBills}>Apply</button>
                        <button
                            className="ph-apply-btn"
                            style={{ background: '#ef4444', color: '#fff' }}
                            onClick={() => {
                                if (!window.confirm("Are you sure you want to clear ALL offline poultry bills from this device? This action cannot be undone.")) return;
                                localStorage.removeItem('poultry_history_bills');
                                localStorage.removeItem('poultry_paid_bills');
                                localStorage.removeItem('poultry_partial_payments');
                                setBills([]);
                                alert("Local offline bills cleared successfully.");
                                fetchBills();
                            }}
                        >
                            Clear All
                        </button>
                    </div>
                </div>
            </div>

            {/* Summary Strip */}
            <div className="ph-summary-strip">
                {[
                    { label: 'Total Sales', value: fmtMoney(totalRevenue), color: '#C6F53D', icon: '💰' },
                    { label: 'Pending / Credit', value: fmtMoney(totalPending), color: '#fbbf24', icon: '⏳' },
                    { label: 'Bills Count', value: billCount, color: '#60a5fa', icon: '🧾' },
                    { label: 'Collected', value: fmtMoney(totalCollected), color: '#34d399', icon: '✅' },
                ].map((s, i) => (
                    <div key={i} className="ph-summary-card">
                        <div className="ph-summary-icon">{s.icon}</div>
                        <div className="ph-summary-label">{s.label}</div>
                        <div className="ph-summary-value" style={{ color: s.color }}>{s.value}</div>
                    </div>
                ))}
            </div>

            {/* Bills Table */}
            <div className="ph-body">
                {loading ? (
                    <div className="ph-loading">Loading bills…</div>
                ) : bills.length === 0 ? (
                    <div className="ph-empty">
                        <div style={{ fontSize: '2rem', marginBottom: '12px' }}>🧾</div>
                        <div>No bills found for the selected period.</div>
                        <div style={{ fontSize: '12px', marginTop: '6px', opacity: 0.5 }}>Try adjusting the date range or filters above.</div>
                    </div>
                ) : (
                    <div className="ph-table-wrapper">
                        <table className="ph-table">
                            <thead>
                                <tr>
                                    <th>Bill #</th>
                                    <th>Date &amp; Time</th>
                                    <th>Client</th>
                                    <th>Biller</th>
                                    <th>Items</th>
                                    <th>Total</th>
                                    <th>Paid</th>
                                    <th>Balance Due</th>
                                    <th>Payment</th>
                                    <th>Actions</th>
                                </tr>
                            </thead>
                            <tbody>
                                {bills.map((bill, index) => {
                                    const billId = bill._id || bill.id || `bill-${index}`;
                                    const reactKey = `${billId}-${index}`;
                                    const isExpanded = expandedBill === billId;
                                    const billerMeta = extractBillerMeta(bill);
                                    const paid = bill.paidAmount || 0;
                                    const due = bill.creditBalance !== undefined ? bill.creditBalance : Math.max(0, (bill.grandTotal || bill.total || 0) - paid);
                                    const isPaid = due <= 0;

                                    return (
                                        <React.Fragment key={reactKey}>
                                            <tr
                                                className={`ph-row ${isExpanded ? 'expanded' : ''}`}
                                                onClick={() => setExpandedBill(isExpanded ? null : billId)}
                                            >
                                                <td className="ph-bill-num">#{bill.billNumber || bill.orderNumber || String(billId).slice(-6)}</td>
                                                <td className="ph-date">{fmtDate(bill.createdAt || bill.date)}</td>
                                                <td className="ph-client">{bill.clientName || bill.client?.name || <span className="ph-walkin">Walk-in</span>}</td>
                                                <td className="ph-biller">
                                                    <span style={{ fontSize: '11px', background: 'rgba(59,130,246,0.1)', color: '#3b82f6', border: '1px solid rgba(59,130,246,0.3)', padding: '2px 6px', borderRadius: '10px', fontWeight: 600 }}>
                                                        👤 {billerMeta.billerName} {billerMeta.employeeCode ? `(${billerMeta.employeeCode})` : ''}
                                                    </span>
                                                </td>
                                                <td className="ph-items-count">{(bill.items || []).length} item{(bill.items || []).length !== 1 ? 's' : ''}</td>
                                                <td className="ph-total">{fmtMoney(bill.grandTotal || bill.total)}</td>
                                                <td style={{ color: '#34d399', fontWeight: 700 }}>{fmtMoney(paid)}</td>
                                                <td style={{ color: due > 0 ? '#ef4444' : '#34d399', fontWeight: 700 }}>{due > 0 ? fmtMoney(due) : '₹0'}</td>
                                                <td>
                                                    <span className={`ph-badge ${statusBadgeClass(bill)}`}>
                                                        {bill.paymentMethod || 'CREDIT'}
                                                    </span>
                                                </td>
                                                <td>
                                                    {/* Actions only — no separate STATUS column */}
                                                    <div className="ph-action-cell">
                                                        {due > 0 ? (
                                                            <>
                                                                <button
                                                                    type="button"
                                                                    className="ph-pay-btn"
                                                                    onClick={(e) => openPayModal(e, bill)}
                                                                    title="Record Payment / Varavu"
                                                                >
                                                                    💳 {paid > 0 ? 'Add Payment' : 'Pay'}
                                                                </button>
                                                                <button
                                                                    type="button"
                                                                    className="ph-status-toggle is-unpaid"
                                                                    onClick={(e) => togglePaid(e, bill)}
                                                                    title="Click to mark as Fully PAID"
                                                                >
                                                                    {paid > 0 ? '🔶 PARTIAL' : '🔴 UNPAID'}
                                                                </button>
                                                            </>
                                                        ) : (
                                                            <button
                                                                type="button"
                                                                className="ph-status-toggle is-paid"
                                                                onClick={(e) => togglePaid(e, bill)}
                                                                title="Click to revert to UNPAID"
                                                            >
                                                                ✅ PAID
                                                            </button>
                                                        )}
                                                        <button
                                                            type="button"
                                                            className="ph-delete-btn"
                                                            onClick={(e) => deleteBill(e, bill)}
                                                            title="Delete Bill"
                                                        >
                                                            🗑️
                                                        </button>
                                                    </div>
                                                </td>
                                            </tr>
                                            {isExpanded && (
                                                <tr className="ph-expand-row">
                                                    <td colSpan="10">
                                                        <div className="ph-expand-panel">
                                                            <table className="ph-items-table">
                                                                <thead>
                                                                    <tr>
                                                                        <th>Item</th>
                                                                        <th>Rate</th>
                                                                        <th>Weight / Qty</th>
                                                                        <th>Amount</th>
                                                                    </tr>
                                                                </thead>
                                                                <tbody>
                                                                    {(bill.items || []).map((item, idx) => (
                                                                        <tr key={idx}>
                                                                            <td>{item.name || item.itemName}</td>
                                                                            <td>₹{item.rate || item.sellingPrice || 0}/{item.quantityType || 'kg'}</td>
                                                                            <td>{item.weight > 0 ? `${item.weight} kg` : `${item.qty || item.quantity || 0} pcs`}</td>
                                                                            <td style={{ color: '#C6F53D', fontWeight: 700 }}>₹{(item.amount || item.total || 0).toLocaleString('en-IN', { maximumFractionDigits: 2 })}</td>
                                                                        </tr>
                                                                    ))}
                                                                </tbody>
                                                            </table>
                                                            {bill.notes && (
                                                                <div className="ph-notes">📝 {bill.notes}</div>
                                                            )}
                                                            {due > 0 && (
                                                                <div style={{ marginTop: '16px', display: 'flex', gap: '10px', justifyContent: 'flex-end' }}>
                                                                    <button
                                                                        onClick={(e) => openPayModal(e, bill)}
                                                                        style={{ padding: '8px 16px', backgroundColor: '#3b82f6', color: '#fff', border: 'none', borderRadius: '8px', fontWeight: 'bold', cursor: 'pointer' }}
                                                                    >
                                                                        💳 Record Payment (Varavu)
                                                                    </button>
                                                                    <button
                                                                        onClick={(e) => togglePaid(e, bill)}
                                                                        style={{ padding: '8px 16px', backgroundColor: '#a3e635', color: '#000', border: 'none', borderRadius: '8px', fontWeight: 'bold', cursor: 'pointer' }}
                                                                    >
                                                                        ✓ Mark as Fully PAID
                                                                    </button>
                                                                </div>
                                                            )}
                                                        </div>
                                                    </td>
                                                </tr>
                                            )}
                                        </React.Fragment>
                                    );
                                })}
                            </tbody>
                        </table>
                    </div>
                )}
            </div>

            {/* Modern Bill Payment / Varavu Settlement Modal */}
            {payModalOpen && payTargetBill && (
                <EditPaymentModal
                    order={payTargetBill}
                    pos={{
                        getOrderPaymentDetails: (b) => {
                            const total = b.grandTotal || b.total || 0;
                            const paidAmount = b.paidAmount !== undefined ? b.paidAmount : (b.status === 'PAID' ? total : 0);
                            return {
                                total,
                                paidAmount,
                                paymentMethod: b.paymentMethod || 'Cash'
                            };
                        }
                    }}
                    onSave={handleSaveEditPayment}
                    onClose={() => {
                        setPayModalOpen(false);
                        setPayTargetBill(null);
                    }}
                />
            )}
        </div>
    );
}
