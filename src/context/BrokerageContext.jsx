import React, { createContext, useContext, useState, useCallback, useEffect } from 'react';
import {
    loadBrokerageSettings,
    saveBrokerageSettings,
    loadBrokers,
    addBroker as utilAddBroker,
    updateBroker as utilUpdateBroker,
    deleteBroker as utilDeleteBroker,
    addBrokerageTransaction,
    getBrokerTransactions,
    reverseBrokerageForInvoice,
    getBrokerForCustomer,
    calculateBrokerPoints,
    linkCustomerToBroker,
    loadCustomerBrokerMap,
    getBrokerDashboardStats,
} from '../utils/brokerageUtils.js';

const BrokerageContext = createContext(null);

export function BrokerageProvider({ children }) {
    const [settings, setSettings] = useState(() => loadBrokerageSettings());
    const [brokers, setBrokers] = useState(() => loadBrokers());

    // Refresh brokers from localStorage (used after mutations)
    const refreshBrokers = useCallback(() => {
        setBrokers(loadBrokers());
    }, []);

    // Re-read settings when localStorage changes (e.g. after Profile save)
    useEffect(() => {
        const onStorage = (e) => {
            if (e.key === 'km_brokerage_settings') {
                setSettings(loadBrokerageSettings());
            }
            if (e.key === 'km_brokers') {
                setBrokers(loadBrokers());
            }
        };
        window.addEventListener('storage', onStorage);
        return () => window.removeEventListener('storage', onStorage);
    }, []);

    // ── Settings ────────────────────────────────────────────────────────────────
    const updateSettings = useCallback((updates) => {
        setSettings(prev => {
            const next = { ...prev, ...updates };
            saveBrokerageSettings(next);
            return next;
        });
    }, []);

    // ── Broker CRUD ─────────────────────────────────────────────────────────────
    const addBroker = useCallback((data) => {
        const broker = utilAddBroker(data);
        refreshBrokers();
        return broker;
    }, [refreshBrokers]);

    const updateBroker = useCallback((id, updates) => {
        const broker = utilUpdateBroker(id, updates);
        refreshBrokers();
        return broker;
    }, [refreshBrokers]);

    const deleteBroker = useCallback((id) => {
        utilDeleteBroker(id);
        refreshBrokers();
    }, [refreshBrokers]);

    // ── Customer ↔ Broker ───────────────────────────────────────────────────────
    const linkCustomer = useCallback((customerId, brokerId) => {
        linkCustomerToBroker(customerId, brokerId);
    }, []);

    const getBrokerForCust = useCallback((customerId) => {
        return getBrokerForCustomer(customerId);
    }, []);

    // ── Points & Transactions ────────────────────────────────────────────────────
    const awardBrokeragePoints = useCallback(({ brokerId, customerId, customerName, invoiceId, invoiceNumber, billAmount, pointsRedeemed = 0 }) => {
        if (!brokerId || !settings.allowBrokerageFee) return null;

        // Rule: If points were redeemed on this purchase (pointsRedeemed > 0),
        // deduct redeemed points from broker account and award ZERO new points for this transaction.
        if (pointsRedeemed > 0) {
            addBrokerageTransaction({
                brokerId,
                customerId,
                customerName,
                invoiceId,
                invoiceNumber,
                transactionType: 'redeemed',
                points: Math.round(pointsRedeemed),
                reason: `Bill #${invoiceNumber || invoiceId} Points Redemption Discount`,
                adjustedBy: 'POS Checkout',
            });
            refreshBrokers();
            console.log(`[Brokerage] Deducted ${pointsRedeemed} redeemed points for broker ${brokerId} on Bill #${invoiceNumber}. Zero new points awarded.`);
            return { points: 0, commission: 0, txn: null };
        }

        const broker = brokers.find(b => b.id === brokerId);
        const { points, commission } = calculateBrokerPoints(billAmount, settings, broker);
        if (points <= 0 && commission <= 0) return null;
        const txn = addBrokerageTransaction({
            brokerId, customerId, customerName, invoiceId, invoiceNumber,
            transactionType: 'earned',
            billAmount, points, commissionAmount: commission,
        });
        refreshBrokers();
        return { points, commission, txn };
    }, [settings, brokers, refreshBrokers]);

    const redeemPoints = useCallback(({ brokerId, points, method, notes, adjustedBy }) => {
        const txn = addBrokerageTransaction({
            brokerId,
            transactionType: 'redeemed',
            points,
            reason: `${method || 'Cash'} redemption${notes ? ': ' + notes : ''}`,
            adjustedBy: adjustedBy || 'Admin',
        });
        refreshBrokers();
        return txn;
    }, [refreshBrokers]);

    const adjustPoints = useCallback(({ brokerId, points, adjustmentType, reason, adjustedBy }) => {
        // adjustmentType: 'add' | 'deduct'
        const pointsDelta = adjustmentType === 'deduct' ? -Math.abs(points) : Math.abs(points);
        const txn = addBrokerageTransaction({
            brokerId,
            transactionType: 'adjusted',
            points: pointsDelta,
            reason,
            adjustedBy,
        });
        refreshBrokers();
        return txn;
    }, [refreshBrokers]);

    const reverseBrokerage = useCallback((invoiceId, partialAmount = null) => {
        const reversed = reverseBrokerageForInvoice(invoiceId, partialAmount);
        if (reversed > 0) refreshBrokers();
        return reversed;
    }, [refreshBrokers]);

    const getTransactions = useCallback((brokerId = null) => {
        return getBrokerTransactions(brokerId);
    }, []);

    const getDashboardStats = useCallback(() => {
        return getBrokerDashboardStats();
    }, []);

    const getCustomerBrokerMap = useCallback(() => {
        return loadCustomerBrokerMap();
    }, []);

    const value = {
        // State
        settings,
        brokers,
        isEnabled: settings.allowBrokerageFee,

        // Settings
        updateSettings,

        // Broker CRUD
        addBroker,
        updateBroker,
        deleteBroker,
        refreshBrokers,

        // Customer ↔ Broker
        linkCustomer,
        getBrokerForCustomer: getBrokerForCust,
        getCustomerBrokerMap,

        // Points & Transactions
        awardBrokeragePoints,
        redeemPoints,
        adjustPoints,
        reverseBrokerage,
        getTransactions,
        calculateBrokerPoints: (amount, broker) => calculateBrokerPoints(amount, settings, broker),

        // Dashboard
        getDashboardStats,
    };

    return (
        <BrokerageContext.Provider value={value}>
            {children}
        </BrokerageContext.Provider>
    );
}

export function useBrokerage() {
    const ctx = useContext(BrokerageContext);
    if (!ctx) throw new Error('useBrokerage must be used within BrokerageProvider');
    return ctx;
}
