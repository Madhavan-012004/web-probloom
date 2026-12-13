import React, { useState } from 'react';
import useLinePOS, { getDisplayBillNumber } from './useLinePOS.js';
import BillSuccessModal from '../components/BillSuccessModal.jsx';
import InvoicePdfModal from '../components/InvoicePdfModal.jsx';
import { EditPaymentModal } from './LineMobilePOS.jsx';
import { printBill } from '../api/printerUtils.js';
import { shareViaWhatsApp, shareViaSMS } from '../utils/billSharer.js';
import { getItemImage, formatImageUrl } from '../services/itemImageService.js';
import { formatDeviceDateTime } from '../utils/deviceTimeUtils.js';
import './LinePOS.css';

// ── Helpers ────────────────────────────────────────────────────────────────
const currency = (v) => `₹${Number(v || 0).toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
const initials = (name = '') => name.split(' ').map(w => w[0]).join('').slice(0, 2).toUpperCase() || '?';

// ── Item Card ──────────────────────────────────────────────────────────────
function ItemCard({ item, onAdd, cartLines = [], onQty }) {
    const rawSrc = getItemImage(item) || item.image || item.imageUrl;
    const imgSrc = formatImageUrl(rawSrc);

    let saleQty = 0;
    let returnQty = 0;
    let freeQty = 0;

    cartLines.forEach(c => {
        const isRet = c.itemType === 'RETURN' || c.isReturn;
        const isFr = c.itemType === 'FREE' || c.isFree;
        const qty = Number(c.qty || 0);
        if (isRet) returnQty += qty;
        else if (isFr) freeQty += qty;
        else saleQty += qty;
    });

    const inCart = saleQty > 0 || returnQty > 0 || freeQty > 0;
    const totalCartQty = saleQty + returnQty + freeQty;
    const activeModesCount = (saleQty > 0 ? 1 : 0) + (returnQty > 0 ? 1 : 0) + (freeQty > 0 ? 1 : 0);

    let modeClass = '';
    let containerStyle = {};
    if (activeModesCount >= 2) {
        modeClass = 'is-mixed-card';
        containerStyle = { border: '2.5px solid #8b5cf6', background: 'linear-gradient(135deg, rgba(16, 185, 129, 0.12) 0%, rgba(234, 179, 8, 0.12) 50%, rgba(239, 68, 68, 0.12) 100%)', boxShadow: '0 0 14px rgba(139, 92, 246, 0.5)' };
    } else if (freeQty > 0) {
        modeClass = 'is-free-card';
        containerStyle = { border: '2.5px solid #eab308', boxShadow: '0 0 14px rgba(234, 179, 8, 0.45)', background: '#fefce8' };
    } else if (returnQty > 0) {
        modeClass = 'is-return-card';
        containerStyle = { border: '2.5px solid #ef4444', boxShadow: '0 0 14px rgba(239, 68, 68, 0.45)', background: '#fef2f2' };
    } else if (saleQty > 0) {
        modeClass = 'is-sale-card';
        containerStyle = { border: '2.5px solid #10b981', boxShadow: '0 0 14px rgba(16, 185, 129, 0.45)', background: '#f0fdf4' };
    }

    const handleDecrease = (e) => {
        e.stopPropagation();
        if (cartLines.length > 0) {
            const targetLine = cartLines[cartLines.length - 1];
            const curQty = Number(targetLine.qty || 0);
            const nextQty = Math.max(0, Math.round((curQty - 1) * 1000) / 1000);
            if (onQty) {
                onQty(targetLine.cartId, nextQty);
            }
        }
    };

    const handleIncrease = (e) => {
        e.stopPropagation();
        onAdd(item);
    };

    return (
        <div
            className={`lpos-app-icon-card ${inCart ? 'in-cart' : ''} ${modeClass}`}
            onClick={() => onAdd(item)}
            title={`Add ${item.name}`}
            style={{ position: 'relative', ...containerStyle }}
        >
            {/* Full-width Media / Image Top Area */}
            <div className="lpos-card-media-wrap">
                {inCart && (
                    <>
                        {saleQty > 0 && <span className="lpos-cart-badge-check sale" title={`${saleQty} Sale`}>{saleQty}</span>}
                        {returnQty > 0 && <span className="lpos-cart-badge-check return" title={`${returnQty} Return`}>{returnQty}</span>}
                        {freeQty > 0 && <span className="lpos-cart-badge-check free" title={`${freeQty} Free`}>{freeQty}</span>}
                    </>
                )}

                <span className="lpos-app-price-badge">
                    ₹{item.price != null ? item.price : (item.sellingPrice || 0)}
                </span>

                {imgSrc ? (
                    <img
                        className="lpos-card-img"
                        src={imgSrc}
                        alt={item.name}
                        onError={(e) => { e.target.onerror = null; e.target.style.display = 'none'; }}
                    />
                ) : (
                    <div className="lpos-card-img-placeholder">
                        <span className="lpos-placeholder-emoji">📦</span>
                    </div>
                )}
            </div>

            {/* Bottom Info Body */}
            <div className="lpos-card-info-body">
                <span className="lpos-app-icon-title">{item.name}</span>

                {/* Direct Quantity Stepper Control (Wider, 2 Separated Sides, No Middle Text) */}
                {inCart && (
                    <div className="lpos-card-stepper-inline" onClick={e => e.stopPropagation()}>
                        <button
                            type="button"
                            className="lpos-card-stepper-btn minus"
                            onClick={handleDecrease}
                            title="Decrease Quantity"
                        >
                            −
                        </button>
                        <button
                            type="button"
                            className="lpos-card-stepper-btn plus"
                            onClick={handleIncrease}
                            title="Increase Quantity"
                        >
                            +
                        </button>
                    </div>
                )}
            </div>
        </div>
    );
}

function CartRow({ item, onQty, onUnitPrice, onUpdateType, onRemove, onAddSpecific }) {
    const isRet = item.itemType === 'RETURN' || item.isReturn;
    const isFr = item.itemType === 'FREE' || item.isFree;
    const itemType = item.itemType || (isRet ? 'RETURN' : isFr ? 'FREE' : 'SALE');

    const lineTotal = isFr ? 0 : item.price * item.qty * (isRet ? -1 : 1);
    const hasDiscount = !isFr && item.standardPrice != null && item.price < item.standardPrice;
    const diffPerUnit = hasDiscount ? (item.standardPrice - item.price) : 0;

    const handleCycleType = () => {
        const nextType = itemType === 'SALE' ? 'RETURN' : itemType === 'RETURN' ? 'FREE' : 'SALE';
        onUpdateType(item.cartId, nextType);
    };

    return (
        <div className={`lpos-cart-item ${isRet ? 'return-row' : ''} ${isFr ? 'free-row' : ''}`}>
            {/* ROW 1: Type Badge, Full Item Name, Line Total, Remove Button */}
            <div className="lpos-cart-row-1">
                <div className="lpos-cart-item-title-group">
                    <button
                        className={`lpos-badge-pill ${itemType.toLowerCase()}`}
                        onClick={handleCycleType}
                        title="Click to cycle item type (Sale ➔ Return ➔ Free)"
                    >
                        {isRet ? '↩ RETURN' : isFr ? '🎁 FREE' : '🏷️ SALE'}
                    </button>
                    <span className="lpos-cart-item-name" title={item.name}>{item.name}</span>
                </div>

                <div className="lpos-cart-item-price-group">
                    <span className={`lpos-cart-item-price ${isRet ? 'negative' : ''} ${isFr ? 'free-tag' : ''}`}>
                        {isFr ? 'FREE' : currency(lineTotal)}
                    </span>
                    <button className="lpos-cart-remove" onClick={() => onRemove(item.cartId)} title="Remove item from cart">✕</button>
                </div>
            </div>

            {hasDiscount && (
                <div className="lpos-cart-discount-notice">
                    Std ₹{item.standardPrice} (Saved ₹{diffPerUnit.toFixed(2)}/unit)
                </div>
            )}

            {/* ROW 2: Editable Unit Rate, Quantity Stepper, and Add-As Quick Buttons */}
            <div className="lpos-cart-row-2">
                {!isFr ? (
                    <div className="lpos-rate-box">
                        <span className="lpos-rate-label">Rate ₹</span>
                        <input
                            className="lpos-unit-price-input"
                            type="number"
                            step="0.01"
                            min="0"
                            value={item.price}
                            onChange={e => onUnitPrice(item.cartId, e.target.value)}
                            title="Edit unit price"
                        />
                    </div>
                ) : (
                    <span className="lpos-free-pill">🎁 Price ₹0.00</span>
                )}

                <div className="lpos-qty-stepper">
                    <button className="lpos-qty-btn" onClick={() => onQty(item.cartId, Math.max(0, Math.round((Number(item.qty || 0) - 1) * 1000) / 1000))}>−</button>
                    <input
                        className="lpos-qty-val"
                        type="number"
                        step="any"
                        min="0"
                        value={item.qty}
                        onChange={e => {
                            const val = e.target.value;
                            if (val === '' || val === '.' || val === '0.') {
                                onQty(item.cartId, val);
                            } else {
                                const num = parseFloat(val);
                                onQty(item.cartId, isNaN(num) ? val : num);
                            }
                        }}
                    />
                    <button className="lpos-qty-btn" onClick={() => onQty(item.cartId, Math.round((Number(item.qty || 0) + 1) * 1000) / 1000)}>+</button>
                </div>
            </div>
        </div>
    );
}

// ── History Drawer Modal / Overlay ──────────────────────────────────────────
function HistoryDrawer({ shop, history, loading, onClose, onAddItem, inventory, onOpenPdfInvoice, onEditPayment, getOrderPaymentDetails, settleDirectCredit }) {
    const [settleAmt, setSettleAmt] = useState('');
    const [settleMode, setSettleMode] = useState('Cash');

    const totalShopBal = (history || []).reduce((acc, order) => {
        const pay = getOrderPaymentDetails ? getOrderPaymentDetails(order) : { balance: 0 };
        return acc + (pay.balance || 0);
    }, 0);

    return (
        <div className="lpos-drawer-backdrop" onClick={onClose}>
            <div className="lpos-history-drawer" onClick={(e) => e.stopPropagation()}>
                <div className="lpos-drawer-head" style={{ padding: '14px 16px', background: '#f8fafc', borderBottom: '1px solid #e2e8f0' }}>
                    <div className="lpos-drawer-title-wrap" style={{ flex: 1 }}>
                        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginRight: 15 }}>
                            <div>
                                <h4 style={{ margin: 0, fontSize: 16, display: 'flex', alignItems: 'center', gap: 6, color: '#0f172a' }}>
                                    📜 {shop?.name}
                                </h4>
                                {shop?.phone && <div style={{ fontSize: 12, color: '#64748b', marginTop: 2 }}>📞 {shop.phone}</div>}
                            </div>
                            <div style={{ textAlign: 'right' }}>
                                <div style={{ fontSize: 10, color: '#64748b', textTransform: 'uppercase', fontWeight: 600, letterSpacing: '0.5px' }}>Total Balance</div>
                                <div style={{ fontSize: 15, fontWeight: 800, color: totalShopBal > 0 ? '#ef4444' : '#10b981', marginTop: 2 }}>
                                    ₹{totalShopBal.toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
                                </div>
                            </div>
                        </div>

                        {totalShopBal > 0 && (
                            <div style={{
                                marginTop: 10,
                                padding: '8px 10px',
                                background: '#f1f5f9',
                                borderRadius: 8,
                                border: '1px solid #cbd5e1',
                                display: 'flex',
                                alignItems: 'center',
                                gap: 8,
                                flexWrap: 'wrap'
                            }}>
                                <span style={{ fontSize: 12, fontWeight: 700, color: '#334155' }}>
                                    💳 Pay Pending (Varavu):
                                </span>
                                <input
                                    type="number"
                                    min="1"
                                    step="any"
                                    max={totalShopBal}
                                    value={settleAmt}
                                    onChange={e => setSettleAmt(e.target.value)}
                                    placeholder={totalShopBal.toFixed(2)}
                                    style={{
                                        width: 110,
                                        padding: '5px 8px',
                                        fontSize: 13,
                                        fontWeight: 700,
                                        borderRadius: 6,
                                        border: '1px solid #94a3b8',
                                        background: '#ffffff',
                                        color: '#0f172a'
                                    }}
                                />
                                <select
                                    value={settleMode}
                                    onChange={e => setSettleMode(e.target.value)}
                                    style={{
                                        padding: '5px 6px',
                                        fontSize: 12,
                                        fontWeight: 700,
                                        borderRadius: 6,
                                        border: '1px solid #94a3b8',
                                        background: '#ffffff',
                                        color: '#0f172a',
                                        cursor: 'pointer'
                                    }}
                                >
                                    <option value="Cash">💵 Cash</option>
                                    <option value="UPI">📱 UPI</option>
                                    <option value="Card">🏦 Card</option>
                                </select>
                                <button
                                    type="button"
                                    onClick={() => {
                                        const amt = Number(settleAmt) || totalShopBal;
                                        if (amt > 0 && settleDirectCredit) {
                                            settleDirectCredit(amt, settleMode);
                                            setSettleAmt('');
                                        }
                                    }}
                                    style={{
                                        padding: '5px 12px',
                                        background: '#10b981',
                                        color: '#ffffff',
                                        border: 'none',
                                        borderRadius: 6,
                                        fontSize: 12,
                                        fontWeight: 800,
                                        cursor: 'pointer',
                                        whiteSpace: 'nowrap'
                                    }}
                                >
                                    ✓ Confirm Settle
                                </button>
                            </div>
                        )}
                    </div>
                    <button className="lpos-drawer-close" onClick={onClose} title="Close drawer">✕</button>
                </div>
                <div className="lpos-drawer-body">
                    {loading ? <div className="lpos-spinner" /> : (
                        <>
                            {history.length > 0 && (
                                <div className="lpos-drawer-section">
                                    <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 10 }}>
                                        <h5 style={{ margin: 0 }}>📜 All Purchase Bills ({history.length})</h5>
                                        <span style={{ fontSize: 10, color: 'var(--lpos-muted)' }}>Newest to Oldest</span>
                                    </div>
                                    {history.map((order, oIdx) => {
                                        const billNum = getDisplayBillNumber(order, history);
                                        const dateStr = order.createdAt
                                            ? formatDeviceDateTime(order.createdAt)
                                            : 'Recent Transaction';
                                        const itemsList = order.items || order.orderItems || [];
                                        const billTotal = order.total ?? order.grandTotal ?? 0;
                                        const payInfo = getOrderPaymentDetails ? getOrderPaymentDetails(order) : { paidAmount: billTotal, balance: 0, paymentMethod: 'Cash' };

                                        return (
                                            <div key={order._id || order.id || oIdx} className="lpos-hist-order-card" style={{ marginBottom: 14 }}>
                                                <div className="lpos-hist-card-head">
                                                    <div className="lpos-hist-card-left">
                                                        <span className="lpos-hist-bill-badge">🧾 {billNum}</span>
                                                        <span className="lpos-hist-card-date">📅 {dateStr}</span>
                                                    </div>
                                                    <div className="lpos-hist-card-total">{currency(billTotal)}</div>
                                                </div>

                                                {/* Payment Info Banner (Image 3) */}
                                                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', background: '#f8fafc', padding: '6px 10px', borderRadius: 6, fontSize: 11, margin: '6px 0', border: '1px solid #e2e8f0' }}>
                                                    <div>
                                                        <span>Mode: <strong>{payInfo.paymentMethod === 'Cash' ? 'Cash' : payInfo.paymentMethod === 'Credit' ? 'Credit' : payInfo.paymentMethod}</strong></span>
                                                        <span style={{ marginLeft: 10, color: '#10b981', fontWeight: 600 }}>Paid: {currency(payInfo.paidAmount)}</span>
                                                    </div>
                                                    <div style={{ fontWeight: 700, color: payInfo.balance > 0 ? '#ef4444' : '#10b981' }}>
                                                        {payInfo.balance > 0 ? `Balance: ${currency(payInfo.balance)}` : '✓ Settled'}
                                                    </div>
                                                </div>

                                                <div className="lpos-hist-card-items">
                                                    {itemsList.map((it, idx) => {
                                                        const isRet = it.itemType === 'RETURN' || it.isReturn || (it.name && it.name.includes('(Return)'));
                                                        const isFr = it.itemType === 'FREE' || it.isFree || (it.name && it.name.includes('(Free)'));
                                                        const cleanName = (it.name || it.itemName || 'Item').replace(' (Return)', '').replace(' (Free)', '');
                                                        return (
                                                            <div key={idx} className="lpos-hist-item-row">
                                                                <span className="lpos-hist-item-name">
                                                                    {isRet && <span className="lpos-badge-icon return">↩ RET</span>}
                                                                    {isFr && <span className="lpos-badge-icon free">🎁 FREE</span>}
                                                                    &nbsp;{cleanName}
                                                                </span>
                                                                <span className="lpos-hist-item-qty">×{Math.abs(it.quantity || 1)}</span>
                                                            </div>
                                                        );
                                                    })}
                                                </div>

                                                <div className="lpos-hist-share-actions" style={{ flexWrap: 'wrap', gap: 6 }}>
                                                    <button
                                                        className="lpos-mini-share-btn pdf"
                                                        onClick={() => onOpenPdfInvoice && onOpenPdfInvoice({ ...order, ...payInfo })}
                                                        style={{ background: '#0284c7', color: '#ffffff', border: 'none', padding: '5px 9px', borderRadius: 6, fontSize: 11, cursor: 'pointer', fontWeight: 600 }}
                                                    >
                                                        📄 PDF Bill
                                                    </button>
                                                    <button
                                                        className="lpos-mini-share-btn"
                                                        onClick={() => {
                                                            const shopOrders = history || [];
                                                            const extraShopOrders = shopOrders.filter(o => String(o.id || o._id) !== String(order.id || order._id));
                                                            let oldCredit = 0;
                                                            extraShopOrders.forEach(o => {
                                                                const p = getOrderPaymentDetails ? getOrderPaymentDetails(o) : { balance: 0 };
                                                                oldCredit += (p?.balance || 0);
                                                            });
                                                            printBill({ ...order, ...payInfo, oldCredit }, shop);
                                                        }}
                                                        style={{ background: '#3b82f6', color: '#ffffff', border: 'none', padding: '5px 9px', borderRadius: 6, fontSize: 11, cursor: 'pointer', fontWeight: 600 }}
                                                    >
                                                        🖨️ Print Bill
                                                    </button>
                                                    <button
                                                        className="lpos-mini-share-btn"
                                                        onClick={() => onEditPayment && onEditPayment(order)}
                                                        style={{ background: '#f59e0b', color: '#ffffff', border: 'none', padding: '5px 9px', borderRadius: 6, fontSize: 11, cursor: 'pointer', fontWeight: 600 }}
                                                    >
                                                        ✏️ Edit Paid
                                                    </button>
                                                    <button
                                                        className="lpos-mini-share-btn"
                                                        onClick={() => {
                                                            if (pos.startAddonOrder) pos.startAddonOrder(order, () => setShowHistory(false));
                                                        }}
                                                        style={{ background: '#7c3aed', color: '#ffffff', border: 'none', padding: '5px 9px', borderRadius: 6, fontSize: 11, cursor: 'pointer', fontWeight: 600 }}
                                                    >
                                                        ➕ Add-On Order
                                                    </button>
                                                    <button
                                                        className="lpos-mini-share-btn whatsapp"
                                                        onClick={() => shareViaWhatsApp(shop?.phone, { ...order, ...payInfo })}
                                                    >
                                                        📱 WhatsApp
                                                    </button>
                                                    <button
                                                        className="lpos-mini-share-btn sms"
                                                        onClick={() => shareViaSMS(shop?.phone, { ...order, ...payInfo })}
                                                    >
                                                        💬 SMS
                                                    </button>
                                                </div>
                                            </div>
                                        );
                                    })}
                                </div>
                            )}
                            {history.length === 0 && (
                                <div className="lpos-empty-state">No purchase history found for this shop.</div>
                            )}
                        </>
                    )}
                </div>
            </div>
        </div>
    );
}

// ── Add Shop Modal ─────────────────────────────────────────────────────────
function AddShopModal({ newShop, setNewShop, onSave, onClose }) {
    return (
        <div className="lpos-modal-backdrop" onClick={e => e.target === e.currentTarget && onClose()}>
            <div className="lpos-modal">
                <h3>➕ Add New Shop</h3>
                {[
                    { label: 'Shop Name *', key: 'name', placeholder: 'e.g. Ravi Stores' },
                    { label: 'Phone *', key: 'phone', placeholder: '9876543210', type: 'tel' },
                    { label: 'Area / Location', key: 'area', placeholder: 'e.g. Anna Nagar' },
                ].map(f => (
                    <div className="lpos-modal-field" key={f.key}>
                        <label>{f.label}</label>
                        <input
                            className="lpos-modal-input"
                            type={f.type || 'text'}
                            placeholder={f.placeholder}
                            value={newShop[f.key]}
                            onChange={e => setNewShop(prev => ({ ...prev, [f.key]: e.target.value }))}
                        />
                    </div>
                ))}
                <div className="lpos-modal-actions">
                    <button className="secondary-btn" onClick={onClose}>Cancel</button>
                    <button className="primary-btn" onClick={onSave}>Add Shop</button>
                </div>
            </div>
        </div>
    );
}

// ── Main Web Component ─────────────────────────────────────────────────────
export default function LinePOS() {
    const pos = useLinePOS();
    const [showHistory, setShowHistory] = useState(false);
    const [pdfOrder, setPdfOrder] = useState(null);
    const [editingOrder, setEditingOrder] = useState(null);
    const [shopPanelOpen, setShopPanelOpen] = useState(true);
    const [addMode, setAddMode] = useState('SALE'); // 'SALE' | 'RETURN' | 'FREE'
    const [showDiscount, setShowDiscount] = useState(false);

    React.useEffect(() => {
        if (!pos.selectedShop) {
            setShopPanelOpen(true);
            setAddMode('SALE');
        }
    }, [pos.selectedShop]);

    const previousBalance = pos.getShopBalance ? pos.getShopBalance(pos.selectedShop) : 0;
    const effectiveOldBalance = (pos.includeOldBalance && previousBalance > 0) ? previousBalance : 0;
    const totalPayableAmount = pos.grandTotal + effectiveOldBalance;

    const currentPaidInput = pos.customPaidAmount !== '' ? pos.customPaidAmount : (pos.paymentMethod === 'Credit' ? 0 : totalPayableAmount);
    const numericPaid = Number(currentPaidInput) || 0;
    const remainingBalance = Math.max(0, totalPayableAmount - numericPaid);

    const isShopSelected = !!pos.selectedShop;
    const shouldShowShopPanel = shopPanelOpen || !isShopSelected;

    const handleAddItem = (item, typeOverride) => {
        const mode = typeOverride || addMode;
        pos.addToCart(item, mode);
    };

    const handleSelectShop = (shop) => {
        const selectedId = pos.selectedShop?.id || pos.selectedShop?._id;
        const shopId = shop.id || shop._id;
        if (selectedId && shopId && String(selectedId) === String(shopId)) {
            pos.setSelectedShop(null);
            setShopPanelOpen(true);
        } else {
            pos.setSelectedShop(shop);
            setShowHistory(false);
            setShopPanelOpen(false); // Collapse shop panel to give full wide space to cart!
        }
    };

    // ── Shop Panel ─────────────────────────────────────────────────────────
    const ShopPanel = shouldShowShopPanel ? (
        <div className="lpos-panel lpos-shop-panel">
            <div className="lpos-panel-head">
                <h3>🏪 Shops</h3>
                <div className="lpos-search-wrap" style={{ flexWrap: 'wrap', gap: 6 }}>
                    <select
                        value={pos.dayFilter || 'All'}
                        onChange={e => pos.setDayFilter(e.target.value)}
                        className="lpos-day-filter-select"
                        style={{
                            padding: '6px 8px',
                            borderRadius: '6px',
                            fontSize: '12px',
                            fontWeight: '700',
                            border: '1.5px solid #cbd5e1',
                            background: '#ffffff',
                            color: '#1e293b',
                            cursor: 'pointer',
                            outline: 'none'
                        }}
                        title="Filter customers by assigned visit day"
                    >
                        <option value="All">📅 All Days</option>
                        {(pos.DAYS_OF_WEEK || []).map(day => (
                            <option key={day} value={day}>{day}</option>
                        ))}
                    </select>
                    <input
                        className="lpos-search"
                        placeholder="Name, phone, area…"
                        value={pos.shopSearch}
                        onChange={e => pos.setShopSearch(e.target.value)}
                    />
                    <button
                        className="lpos-add-btn"
                        onClick={() => pos.setShowAddShop(true)}
                        title="Add new shop"
                    >+</button>
                </div>
            </div>

            {pos.selectedShop && (
                <div className="lpos-selected-shop-banner">
                    <div className="lpos-ssb-top">
                        <div className="lpos-ssb-avatar">{initials(pos.selectedShop.name)}</div>
                        <div className="lpos-ssb-info">
                            <span className="lpos-ssb-name">{pos.selectedShop.name}</span>
                            <span className="lpos-ssb-phone">{pos.selectedShop.phone}</span>
                        </div>
                        <button
                            className="lpos-ssb-unselect"
                            onClick={() => {
                                pos.setSelectedShop(null);
                                setShopPanelOpen(true);
                            }}
                            title="Unselect shop"
                        >✕</button>
                    </div>
                    <button
                        className="lpos-hist-btn"
                        onClick={() => setShowHistory(true)}
                    >
                        <span>📜</span>
                        <span>Purchase History</span>
                    </button>
                </div>
            )}

            <div className="lpos-shop-list">
                {pos.shopsLoading ? <div className="lpos-spinner" /> : (
                    pos.filteredShops.length === 0
                        ? <div className="lpos-empty-state">No shops found</div>
                        : pos.filteredShops.map(shop => {
                            const shopId = shop.id || shop._id;
                            const selectedId = pos.selectedShop?.id || pos.selectedShop?._id;
                            const isSelected = !!selectedId && !!shopId && String(selectedId) === String(shopId);
                            const recency = pos.getShopRecency ? pos.getShopRecency(shop) : null;
                            return (
                                <div
                                    key={shopId}
                                    className={`lpos-shop-item ${isSelected ? 'active' : ''}`}
                                    onClick={() => handleSelectShop(shop)}
                                >
                                    <div className="lpos-shop-avatar-wrap">
                                        <div className="lpos-shop-avatar">{initials(shop.name)}</div>
                                        {recency && (
                                            <div
                                                className={`lpos-shop-recency-dot ${recency.status}`}
                                                title={`Last purchase: ${recency.label}`}
                                            />
                                        )}
                                    </div>
                                    <div className="lpos-shop-info">
                                        <div className="lpos-shop-name" style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
                                            <span>{shop.name}</span>
                                            {recency && (
                                                <span className={`lpos-recency-badge ${recency.status}`}>
                                                    {recency.emoji} {recency.shortLabel}
                                                </span>
                                            )}
                                        </div>
                                        <div className="lpos-shop-sub">
                                            {shop.phone}
                                            {(shop.area || shop.address || (shop.email?.startsWith('area:') ? shop.email.slice(5) : null)) && (
                                                ` · ${shop.area || shop.address || shop.email.slice(5)}`
                                            )}
                                        </div>
                                        {shop.assignedDays && shop.assignedDays.length > 0 && (
                                            <div style={{ display: 'flex', flexWrap: 'wrap', gap: '3px', marginTop: '4px' }}>
                                                {shop.assignedDays.map(d => (
                                                    <span key={d} style={{ fontSize: '9px', padding: '1px 5px', borderRadius: '4px', background: '#eff6ff', color: '#1d4ed8', fontWeight: '700', border: '1px solid #bfdbfe' }}>
                                                        {d.slice(0, 3)}
                                                    </span>
                                                ))}
                                            </div>
                                        )}
                                    </div>
                                </div>
                            );
                        })
                )}
            </div>
        </div>
    ) : null;

    // ── Item Grid Panel ────────────────────────────────────────────────────
    const ItemPanel = (
        <div className="lpos-panel lpos-item-panel">
            {!pos.selectedShop ? (
                <div className="lpos-shop-locked-state">
                    <div className="lpos-lock-icon">🏪</div>
                    <h3>Please Select a Shop First</h3>
                    <p>Select a customer/shop from the left panel to unlock inventory items & billing.</p>
                </div>
            ) : (
                <>
                    {/* Top Shop Context Bar */}
                    <div className="lpos-ctx-bar">
                        <div className="lpos-ctx-shop">
                            <button
                                className="lpos-change-shop-btn"
                                onClick={() => setShopPanelOpen(prev => !prev)}
                                title={shopPanelOpen ? "Hide shops panel" : "Switch or change shop"}
                            >
                                🏪 {shopPanelOpen ? "Hide Shops" : "Change Shop"}
                            </button>
                            <div className="lpos-ctx-avatar">{initials(pos.selectedShop.name)}</div>
                            <div className="lpos-ctx-info">
                                <span className="lpos-ctx-name">{pos.selectedShop.name}</span>
                                <span className="lpos-ctx-phone">{pos.selectedShop.phone}</span>
                            </div>
                        </div>

                        <div className="lpos-ctx-actions">
                            {pos.lastOrder && (
                                <div className="lpos-ctx-last">
                                    <span className="lpos-ctx-last-label">Last Bill</span>
                                    <span className="lpos-ctx-last-date">
                                        {pos.lastOrder.createdAt
                                            ? new Date(pos.lastOrder.createdAt).toLocaleDateString('en-IN', { day: 'numeric', month: 'short' })
                                            : 'Recent'}
                                    </span>
                                    <span className="lpos-ctx-last-amt">{currency(pos.lastOrder.total ?? pos.lastOrder.grandTotal ?? 0)}</span>
                                    <button type="button" className="lpos-ctx-share-btn wa" onClick={() => shareViaWhatsApp(pos.selectedShop.phone, pos.lastOrder)} title="Share via WhatsApp">📱</button>
                                    <button type="button" className="lpos-ctx-share-btn sms" onClick={() => shareViaSMS(pos.selectedShop.phone, pos.lastOrder)} title="Share via SMS">💬</button>
                                </div>
                            )}
                            <button
                                type="button"
                                className="lpos-ctx-hist-btn"
                                onClick={() => setShowHistory(true)}
                            >
                                <span className="lpos-ctx-hist-icon">🕒</span>
                                <span>History</span>
                            </button>
                        </div>
                    </div>

                    {/* Add-On Order Mode Notice Banner */}
                    {pos.addonOrder && (
                        <div style={{
                            background: 'linear-gradient(135deg, #7c3aed 0%, #6d28d9 100%)',
                            color: '#ffffff',
                            padding: '10px 16px',
                            borderRadius: '10px',
                            marginBottom: '12px',
                            display: 'flex',
                            justify: 'space-between',
                            alignItems: 'center',
                            boxShadow: '0 4px 14px rgba(124, 58, 237, 0.25)'
                        }}>
                            <div>
                                <span style={{ fontWeight: 800, fontSize: 14, display: 'block' }}>➕ ADD-ON ORDER MODE</span>
                                <span style={{ fontSize: 12, opacity: 0.9 }}>
                                    Appending to Bill #{pos.addonOrder.billNumber || pos.addonOrder.billNo} • Add or adjust items below
                                </span>
                            </div>
                            <button
                                type="button"
                                onClick={pos.cancelAddonOrder}
                                style={{ background: 'rgba(255,255,255,0.2)', border: 'none', color: '#fff', padding: '6px 12px', borderRadius: 6, cursor: 'pointer', fontSize: 12, fontWeight: 700 }}
                            >
                                ✕ Cancel Add-On
                            </button>
                        </div>
                    )}

                    {/* Integrated Item Search Bar */}
                    <div className="lpos-item-search-bar">
                        <div className="lpos-item-search-wrap">
                            <span className="lpos-item-search-icon">🔍</span>
                            <input
                                className="lpos-item-search-input"
                                type="text"
                                placeholder="Search items by name, category, or code…"
                                value={pos.itemSearch}
                                onChange={e => pos.setItemSearch(e.target.value)}
                            />
                            {pos.itemSearch && (
                                <button
                                    className="lpos-item-search-clear"
                                    onClick={() => pos.setItemSearch('')}
                                    title="Clear search"
                                >✕</button>
                            )}
                        </div>
                    </div>

                    {/* Add Item Mode Switcher (Sale / Return / Free) */}
                    <div className="lpos-add-mode-bar">
                        <span className="lpos-add-mode-label">Add As:</span>
                        <button
                            className={`lpos-mode-chip sale ${addMode === 'SALE' ? 'active' : ''}`}
                            onClick={() => setAddMode('SALE')}
                            title="Normal Sale Item"
                        >
                            🏷️ Sale
                        </button>
                        <button
                            className={`lpos-mode-chip return ${addMode === 'RETURN' ? 'active' : ''}`}
                            onClick={() => setAddMode('RETURN')}
                            title="Return Item (credited to customer)"
                        >
                            ↩️ Return
                        </button>
                        <button
                            className={`lpos-mode-chip free ${addMode === 'FREE' ? 'active' : ''}`}
                            onClick={() => setAddMode('FREE')}
                            title="Free Sample / Gift (₹0.00)"
                        >
                            🎁 Free
                        </button>
                        {addMode !== 'SALE' && (
                            <span className={`lpos-mode-hint ${addMode.toLowerCase()}`}>
                                {addMode === 'RETURN' ? '⚠️ Click items below to add as RETURN' : '🎁 Click items below to add as FREE'}
                            </span>
                        )}
                    </div>

                    {/* Category tabs */}
                    <div className="lpos-cat-bar">
                        {pos.categories.map(cat => (
                            <button
                                key={cat}
                                className={`lpos-cat-chip ${pos.selectedCategory === cat ? 'active' : ''}`}
                                onClick={() => pos.setSelectedCategory(cat)}
                            >{cat}</button>
                        ))}
                    </div>

                    {pos.inventoryLoading
                        ? <div className="lpos-loading-wrap"><div className="lpos-spinner" /></div>
                        : (
                            <div className="lpos-item-grid">
                                {pos.filteredInventory.length === 0
                                    ? <div className="lpos-empty-state" style={{ gridColumn: '1/-1' }}>
                                        No items found.
                                    </div>
                                    : pos.filteredInventory.map((item, idx) => {
                                        const itemCartLines = pos.cart.filter(c =>
                                            (item.id != null && c.itemId != null && String(c.itemId) === String(item.id)) ||
                                            (item._id != null && c.itemId != null && String(c.itemId) === String(item._id)) ||
                                            (item.id != null && c.id != null && String(c.id) === String(item.id)) ||
                                            (item._id != null && c._id != null && String(c._id) === String(item._id)) ||
                                            (item.name && c.name && c.name.toLowerCase() === item.name.toLowerCase())
                                        );
                                        return (
                                            <ItemCard
                                                key={item._id || item.id || item.barcode || `${item.name}-${idx}`}
                                                item={item}
                                                onAdd={handleAddItem}
                                                cartLines={itemCartLines}
                                                onQty={pos.updateQty}
                                            />
                                        );
                                    })
                                }
                            </div>
                        )
                    }
                </>
            )}
        </div>
    );

    // ── Cart Panel ─────────────────────────────────────────────────────────
    const CartPanel = (
        <div className="lpos-panel lpos-cart-panel">
            <div className="lpos-panel-head lpos-cart-head">
                <h3>🛒 Cart {pos.cart.length > 0 && `(${pos.cart.length})`}</h3>
                <div className="lpos-cart-add-mode" style={{ display: 'flex', alignItems: 'center', gap: 4 }}>
                    <span className="lpos-cam-label">Add As:</span>
                    <button
                        className={`lpos-cam-chip sale ${addMode === 'SALE' ? 'active' : ''}`}
                        onClick={() => setAddMode('SALE')}
                        title="Add items as Sale"
                    >
                        🏷️ Sale
                    </button>
                    <button
                        className={`lpos-cam-chip return ${addMode === 'RETURN' ? 'active' : ''}`}
                        onClick={() => setAddMode('RETURN')}
                        title="Add items as Return"
                    >
                        ↩️ Return
                    </button>
                    <button
                        className={`lpos-cam-chip free ${addMode === 'FREE' ? 'active' : ''}`}
                        onClick={() => setAddMode('FREE')}
                        title="Add items as Free"
                    >
                        🎁 Free
                    </button>
                    <button
                        type="button"
                        className={`lpos-cam-chip discount ${showDiscount || Number(pos.discount) > 0 ? 'active' : ''}`}
                        onClick={() => {
                            if (showDiscount || Number(pos.discount) > 0) {
                                pos.setDiscount(0);
                                setShowDiscount(false);
                            } else {
                                setShowDiscount(true);
                            }
                        }}
                        title="Toggle discount"
                        style={{
                            background: (showDiscount || Number(pos.discount) > 0) ? '#2563eb' : '#f1f5f9',
                            color: (showDiscount || Number(pos.discount) > 0) ? '#ffffff' : '#2563eb',
                            border: '1px solid #93c5fd',
                            fontWeight: 700,
                            padding: '3px 8px',
                            fontSize: 11,
                            borderRadius: 6,
                            cursor: 'pointer'
                        }}
                    >
                        🏷️ {showDiscount || Number(pos.discount) > 0 ? '✓ Discount' : '+ Discount'}
                    </button>
                </div>
            </div>

            <div className="lpos-cart-list">
                {pos.cart.length === 0
                    ? <div className="lpos-empty-state">Cart is empty.<br />Tap items to add.</div>
                    : pos.cart.map(item => (
                        <CartRow
                            key={item.cartId}
                            item={item}
                            onQty={pos.updateQty}
                            onUnitPrice={pos.updateUnitPrice}
                            onUpdateType={pos.updateItemType}
                            onRemove={pos.removeFromCart}
                            onAddSpecific={pos.addSpecificCartLine}
                        />
                    ))
                }
            </div>

            <div className="lpos-cart-footer" style={{ padding: '10px 12px', background: '#ffffff', borderTop: '1px solid #e2e8f0' }}>
                <div className="lpos-total-row" style={{ fontSize: 12, marginBottom: 3 }}>
                    <span>Current Items Subtotal</span>
                    <span style={{ fontWeight: 600 }}>{currency(pos.subtotal)}</span>
                </div>

                {/* Conditional Discount Row (shown when + Discount active in header) */}
                {(showDiscount || Number(pos.discount) > 0) && (
                    <div className="lpos-discount-row" style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', margin: '4px 0', background: '#eff6ff', padding: '4px 8px', borderRadius: 6, border: '1px solid #bfdbfe' }}>
                        <div style={{ display: 'flex', alignItems: 'center', gap: 4 }}>
                            <label style={{ fontSize: 12, fontWeight: 700, color: '#1e40af' }}>Discount ₹</label>
                            <button
                                type="button"
                                onClick={() => {
                                    pos.setDiscount(0);
                                    setShowDiscount(false);
                                }}
                                style={{ background: 'none', border: 'none', color: '#ef4444', fontSize: 11, cursor: 'pointer', fontWeight: 700, padding: '0 2px' }}
                                title="Remove discount"
                            >
                                ✕
                            </button>
                        </div>
                        <input
                            className="lpos-discount-input"
                            type="number"
                            min="0"
                            placeholder="0"
                            value={pos.discount}
                            onChange={e => pos.setDiscount(e.target.value)}
                            style={{ width: 80, padding: '2px 6px', fontSize: 13, fontWeight: 700, textAlign: 'right', borderRadius: 4, border: '1px solid #93c5fd' }}
                            autoFocus
                        />
                    </div>
                )}

                {/* Inline Previous Balance row with checkbox directly next to text */}
                {pos.selectedShop && previousBalance > 0 && (
                    <div className="lpos-total-row" style={{ fontSize: 12, color: '#ef4444', fontWeight: 600, margin: '4px 0', display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
                        <label style={{ display: 'flex', alignItems: 'center', gap: 6, cursor: 'pointer', userSelect: 'none' }}>
                            <input
                                type="checkbox"
                                checked={pos.includeOldBalance}
                                onChange={e => pos.setIncludeOldBalance(e.target.checked)}
                                style={{ cursor: 'pointer', accentColor: '#ef4444', width: 14, height: 14 }}
                            />
                            <span>Previous Balance</span>
                        </label>
                        <span>{pos.includeOldBalance ? `+${currency(previousBalance)}` : <span style={{ textDecoration: 'line-through', opacity: 0.5 }}>{currency(previousBalance)}</span>}</span>
                    </div>
                )}

                <div className="lpos-total-row grand" style={{ fontSize: 14, fontWeight: 800, marginTop: 4, paddingTop: 4, borderTop: '1px dashed #cbd5e1' }}>
                    <span>Grand Total Due</span>
                    <span style={{ color: '#0f172a' }}>{currency(totalPayableAmount)}</span>
                </div>

                {/* Paid Amount Input Row */}
                <div style={{ marginTop: 6, background: '#f8fafc', padding: '6px 8px', borderRadius: 6, border: '1px solid #cbd5e1' }}>
                    <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 2 }}>
                        <label style={{ fontSize: 11, fontWeight: 700, color: '#475569' }}>
                            💵 Paid Amount (₹)
                        </label>
                        {remainingBalance > 0 ? (
                            <span style={{ fontSize: 10, fontWeight: 700, color: '#ef4444' }}>
                                Due: ₹{remainingBalance.toFixed(2)}
                            </span>
                        ) : (
                            <span style={{ fontSize: 10, fontWeight: 700, color: '#10b981' }}>
                                ✓ Full Payment
                            </span>
                        )}
                    </div>
                    <input
                        type="number"
                        step="any"
                        min="0"
                        max={totalPayableAmount}
                        placeholder={totalPayableAmount.toFixed(2)}
                        value={pos.customPaidAmount !== '' ? pos.customPaidAmount : (pos.paymentMethod === 'Credit' ? '0' : (totalPayableAmount > 0 ? String(totalPayableAmount) : ''))}
                        onChange={e => pos.setCustomPaidAmount(e.target.value)}
                        style={{
                            width: '100%',
                            padding: '4px 8px',
                            borderRadius: '4px',
                            border: '1px solid #94a3b8',
                            fontSize: '13px',
                            fontWeight: '700',
                            color: '#0f172a',
                            boxSizing: 'border-box',
                            outline: 'none'
                        }}
                    />
                </div>

                {/* Payment Mode Buttons */}
                <div className="lpos-payment-row" style={{ marginTop: 6, display: 'grid', gridTemplateColumns: 'repeat(3, 1fr)', gap: 4 }}>
                    {['Cash', 'UPI', 'Credit'].map(m => (
                        <button
                            key={m}
                            className={`lpos-pay-btn ${pos.paymentMethod === m ? 'active' : ''}`}
                            onClick={() => {
                                pos.setPaymentMethod(m);
                                if (m === 'Credit') {
                                    pos.setCustomPaidAmount('0');
                                } else {
                                    pos.setCustomPaidAmount('');
                                }
                            }}
                            style={{ padding: '6px 4px', fontSize: 11, fontWeight: 700, borderRadius: 6 }}
                        >{m === 'Cash' ? '💵' : m === 'UPI' ? '📱' : '🏦'} {m}</button>
                    ))}
                </div>

                {/* Save & Print Button */}
                <button
                    className="lpos-bill-btn"
                    onClick={pos.submitBill}
                    disabled={pos.billingLoading || !pos.cart.length}
                    style={{ marginTop: 6, padding: '8px 10px', fontSize: 13, fontWeight: 700, borderRadius: 6 }}
                >
                    {pos.billingLoading ? '⏳ Saving…' : `💾 Save & Print ${currency(numericPaid > 0 ? numericPaid : totalPayableAmount)}`}
                </button>
                {pos.cart.length > 0 && (
                    <button className="lpos-clear-btn" onClick={pos.clearCart} style={{ marginTop: 4, padding: '4px 8px', fontSize: 11 }}>Clear Cart</button>
                )}
            </div>
        </div>
    );

    return (
        <div className="lpos-root">
            {/* 3-column body */}
            <div className="lpos-body" style={{ position: 'relative' }}>
                {ShopPanel}
                {ItemPanel}
                {CartPanel}

                {/* History Drawer — overlays cart panel */}
                {showHistory && pos.selectedShop && (
                    <HistoryDrawer
                        shop={pos.selectedShop}
                        history={pos.purchaseHistory}
                        loading={pos.historyLoading}
                        inventory={pos.inventory}
                        onClose={() => setShowHistory(false)}
                        onAddItem={pos.addToCart}
                        onOpenPdfInvoice={setPdfOrder}
                        onEditPayment={setEditingOrder}
                        getOrderPaymentDetails={pos.getOrderPaymentDetails}
                        settleDirectCredit={pos.settleDirectCredit}
                    />
                )}
            </div>

            {/* Tax Invoice PDF Modal */}
            {pdfOrder && (
                <InvoicePdfModal
                    order={pdfOrder}
                    shop={pos.selectedShop}
                    inventory={pos.inventory}
                    onClose={() => setPdfOrder(null)}
                />
            )}

            {/* Edit Payment Modal */}
            {editingOrder && (
                <EditPaymentModal
                    order={editingOrder}
                    pos={pos}
                    onSave={(orderId, paidVal, methodVal, shouldPrint) => {
                        pos.updateOrderPayment(orderId, paidVal, methodVal);
                        if (shouldPrint) {
                            const shopOrders = pos.purchaseHistory || [];
                            const extraShopOrders = shopOrders.filter(o => String(o.id || o._id) !== String(orderId));
                            let oldCredit = 0;
                            extraShopOrders.forEach(o => {
                                const p = pos.getOrderPaymentDetails(o);
                                oldCredit += p.balance;
                            });
                            printBill({ ...editingOrder, paidAmount: paidVal, paymentMethod: methodVal, oldCredit }, pos.selectedShop);
                        }
                        setEditingOrder(null);
                    }}
                    onClose={() => setEditingOrder(null)}
                />
            )}

            {/* Add Shop Modal */}
            {pos.showAddShop && (
                <AddShopModal
                    newShop={pos.newShop}
                    setNewShop={pos.setNewShop}
                    onSave={pos.addShop}
                    onClose={() => pos.setShowAddShop(false)}
                />
            )}

            {/* Bill Success Modal with WhatsApp & SMS Sharing */}
            {pos.billResult && (
                <BillSuccessModal
                    order={pos.billResult}
                    shopPhone={pos.selectedShop?.phone}
                    onClose={() => {
                        pos.setBillResult(null);
                        pos.setSelectedShop(null);
                        setShopPanelOpen(true);
                        setAddMode('SALE');
                        if (pos.loadShops) pos.loadShops(true);
                        if (pos.loadInventory) pos.loadInventory(true);
                    }}
                />
            )}

            {/* Toast */}
            {pos.toast && (
                <div className={`lpos-toast ${pos.toast.type}`}>
                    {pos.toast.type === 'success' ? '✅' : '❌'} {pos.toast.msg}
                </div>
            )}
        </div>
    );
}
