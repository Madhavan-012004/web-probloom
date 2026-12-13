import React, { useState, useEffect, useRef } from 'react';
import { jsPDF } from 'jspdf';
import html2canvas from 'html2canvas';
import './InvoicePdfModal.css';

// ── Smart Qty Formatter ───────────────────────────────────────────────────────
// 0.1 qty → "100 G",  1+ qty → "X KG"
function formatInvoiceQty(qty) {
    const n = Number(qty);
    if (isNaN(n) || n <= 0) return `${qty}`;
    if (n < 1) {
        // Convert to grams: 0.1 → 100 G
        return `${Math.round(n * 1000)} G`;
    }
    return `${n} KG`;
}

// ── Invoice Persistence Helpers ────────────────────────────────────────────────
function getSavedInvoiceOverride(orderObj, shopObj) {
    if (!orderObj) return null;
    const keys = [
        orderObj.id,
        orderObj._id,
        orderObj.billNumber,
        orderObj.billNo,
        orderObj.orderNumber,
        orderObj.offlineId
    ].filter(Boolean);

    for (const key of keys) {
        try {
            const raw = localStorage.getItem(`km_invoice_override_${key}`);
            if (raw) return JSON.parse(raw);
        } catch (_) { }
    }
    return null;
}

function saveInvoiceOverride(orderObj, partyDetails, shopDetails) {
    if (!orderObj) return;
    const keys = [
        orderObj.id,
        orderObj._id,
        orderObj.billNumber,
        orderObj.billNo,
        orderObj.orderNumber,
        orderObj.offlineId
    ].filter(Boolean);

    const payload = JSON.stringify({ partyDetails, shopDetails, updatedAt: new Date().toISOString() });

    keys.forEach(key => {
        try {
            localStorage.setItem(`km_invoice_override_${key}`, payload);
        } catch (e) {
            console.warn('Failed to save invoice override:', key, e);
        }
    });

    // Also update order object in-memory
    orderObj.customerName = partyDetails.name;
    orderObj.customerAddress = partyDetails.address;
    orderObj.gstin = partyDetails.gstin;
    orderObj.customerPhone = partyDetails.phone;
    orderObj.editedPartyDetails = partyDetails;
    orderObj.editedShopDetails = shopDetails;
}

import { getCachedMasterData } from '../services/OfflineSyncService.js';
import { getEffectiveGstDetails } from '../api/printerUtils.js';
import { getDeviceDate } from '../utils/deviceTimeUtils.js';

export default function InvoicePdfModal({ order, shop, customer, inventory = [], onClose, onSave, autoDownload = false }) {

    // ── Load shop details from Profile (km_user) ─────────────────────────────
    const getShopFromStorage = () => {
        try {
            const u = JSON.parse(localStorage.getItem('km_user') || '{}');
            const tax = (u.gstPercentage !== undefined && u.gstPercentage !== null && u.gstPercentage !== '')
                ? Number(u.gstPercentage)
                : ((u.taxRate !== undefined && u.taxRate !== null && u.taxRate !== '') ? Number(u.taxRate) : 0);
            return {
                name: u.restaurantName || u.businessName || u.name || shop?.name || 'ProBloom Store',
                subName: u.subName || u.shopSubName || shop?.subName || '',
                address: u.address || shop?.address || '',
                gstin: u.gstNumber || u.gstin || shop?.gstNumber || shop?.gstin || '',
                phone: u.mobile || u.phone || shop?.phone || '',
                accName: u.bankAccountName || u.accName || u.restaurantName || u.businessName || 'ProBloom Store',
                accNo: u.bankAccountNumber || u.accNo || '',
                ifsc: u.bankIfsc || u.ifsc || '',
                bankName: u.bankName || '',
                branch: u.bankBranch || u.branch || '',
                taxRate: isNaN(tax) || tax < 0 ? 0 : tax,
            };
        } catch (e) { return {}; }
    };

    const [shopDetails, setShopDetails] = useState(() => {
        const savedOverride = getSavedInvoiceOverride(order, shop);
        if (savedOverride?.shopDetails) return savedOverride.shopDetails;
        if (order?.editedShopDetails) return order.editedShopDetails;

        const s = getShopFromStorage();
        return {
            name: s.name || shop?.name || 'ProBloom Store',
            subName: s.subName || shop?.subName || '',
            address: s.address || shop?.address || '',
            gstin: s.gstin || shop?.gstin || shop?.gstNumber || '',
            phone: s.phone || shop?.phone || '',
            accName: s.accName || '',
            accNo: s.accNo || '',
            ifsc: s.ifsc || '',
            bankName: s.bankName || '',
            branch: s.branch || '',
            taxRate: s.taxRate,
        };
    });

    const [partyDetails, setPartyDetails] = useState(() => {
        const savedOverride = getSavedInvoiceOverride(order, shop);
        if (savedOverride?.partyDetails) return savedOverride.partyDetails;
        if (order?.editedPartyDetails) return order.editedPartyDetails;

        return {
            name: customer?.name || order?.customerName || order?.partyName || 'WALK-IN CUSTOMER',
            address: customer?.address || order?.customerAddress || '',
            phone: customer?.phone || order?.customerPhone || '',
            gstin: customer?.gstin || customer?.gst || order?.gstin || 'UNREGISTERED',
            accName: customer?.bankAccountName || customer?.accName || '',
            accNo: customer?.bankAccountNumber || customer?.accNo || '',
            ifsc: customer?.bankIfsc || customer?.ifsc || '',
            bankName: customer?.bankName || '',
            branch: customer?.bankBranch || customer?.branch || '',
        };
    });

    const [isEditing, setIsEditing] = useState(false);
    const [saveMessage, setSaveMessage] = useState('');

    const handleSaveDetails = () => {
        // 1. Save per-order invoice override to localStorage & mutate order object
        saveInvoiceOverride(order, partyDetails, shopDetails);

        // 2. Save profile store & bank details to km_user in localStorage
        try {
            const u = JSON.parse(localStorage.getItem('km_user') || '{}');
            const updatedUser = {
                ...u,
                restaurantName: shopDetails.name,
                businessName: shopDetails.name,
                subName: shopDetails.subName || '',
                address: shopDetails.address,
                gstNumber: shopDetails.gstin,
                gstin: shopDetails.gstin,
                mobile: shopDetails.phone,
                phone: shopDetails.phone,
                bankAccountName: shopDetails.accName,
                accName: shopDetails.accName,
                bankAccountNumber: shopDetails.accNo,
                accNo: shopDetails.accNo,
                bankIfsc: shopDetails.ifsc,
                ifsc: shopDetails.ifsc,
                bankName: shopDetails.bankName,
                bankBranch: shopDetails.branch,
                branch: shopDetails.branch,
            };
            localStorage.setItem('km_user', JSON.stringify(updatedUser));
        } catch (e) {
            console.error('Error saving shop details:', e);
        }

        if (onSave) {
            onSave({ shopDetails, partyDetails, order });
        }

        setIsEditing(false);
        setSaveMessage('✓ Invoice & Store details saved successfully!');
        setTimeout(() => setSaveMessage(''), 3500);
    };

    useEffect(() => {
        const savedOverride = getSavedInvoiceOverride(order, shop);
        if (savedOverride?.shopDetails) {
            setShopDetails(savedOverride.shopDetails);
            return;
        }
        if (order?.editedShopDetails) {
            setShopDetails(order.editedShopDetails);
            return;
        }

        const s = getShopFromStorage();
        setShopDetails(prev => ({
            ...prev,
            name: s.name || shop?.name || prev.name,
            address: s.address || shop?.address || prev.address,
            gstin: s.gstin || shop?.gstin || shop?.gstNumber || prev.gstin,
            phone: s.phone || shop?.phone || prev.phone,
            accName: s.accName || prev.accName,
            accNo: s.accNo || prev.accNo,
            ifsc: s.ifsc || prev.ifsc,
            bankName: s.bankName || prev.bankName,
            branch: s.branch || prev.branch,
            taxRate: s.taxRate !== undefined ? s.taxRate : prev.taxRate,
        }));
    }, [shop, order]);

    useEffect(() => {
        const savedOverride = getSavedInvoiceOverride(order, shop);
        if (savedOverride?.partyDetails) {
            setPartyDetails(savedOverride.partyDetails);
            return;
        }
        if (order?.editedPartyDetails) {
            setPartyDetails(order.editedPartyDetails);
            return;
        }

        setPartyDetails(prev => ({
            ...prev,
            name: customer?.name || order?.customerName || prev.name,
            address: customer?.address || order?.customerAddress || prev.address,
            phone: customer?.phone || order?.customerPhone || prev.phone,
            gstin: customer?.gstin || customer?.gst || order?.gstin || prev.gstin,
            accName: customer?.bankAccountName || customer?.accName || prev.accName,
            accNo: customer?.bankAccountNumber || customer?.accNo || prev.accNo,
            ifsc: customer?.bankIfsc || customer?.ifsc || prev.ifsc,
            bankName: customer?.bankName || prev.bankName,
            branch: customer?.bankBranch || customer?.branch || prev.branch,
        }));
    }, [customer, order]);

    if (!order) return null;

    const orderNo = order.orderNumber || order.billNumber || order.offlineId || order.id || 'N/A';
    const noteBillDate = order.notes && typeof order.notes === 'string' ? order.notes.match(/\|\|BILLDATE:(.*?)\|\|/)?.[1] : null;
    const chosenBillDate = order.billDate || noteBillDate || order.orderDate;
    const invoiceDate = getDeviceDate(order).toLocaleDateString('en-IN', {
        day: '2-digit',
        month: '2-digit',
        year: 'numeric'
    });

    const items = order.items || order.orderItems || [];
    const subtotal = Number(order.subtotal || order.total || order.grandTotal || 0);
    const discount = Number(order.discount || order.discountAmount || 0);
    const netTotal = subtotal - discount;

    // 1. Configuration GST Percentage
    const uObj = (() => {
        try { return JSON.parse(localStorage.getItem('km_user') || '{}'); } catch (_) { return {}; }
    })();

    const configGst = (() => {
        const candidates = [
            uObj?.gstPercentage,
            uObj?.taxRate,
            shopDetails?.gstPercentage,
            shopDetails?.taxRate,
            shop?.gstPercentage,
            shop?.taxRate
        ];
        for (const c of candidates) {
            if (c !== undefined && c !== null && c !== '' && !isNaN(Number(c)) && Number(c) >= 0) {
                return Number(c);
            }
        }
        return 0;
    })();

    // 2. Inventory list for stock lookup
    const inventoryList = (() => {
        if (Array.isArray(inventory) && inventory.length > 0) return inventory;
        try {
            const cached = getCachedMasterData('INVENTORY');
            if (Array.isArray(cached) && cached.length > 0) return cached;
        } catch (_) { }
        try {
            const raw = localStorage.getItem('km_inventory') || localStorage.getItem('inventory_items');
            if (raw) return JSON.parse(raw);
        } catch (_) { }
        return [];
    })();

    // 3. Resolve GST for each line item
    const resolvedItems = items.map(item => {
        let itemGst = (item.gstRate !== undefined && item.gstRate !== null && item.gstRate !== '')
            ? Number(item.gstRate)
            : ((item.gstPercent !== undefined && item.gstPercent !== null && item.gstPercent !== '')
                ? Number(item.gstPercent)
                : ((item.taxRate !== undefined && item.taxRate !== null && item.taxRate !== '')
                    ? Number(item.taxRate)
                    : ((item.gst !== undefined && item.gst !== null && item.gst !== '')
                        ? Number(item.gst)
                        : null)));

        if (itemGst === null || isNaN(itemGst) || itemGst === 0) {
            const rawName = String(item.name || item.itemName || '').replace(/\s*\(Return\)|\s*\(Free\)/gi, '').trim().toLowerCase();
            const itemId = item.inventoryItemId || item.itemId || item._id || item.id;

            const matchedInv = inventoryList.find(inv => {
                if (itemId && (String(inv._id) === String(itemId) || String(inv.id) === String(itemId))) return true;
                const invName = String(inv.name || inv.itemName || '').trim().toLowerCase();
                return rawName && invName && invName === rawName;
            });

            if (matchedInv) {
                const invGst = (matchedInv.gstPercent !== undefined && matchedInv.gstPercent !== null && matchedInv.gstPercent !== '')
                    ? Number(matchedInv.gstPercent)
                    : ((matchedInv.gstRate !== undefined && matchedInv.gstRate !== null && matchedInv.gstRate !== '')
                        ? Number(matchedInv.gstRate)
                        : ((matchedInv.taxRate !== undefined && matchedInv.taxRate !== null && matchedInv.taxRate !== '')
                            ? Number(matchedInv.taxRate)
                            : ((matchedInv.gst !== undefined && matchedInv.gst !== null && matchedInv.gst !== '')
                                ? Number(matchedInv.gst)
                                : null)));

                if (invGst !== null && !isNaN(invGst) && invGst > 0) {
                    itemGst = invGst;
                }
            }
        }

        const hasStockGst = itemGst !== null && !isNaN(itemGst) && itemGst > 0;
        return {
            ...item,
            resolvedGst: hasStockGst ? itemGst : null,
            hasStockGst
        };
    });

    // 4. GST column & Title Resolution
    // Under GST laws, TAX INVOICE is ONLY issued if GST tax is charged on items.
    // If tax is 0 or exempt, it is issued as a BILL OF SUPPLY.
    const totalTaxAmount = Number(order?.taxAmount || order?.totalTax || order?.gstAmount || 0);
    const hasAnyStockGst = resolvedItems.some(i => i.hasStockGst && Number(i.resolvedGst) > 0);
    const gstInfo = getEffectiveGstDetails(order);

    const isTaxInvoice = Boolean(gstInfo?.isGstActive && (totalTaxAmount > 0 || hasAnyStockGst));
    const [titleOverride, setTitleOverride] = useState(null);
    const invoiceTitle = titleOverride || (isTaxInvoice ? 'TAX INVOICE' : 'BILL OF SUPPLY');
    const showGstColumn = invoiceTitle === 'TAX INVOICE' && (hasAnyStockGst || totalTaxAmount > 0);

    const invoiceSheetRef = useRef(null);
    const [isGeneratingPdf, setIsGeneratingPdf] = useState(false);

    // ── html2canvas PDF Generator (Supports Tamil & All Unicode Glyphs) ──────────
    const generatePDFDoc = async () => {
        try {
            const element = invoiceSheetRef.current || document.querySelector('.invoice-sheet');
            if (!element) return null;

            const canvas = await html2canvas(element, {
                scale: 2.5,
                useCORS: true,
                logging: false,
                backgroundColor: '#ffffff'
            });

            const imgData = canvas.toDataURL('image/png');
            const pdf = new jsPDF({ orientation: 'portrait', unit: 'mm', format: 'a4' });
            const pdfWidth = pdf.internal.pageSize.getWidth();
            const pdfHeight = pdf.internal.pageSize.getHeight();
            const margin = 10;
            const printWidth = pdfWidth - (margin * 2);
            const totalPrintHeight = (canvas.height * printWidth) / canvas.width;

            if (totalPrintHeight <= (pdfHeight - margin * 2)) {
                pdf.addImage(imgData, 'PNG', margin, margin, printWidth, totalPrintHeight);
            } else {
                let heightLeft = totalPrintHeight;
                let position = margin;
                pdf.addImage(imgData, 'PNG', margin, position, printWidth, totalPrintHeight);
                heightLeft -= (pdfHeight - margin * 2);

                while (heightLeft > 0) {
                    position = position - pdfHeight;
                    pdf.addPage();
                    pdf.addImage(imgData, 'PNG', margin, position, printWidth, totalPrintHeight);
                    heightLeft -= pdfHeight;
                }
            }
            return pdf;
        } catch (err) {
            console.error('Error generating canvas PDF:', err);
            return null;
        }
    };

    const handleDownloadPDF = async () => {
        if (isGeneratingPdf) return;
        setIsGeneratingPdf(true);
        try {
            const doc = await generatePDFDoc();
            if (doc) {
                const prefix = invoiceTitle === 'BILL OF SUPPLY' ? 'Bill_Of_Supply' : 'Tax_Invoice';
                doc.save(`${prefix}_${orderNo}.pdf`);
            }
        } catch (e) {
            console.error('Failed downloading PDF:', e);
        } finally {
            setIsGeneratingPdf(false);
        }
    };

    const handlePrintInvoice = () => {
        const sheet = invoiceSheetRef.current || document.querySelector('.invoice-sheet');
        if (!sheet) return;
        const printWin = window.open('', '_blank');
        if (!printWin) {
            window.print();
            return;
        }
        printWin.document.write(`
            <!DOCTYPE html>
            <html>
                <head>
                    <title>${invoiceTitle} - ${orderNo}</title>
                    <style>
                        body { margin: 0; padding: 15px; font-family: Arial, sans-serif; background: #fff; }
                        .invoice-sheet { width: 100%; max-width: 800px; margin: 0 auto; }
                        table { border-collapse: collapse; width: 100%; }
                        th, td { border: 1px solid #000; padding: 6px; }
                        @media print {
                            body { padding: 0; }
                        }
                    </style>
                </head>
                <body>
                    ${sheet.outerHTML}
                    <script>
                        window.onload = function() {
                            window.print();
                            setTimeout(function() { window.close(); }, 500);
                        };
                    </script>
                </body>
            </html>
        `);
        printWin.document.close();
    };

    useEffect(() => {
        if (!autoDownload || !order) return;
        const timer = setTimeout(() => {
            handleDownloadPDF();
        }, 450);
        return () => clearTimeout(timer);
    }, [autoDownload, order]);

    const handleSharePDF = async () => {
        if (isGeneratingPdf) return;
        setIsGeneratingPdf(true);
        try {
            const doc = await generatePDFDoc();
            if (doc) {
                const prefix = invoiceTitle === 'BILL OF SUPPLY' ? 'Bill_Of_Supply' : 'Tax_Invoice';
                doc.save(`${prefix}_${orderNo}.pdf`);
            }
        } catch (e) {
            console.error('Failed sharing PDF:', e);
        } finally {
            setIsGeneratingPdf(false);
        }

        const text = `📄 *${invoiceTitle} #${orderNo}*\nStore: ${shopDetails.name}\nParty: ${partyDetails.name}\nTotal: ₹${netTotal.toFixed(2)}\nInvoice Date: ${invoiceDate}\n_Powered by ProBloom_`;
        const phone = partyDetails.phone ? partyDetails.phone.replace(/\D/g, '') : '';
        const cleanP = phone.length === 10 ? '91' + phone : phone;
        const waUrl = cleanP
            ? `https://api.whatsapp.com/send?phone=${cleanP}&text=${encodeURIComponent(text)}`
            : `https://api.whatsapp.com/send?text=${encodeURIComponent(text)}`;
        window.open(waUrl, '_blank');
    };

    const renderSheetHTML = () => (
        <div className="invoice-sheet" ref={invoiceSheetRef}>
            {/* HEADER */}
            <div className="inv-row inv-top-box">
                <div className="inv-col inv-store-info">
                    <h2 className="inv-store-title">{shopDetails.name}</h2>
                    {shopDetails.subName && (
                        <p className="inv-store-subname" style={{ margin: '2px 0 4px', fontSize: '13px', fontWeight: 'normal', color: '#334155' }}>
                            {shopDetails.subName}
                        </p>
                    )}
                    <p className="inv-store-addr">{shopDetails.address}</p>
                    <p className="inv-store-gst">GST NO: {shopDetails.gstin}</p>
                    <p className="inv-store-contact">CONTACT NO : {shopDetails.phone}</p>
                </div>
                <div className="inv-col inv-num-info">
                    <div className="inv-badge-title" style={{ textAlign: 'right', fontWeight: 800, fontSize: '15px', color: '#0f172a', letterSpacing: '0.5px', marginBottom: '6px' }}>
                        {invoiceTitle}
                    </div>
                    <div className="inv-num-row">
                        <span>INVOICE NO:</span> <strong>{orderNo}</strong>
                    </div>
                    <div className="inv-num-row">
                        <span>INVOICE DATE:</span> <strong>{invoiceDate}</strong>
                    </div>
                </div>
            </div>

            {/* PARTY DETAILS (FULL CONTAINER) */}
            <div className="inv-row inv-mid-box">
                <div className="inv-col inv-party-info">
                    <div className="inv-box-label">PARTY NAME : <strong>{partyDetails.name}</strong></div>
                    <p className="inv-party-addr">{partyDetails.address}</p>
                    <div className="inv-party-bottom">
                        <span>GST # {partyDetails.gstin}</span>
                        {partyDetails.phone && <span>PH: {partyDetails.phone}</span>}
                    </div>
                </div>
            </div>

            {/* TABLE (HSN CODE REMOVED) */}
            <table className="inv-table">
                <thead>
                    <tr>
                        <th style={{ width: '6%' }}>S.NO</th>
                        <th style={{ width: showGstColumn ? '50%' : '60%' }}>PRODUCT NAME</th>
                        <th style={{ width: '12%', textAlign: 'right' }}>RATE</th>
                        <th style={{ width: '10%', textAlign: 'center' }}>QTY</th>
                        {showGstColumn && <th style={{ width: '10%', textAlign: 'center' }}>GST RATE</th>}
                        <th style={{ width: '12%', textAlign: 'right' }}>AMOUNT</th>
                    </tr>
                </thead>
                <tbody>
                    {resolvedItems.map((item, idx) => {
                        const qty = item.qty || item.quantity || 1;
                        const rate = Number(item.price || item.rate || 0).toFixed(2);
                        const amt = (qty * Number(item.price || 0)).toFixed(2);
                        const fQty = formatInvoiceQty(qty);

                        let gstDisplay = '-';
                        if (item.hasStockGst) {
                            gstDisplay = `${item.resolvedGst}%`;
                        } else if (configGst > 0) {
                            gstDisplay = `${configGst}%`;
                        } else {
                            gstDisplay = '-';
                        }

                        return (
                            <tr key={idx}>
                                <td style={{ textAlign: 'center' }}>{idx + 1}</td>
                                <td>{item.name || item.itemName}</td>
                                <td style={{ textAlign: 'right' }}>{rate}</td>
                                <td style={{ textAlign: 'center' }}>{fQty}</td>
                                {showGstColumn && <td style={{ textAlign: 'center' }}>{gstDisplay}</td>}
                                <td style={{ textAlign: 'right' }}>{amt}</td>
                            </tr>
                        );
                    })}
                </tbody>
            </table>

            {/* TOTALS & PAYMENT BREAKDOWN */}
            {(() => {
                const pMethod = (order.paymentMethod || order.payment || 'Cash').toUpperCase();
                const pAmt = order.paidAmount !== undefined && order.paidAmount !== null
                    ? Number(order.paidAmount)
                    : (pMethod === 'CREDIT' ? 0 : netTotal);
                const bAmt = Math.max(0, netTotal - pAmt);
                return (
                    <div style={{ border: '1px solid #000', borderTop: 'none', padding: '10px 14px', display: 'flex', justifyContent: 'space-between', alignItems: 'center', background: '#f8fafc' }}>
                        <div style={{ fontSize: 11, display: 'flex', flexDirection: 'column', gap: '4px', fontWeight: 700 }}>
                            <div style={{ color: '#0f172a' }}>
                                PAYMENT MODE: {pMethod}
                            </div>
                            <div style={{ color: '#16a34a' }}>
                                PAID AMOUNT: ₹{pAmt.toFixed(2)}
                            </div>
                            <div style={{ color: bAmt > 0 ? '#dc2626' : '#16a34a' }}>
                                {bAmt > 0 ? `BALANCE DUE: ₹${bAmt.toFixed(2)}` : '✓ STATUS: SETTLED'}
                            </div>
                        </div>
                        <div style={{ textAlign: 'right' }}>
                            <span style={{ fontSize: 11, fontWeight: 700, color: '#64748b', marginRight: 10 }}>TOTAL AMOUNT:</span>
                            <span style={{ fontSize: 16, fontWeight: 800, color: '#0f172a' }}>₹{netTotal.toFixed(2)}</span>
                        </div>
                    </div>
                );
            })()}
        </div>
    );

    return (
        <div className="invoice-pdf-backdrop" onClick={onClose}>
            <div className="invoice-pdf-modal" onClick={e => e.stopPropagation()}>

                {/* Header Toolbar */}
                <div className="invoice-pdf-head">
                    <div className="invoice-pdf-title">
                        <h3>📄 {invoiceTitle} Preview</h3>
                        <span className="invoice-pdf-sub">Invoice #{orderNo}</span>
                    </div>
                    <div className="invoice-pdf-actions">
                        {isEditing && (
                            <button
                                type="button"
                                className="invoice-btn-save-head"
                                onClick={handleSaveDetails}
                            >
                                💾 Save Changes
                            </button>
                        )}
                        <button
                            type="button"
                            className="invoice-btn-edit"
                            style={{ background: '#f8fafc', color: '#0f172a', border: '1px solid #cbd5e1', fontWeight: 700 }}
                            onClick={() => setTitleOverride(invoiceTitle === 'BILL OF SUPPLY' ? 'TAX INVOICE' : 'BILL OF SUPPLY')}
                            title="Click to toggle between BILL OF SUPPLY and TAX INVOICE"
                        >
                            🏷️ {invoiceTitle} ▾
                        </button>
                        <button
                            type="button"
                            className={`invoice-btn-edit ${isEditing ? 'active' : ''}`}
                            onClick={() => setIsEditing(!isEditing)}
                        >
                            {isEditing ? '👁️ View Invoice' : '✏️ Edit Details'}
                        </button>
                        <button
                            type="button"
                            className="invoice-btn-dl"
                            onClick={handleDownloadPDF}
                            disabled={isGeneratingPdf}
                        >
                            {isGeneratingPdf ? '⏳ Generating PDF...' : '⏬ Download PDF'}
                        </button>
                        <button
                            type="button"
                            className="invoice-btn-print"
                            style={{ background: '#6366f1', color: '#ffffff' }}
                            onClick={handlePrintInvoice}
                        >
                            🖨️ Print
                        </button>
                        <button
                            type="button"
                            className="invoice-btn-share"
                            onClick={handleSharePDF}
                            disabled={isGeneratingPdf}
                        >
                            💬 Share Invoice
                        </button>
                        <button type="button" className="invoice-btn-close" onClick={onClose}>✕</button>
                    </div>
                </div>

                {/* Off-screen Sheet for PDF capture when editing */}
                {isEditing && (
                    <div style={{ position: 'absolute', left: '-9999px', top: '-9999px', pointerEvents: 'none', width: '800px', background: '#ffffff' }}>
                        {renderSheetHTML()}
                    </div>
                )}

                {/* Save Success Toast Banner */}
                {saveMessage && (
                    <div className="invoice-save-toast">
                        {saveMessage}
                    </div>
                )}

                {/* Edit Drawer */}
                {isEditing ? (
                    <div className="invoice-pdf-edit-panel">
                        <div className="invoice-edit-header-row">
                            <h4>✏️ Edit Party &amp; Store Info (On-The-Fly)</h4>
                            <button
                                type="button"
                                className="invoice-btn-save-top"
                                onClick={handleSaveDetails}
                            >
                                💾 Save &amp; Apply
                            </button>
                        </div>
                        <div className="invoice-edit-grid">
                            {/* Party / Customer */}
                            <div className="invoice-edit-section">
                                <h5>Customer / Party Details</h5>
                                <label>Party Name</label>
                                <input type="text" value={partyDetails.name} onChange={e => setPartyDetails({ ...partyDetails, name: e.target.value })} />
                                <label>Party Address</label>
                                <textarea rows={2} value={partyDetails.address} onChange={e => setPartyDetails({ ...partyDetails, address: e.target.value })} />
                                <label>GSTIN #</label>
                                <input type="text" value={partyDetails.gstin} onChange={e => setPartyDetails({ ...partyDetails, gstin: e.target.value })} />
                                <label>Phone</label>
                                <input type="text" value={partyDetails.phone} onChange={e => setPartyDetails({ ...partyDetails, phone: e.target.value })} />
                            </div>

                            {/* Shop / Bank */}
                            <div className="invoice-edit-section">
                                <h5>Store &amp; Bank Details</h5>
                                <label>Store Name</label>
                                <input type="text" value={shopDetails.name} onChange={e => setShopDetails({ ...shopDetails, name: e.target.value })} />
                                <label>Company Sub Name / Tagline</label>
                                <input type="text" placeholder="e.g. Wholesale & Retail / Branch Name" value={shopDetails.subName || ''} onChange={e => setShopDetails({ ...shopDetails, subName: e.target.value })} />
                                <label>Store Address</label>
                                <input type="text" value={shopDetails.address} onChange={e => setShopDetails({ ...shopDetails, address: e.target.value })} />
                                <label>Store GSTIN</label>
                                <input type="text" value={shopDetails.gstin} onChange={e => setShopDetails({ ...shopDetails, gstin: e.target.value })} />
                                <label>A/C Name</label>
                                <input type="text" value={shopDetails.accName} onChange={e => setShopDetails({ ...shopDetails, accName: e.target.value })} />
                                <label>A/C No</label>
                                <input type="text" value={shopDetails.accNo} onChange={e => setShopDetails({ ...shopDetails, accNo: e.target.value })} />
                                <label>IFSC Code</label>
                                <input type="text" value={shopDetails.ifsc} onChange={e => setShopDetails({ ...shopDetails, ifsc: e.target.value })} />
                                <label>Bank Name &amp; Branch</label>
                                <input type="text" placeholder="e.g. CANARA BANK" value={shopDetails.bankName} onChange={e => setShopDetails({ ...shopDetails, bankName: e.target.value })} />
                                <input type="text" placeholder="Branch" value={shopDetails.branch} onChange={e => setShopDetails({ ...shopDetails, branch: e.target.value })} />
                            </div>
                        </div>

                        {/* Bottom Action Footer Bar */}
                        <div className="invoice-edit-actions-bar">
                            <button
                                type="button"
                                className="invoice-btn-save-drawer"
                                onClick={handleSaveDetails}
                            >
                                💾 Save &amp; Apply Changes
                            </button>
                            <button
                                type="button"
                                className="invoice-btn-cancel-drawer"
                                onClick={() => setIsEditing(false)}
                            >
                                👁️ Cancel &amp; View Preview
                            </button>
                        </div>
                    </div>
                ) : (
                    /* Invoice Sheet Preview */
                    <div className="invoice-pdf-sheet-wrapper">
                        {renderSheetHTML()}
                    </div>
                )}
            </div>
        </div>
    );
}
