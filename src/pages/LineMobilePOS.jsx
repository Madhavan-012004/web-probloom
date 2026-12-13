import React, { useState, useEffect } from 'react';
import useLinePOS, { getDisplayBillNumber } from './useLinePOS.js';
import BillSuccessModal from '../components/BillSuccessModal.jsx';
import InvoicePdfModal from '../components/InvoicePdfModal.jsx';
import { shareViaWhatsApp, shareViaSMS } from '../utils/billSharer.js';
import { getItemImage, formatImageUrl } from '../services/itemImageService.js';
import { printBill } from '../api/printerUtils.js';
import { useLanguage } from '../context/LanguageContext.jsx';
import { getDeviceTimestampPayload } from '../utils/deviceTimeUtils.js';
import './LinePOS.css';

const currency = (v) => `₹${Number(v || 0).toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
const initials = (name = '') => name.split(' ').map(w => w[0]).join('').slice(0, 2).toUpperCase() || '?';

// ── Custom Responsive Day Filter Dropdown ──────────────────────────────────
function DayFilterDropdown({ value, onChange, days, isTamil }) {
    const [open, setOpen] = useState(false);
    const selectedLabel = value === 'All' ? `📅 ${isTamil ? 'அனைத்து நாட்களும்' : 'All Days'}` : `📅 ${value}`;

    return (
        <div style={{ position: 'relative', flex: '0 0 auto' }}>
            <button
                type="button"
                onClick={() => setOpen(!open)}
                style={{
                    padding: '8px 10px',
                    borderRadius: '8px',
                    fontSize: '13px',
                    fontWeight: '700',
                    border: '1.5px solid #cbd5e1',
                    background: '#ffffff',
                    color: '#1e293b',
                    cursor: 'pointer',
                    outline: 'none',
                    display: 'flex',
                    alignItems: 'center',
                    gap: '4px',
                    maxWidth: '130px',
                    whiteSpace: 'nowrap',
                    overflow: 'hidden',
                    textOverflow: 'ellipsis'
                }}
                title="Filter customers by assigned visit day"
            >
                <span style={{ overflow: 'hidden', textOverflow: 'ellipsis' }}>{selectedLabel}</span>
                <span style={{ fontSize: '10px' }}>▼</span>
            </button>

            {open && (
                <>
                    <div
                        style={{ position: 'fixed', inset: 0, zIndex: 998 }}
                        onClick={() => setOpen(false)}
                    />
                    <div
                        style={{
                            position: 'absolute',
                            top: '100%',
                            left: 0,
                            marginTop: '4px',
                            background: '#ffffff',
                            border: '1.5px solid #cbd5e1',
                            borderRadius: '8px',
                            boxShadow: '0 10px 25px -5px rgba(0,0,0,0.2)',
                            zIndex: 999,
                            width: 'max-content',
                            minWidth: '140px',
                            maxWidth: '200px',
                            maxHeight: '260px',
                            overflowY: 'auto'
                        }}
                    >
                        <div
                            onClick={() => { onChange('All'); setOpen(false); }}
                            style={{
                                padding: '10px 12px',
                                fontSize: '13px',
                                fontWeight: '700',
                                background: value === 'All' ? '#2563eb' : '#ffffff',
                                color: value === 'All' ? '#ffffff' : '#1e293b',
                                cursor: 'pointer',
                                borderBottom: '1px solid #f1f5f9'
                            }}
                        >
                            📅 {isTamil ? 'அனைத்து நாட்களும்' : 'All Days'}
                        </div>
                        {(days || []).map(day => (
                            <div
                                key={day}
                                onClick={() => { onChange(day); setOpen(false); }}
                                style={{
                                    padding: '10px 12px',
                                    fontSize: '13px',
                                    fontWeight: '600',
                                    background: value === day ? '#2563eb' : '#ffffff',
                                    color: value === day ? '#ffffff' : '#334155',
                                    cursor: 'pointer',
                                    borderBottom: '1px solid #f8fafc'
                                }}
                            >
                                {day}
                            </div>
                        ))}
                    </div>
                </>
            )}
        </div>
    );
}

// ── Mobile Shops Tab ────────────────────────────────────────────────────────
function ShopsTab({ pos, onSelectShop }) {
    const { showTamilName, language } = useLanguage();
    const isTamil = showTamilName || language === 'ta';

    const shopList = pos.paginatedShops || pos.filteredShops;

    return (
        <div className="lpos-mobile-tab-content">
            <div style={{ display: 'flex', gap: 8, marginBottom: 12, flexWrap: 'wrap', alignItems: 'center' }}>
                <DayFilterDropdown
                    value={pos.dayFilter || 'All'}
                    onChange={val => pos.setDayFilter(val)}
                    days={pos.DAYS_OF_WEEK}
                    isTamil={isTamil}
                />
                <input
                    className="lpos-search"
                    style={{ flex: 1, minWidth: '120px' }}
                    placeholder={isTamil ? "கடை பெயர், போன், பகுதி தேட…" : "Search by name, phone, area…"}
                    value={pos.shopSearch}
                    onChange={e => pos.setShopSearch(e.target.value)}
                />
                <button className="lpos-add-btn" onClick={() => pos.setShowAddShop(true)}>+</button>
            </div>
            {pos.selectedShop && (
                <div className="lpos-selected-shop-banner" style={{ marginBottom: 12 }}>
                    <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 4 }}>
                        <div>
                            <h4 style={{ margin: 0 }}>{isTamil ? '✓ தேர்வானது:' : '✓ Selected:'} {pos.selectedShop.name}</h4>
                            <p style={{ margin: 0 }}>{pos.selectedShop.phone}</p>
                        </div>
                        <button
                            type="button"
                            className="lpos-unselect-btn"
                            onClick={() => pos.setSelectedShop(null)}
                            style={{ background: 'rgba(239, 68, 68, 0.12)', color: '#ef4444', border: '1px solid rgba(239,68,68,0.3)', borderRadius: '6px', padding: '4px 10px', fontSize: '11px', fontWeight: 'bold', cursor: 'pointer' }}
                        >{isTamil ? '✕ ரத்து' : '✕ Unselect'}</button>
                    </div>
                    <button
                        className="primary-btn"
                        style={{ marginTop: 6, width: '100%', fontSize: 12, padding: 6 }}
                        onClick={onSelectShop}
                    >
                        {isTamil ? 'பொருட்களுக்கு செல்க →' : 'Proceed to Items →'}
                    </button>
                </div>
            )}

            {/* Shop count info */}
            {pos.filteredShops.length > 0 && (
                <div style={{ fontSize: 11, color: '#64748b', fontWeight: 600, marginBottom: 8, display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                    <span>
                        {isTamil ? 'கடைகள்:' : 'Shops:'} {pos.filteredShops.length}
                        {pos.filteredShops.length > (pos.shopPageSize || 50) && (
                            <> · {isTamil ? 'பக்கம்' : 'Page'} {(pos.shopPage || 0) + 1} / {pos.totalShopPages || 1}</>
                        )}
                    </span>
                    {/* Inline background fetch indicator */}
                    {pos.shopsLoading && <span style={{ fontSize: 10, color: '#94a3b8' }}>⟳ syncing…</span>}
                </div>
            )}

            {/* Shop list — always renders from cache instantly */}
            {shopList.length === 0 && !pos.shopsLoading
                ? <div className="lpos-empty-state">{isTamil ? 'கடைகள் எதுவும் இல்லை' : 'No shops found'}</div>
                : shopList.map(shop => {
                    const shopId = shop.id || shop._id;
                    const selectedId = pos.selectedShop?.id || pos.selectedShop?._id;
                    const isSelected = !!selectedId && !!shopId && String(selectedId) === String(shopId);
                    const recency = pos.getShopRecency ? pos.getShopRecency(shop) : null;
                    const balance = pos.getShopBalance ? pos.getShopBalance(shop) : 0;
                    return (
                        <div
                            key={shopId}
                            className={`lpos-shop-item ${isSelected ? 'active' : ''}`}
                            onClick={() => {
                                if (isSelected) {
                                    pos.setSelectedShop(null);
                                } else {
                                    pos.setSelectedShop(shop);
                                    onSelectShop();
                                }
                            }}
                            style={{ marginBottom: 6 }}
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
                                    <div style={{ display: 'flex', flexWrap: 'wrap', gap: '4px', marginTop: '4px' }}>
                                        {shop.assignedDays.map(d => (
                                            <span key={d} style={{ fontSize: '9.5px', padding: '2px 6px', borderRadius: '4px', background: '#eff6ff', color: '#1d4ed8', fontWeight: '700', border: '1px solid #bfdbfe' }}>
                                                {d.slice(0, 3)}
                                            </span>
                                        ))}
                                    </div>
                                )}
                                {balance > 0 ? (
                                    <div style={{ fontSize: '11px', fontWeight: 700, color: '#ef4444', marginTop: 3 }}>
                                        {isTamil ? '💳 பாக்கி:' : '💳 Balance:'} ₹{balance.toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
                                    </div>
                                ) : (
                                    <div style={{ fontSize: '10px', fontWeight: 600, color: '#10b981', marginTop: 3 }}>
                                        {isTamil ? '✓ பாக்கி: ₹0.00 (தீர்க்கப்பட்டது)' : '✓ Balance: ₹0.00 (Settled)'}
                                    </div>
                                )}
                            </div>
                        </div>
                    );
                })
            }

            {/* Pagination bar */}
            {(pos.totalShopPages || 1) > 1 && (
                <div className="lpos-shop-pagination">
                    <button
                        className="lpos-page-btn"
                        disabled={(pos.shopPage || 0) === 0}
                        onClick={() => pos.setShopPage(p => Math.max(0, p - 1))}
                    >
                        ← {isTamil ? 'முந்தைய' : 'Prev'}
                    </button>
                    <span className="lpos-page-label">
                        {(pos.shopPage || 0) * (pos.shopPageSize || 50) + 1}–{Math.min(((pos.shopPage || 0) + 1) * (pos.shopPageSize || 50), pos.filteredShops.length)}
                        {' '}{isTamil ? 'இல்' : 'of'}{' '}{pos.filteredShops.length}
                    </span>
                    <button
                        className="lpos-page-btn"
                        disabled={(pos.shopPage || 0) >= (pos.totalShopPages || 1) - 1}
                        onClick={() => pos.setShopPage(p => Math.min((pos.totalShopPages || 1) - 1, p + 1))}
                    >
                        {isTamil ? 'அடுத்து' : 'Next'} →
                    </button>
                </div>
            )}
        </div>
    );
}

// ── Mobile Items Tab ────────────────────────────────────────────────────────
function ItemsTab({ pos, addMode, setAddMode, onAddItem, onGoToShops }) {
    const { showTamilName, language } = useLanguage();
    const isTamil = showTamilName || language === 'ta';

    // Android App-Style Touch Drag & Drop State
    const [draggedItemKey, setDraggedItemKey] = useState(null);
    const [dragOverItemKey, setDragOverItemKey] = useState(null);
    const [isTouchDragging, setIsTouchDragging] = useState(false);

    const pressTimerRef = React.useRef(null);
    const touchStartPosRef = React.useRef({ x: 0, y: 0 });
    const activeItemKeyRef = React.useRef(null);
    const lastTapTimeRef = React.useRef(0);
    const justFinishedDragRef = React.useRef(false);

    const animFrameRef = React.useRef(null);

    // Non-passive window touchmove listener during item dragging to safely prevent page scroll without passive error
    React.useEffect(() => {
        if (!isTouchDragging) return;

        const handleGlobalTouchMove = (e) => {
            if (!activeItemKeyRef.current) return;

            if (e.cancelable) {
                try { e.preventDefault(); } catch (_) { }
            }

            const touch = e.touches ? e.touches[0] : (e.touches && e.touches[0] ? e.touches[0] : e);
            if (!touch) return;

            if (animFrameRef.current) return; // Throttle to 60fps frame boundary

            const clientX = touch.clientX;
            const clientY = touch.clientY;

            animFrameRef.current = requestAnimationFrame(() => {
                animFrameRef.current = null;
                const element = document.elementFromPoint(clientX, clientY);
                if (element) {
                    const cardEl = element.closest('[data-item-key]');
                    const groupHeaderEl = element.closest('[data-category-name]');

                    const currentKey = activeItemKeyRef.current;

                    if (cardEl) {
                        const targetKey = cardEl.getAttribute('data-item-key');
                        const targetCategory = cardEl.getAttribute('data-item-category');
                        if (targetKey && currentKey && String(targetKey) !== String(currentKey)) {
                            setDragOverItemKey(targetKey);
                            if (pos.reorderShopItems) {
                                pos.reorderShopItems(currentKey, targetKey, targetCategory);
                            }
                        }
                    } else if (groupHeaderEl) {
                        const targetCategory = groupHeaderEl.getAttribute('data-category-name');
                        if (targetCategory && currentKey) {
                            setDragOverItemKey(`cat-${targetCategory}`);
                            if (pos.reorderShopItems) {
                                const cleanCatName = targetCategory.replace(/\s+(Items|பொருட்கள்)$/i, '').trim();
                                pos.reorderShopItems(currentKey, null, cleanCatName);
                            }
                        }
                    }
                }
            });
        };

        window.addEventListener('touchmove', handleGlobalTouchMove, { passive: false });
        return () => {
            window.removeEventListener('touchmove', handleGlobalTouchMove);
            if (animFrameRef.current) {
                cancelAnimationFrame(animFrameRef.current);
                animFrameRef.current = null;
            }
        };
    }, [isTouchDragging, pos]);

    const handleTouchStart = (e, item) => {
        if (e.target && e.target.closest && e.target.closest('.lpos-card-stepper-inline')) {
            return;
        }
        const touch = e.touches ? e.touches[0] : e;
        touchStartPosRef.current = { x: touch.clientX, y: touch.clientY };
        const itemKey = String(item.id || item._id || item.name);
        activeItemKeyRef.current = itemKey;

        if (pressTimerRef.current) clearTimeout(pressTimerRef.current);

        pressTimerRef.current = setTimeout(() => {
            setDraggedItemKey(itemKey);
            setIsTouchDragging(true);
            if (navigator.vibrate) try { navigator.vibrate(40); } catch (_) { }
        }, 260);
    };

    const handleTouchMove = (e) => {
        if (!activeItemKeyRef.current) return;
        const touch = e.touches ? e.touches[0] : e;
        const dx = Math.abs(touch.clientX - touchStartPosRef.current.x);
        const dy = Math.abs(touch.clientY - touchStartPosRef.current.y);

        if (!isTouchDragging && (dx > 8 || dy > 8)) {
            if (pressTimerRef.current) clearTimeout(pressTimerRef.current);
            pressTimerRef.current = null;
        }
    };

    const handleTouchEnd = (e, item) => {
        const wasDragging = isTouchDragging;

        if (pressTimerRef.current) {
            clearTimeout(pressTimerRef.current);
            pressTimerRef.current = null;
        }

        activeItemKeyRef.current = null;
        setDraggedItemKey(null);
        setDragOverItemKey(null);
        setIsTouchDragging(false);

        if (wasDragging) {
            justFinishedDragRef.current = true;
            setTimeout(() => {
                justFinishedDragRef.current = false;
            }, 400);
        }
    };

    if (!pos.selectedShop) {
        return (
            <div className="lpos-mobile-tab-content">
                <div className="lpos-shop-locked-state">
                    <div className="lpos-lock-icon">🏪</div>
                    <h3>{isTamil ? 'முதலில் ஒரு கடையை தேர்ந்தெடுக்கவும்' : 'Please Select a Shop First'}</h3>
                    <p>{isTamil ? 'கூடையில் சேர்க்க முதலில் ஒரு கடையைத் தேர்ந்தெடுக்கவும்.' : 'You must select a shop to start adding items to the cart.'}</p>
                    <button className="lpos-bill-btn" style={{ marginTop: 12 }} onClick={onGoToShops}>
                        👈 {isTamil ? 'கடையை தேர்ந்தெடுக்க' : 'Select a Shop'}
                    </button>
                </div>
            </div>
        );
    }

    // Derive active shop custom favorites
    const activeShopId = pos.selectedShop ? String(pos.selectedShop.id || pos.selectedShop._id) : null;
    const shopOrderKeys = activeShopId ? (pos.shopItemOrders?.[activeShopId] || []) : [];
    const shopOrderSet = React.useMemo(() => new Set(shopOrderKeys.map(k => String(k).toLowerCase())), [shopOrderKeys]);

    // O(1) Cart Quantity Lookup Map
    const cartQtyMap = React.useMemo(() => {
        const map = {};
        (pos.cart || []).forEach(c => {
            const itemId = c.itemId != null ? String(c.itemId) : (c.id != null ? String(c.id) : null);
            const itemName = c.name ? String(c.name).toLowerCase() : null;
            const isRet = c.itemType === 'RETURN' || c.isReturn;
            const isFr = c.itemType === 'FREE' || c.isFree;
            const qty = Number(c.qty || 0);

            const keysToSet = [itemId, itemName].filter(Boolean);
            keysToSet.forEach(k => {
                if (!map[k]) map[k] = { saleQty: 0, returnQty: 0, freeQty: 0, lines: [] };
                if (isRet) map[k].returnQty += qty;
                else if (isFr) map[k].freeQty += qty;
                else map[k].saleQty += qty;
                map[k].lines.push(c);
            });
        });
        return map;
    }, [pos.cart]);

    // Group items by category or weight prefix (e.g. ⭐ TOP FAVORITES, 50g, 100g, Grocery)
    const groupedItems = React.useMemo(() => {
        const map = {};
        const favTitle = isTamil ? '⭐ முதன்மை பொருட்கள்' : '⭐ TOP FAVORITES';

        (pos.filteredInventory || []).forEach(item => {
            const name = (item.name || '').trim();
            const cat = (item.category || 'General').trim();
            const itemKey = String(item.id || item._id || item.name).toLowerCase();
            const isTopFav = shopOrderSet.has(itemKey);

            let groupTitle = cat;
            const prefixMatch = name.match(/^(\d+\s*(?:g|kg|l|ml|ரூ|gms|gm|pcs|box|pkt|meter|m))\b/i);
            if (prefixMatch && prefixMatch[1]) {
                groupTitle = prefixMatch[1] + (isTamil ? ' பொருட்கள்' : ' Items');
            }

            // If item is in shop custom favorites and category filter is explicitly set to Favorites
            if (isTopFav && (pos.selectedCategory === '⭐ Favorites' || pos.selectedCategory === '⭐ முதன்மை')) {
                groupTitle = favTitle;
            }

            if (!map[groupTitle]) map[groupTitle] = [];
            map[groupTitle].push(item);
        });

        // Ensure ⭐ TOP FAVORITES section appears first if present
        const sortedMap = {};
        if (map[favTitle]) {
            sortedMap[favTitle] = map[favTitle];
            delete map[favTitle];
        }
        Object.assign(sortedMap, map);
        return sortedMap;
    }, [pos.filteredInventory, pos.selectedCategory, shopOrderSet, isTamil]);

    const groupEntries = React.useMemo(() => Object.entries(groupedItems), [groupedItems]);

    const availableCategoryPills = React.useMemo(() => {
        const list = [isTamil ? 'அனைத்தும்' : 'All'];
        const favCategory = isTamil ? '⭐ முதன்மை' : '⭐ Favorites';
        list.push(favCategory);

        (pos.categories || []).forEach(c => {
            if (c !== 'All' && c !== 'அனைத்தும்' && c !== '⭐ Favorites' && c !== '⭐ முதன்மை' && !list.includes(c)) list.push(c);
        });
        (pos.inventory || []).forEach(item => {
            const prefixMatch = (item.name || '').trim().match(/^(\d+\s*(?:g|kg|l|ml|ரூ|gms|gm|pcs|box|pkt|meter|m))\b/i);
            if (prefixMatch && prefixMatch[1]) {
                const groupTitle = prefixMatch[1] + (isTamil ? ' பொருட்கள்' : ' Items');
                if (!list.includes(groupTitle)) list.push(groupTitle);
            }
        });
        return list;
    }, [pos.categories, pos.inventory, isTamil]);

    const cartTotal = React.useMemo(() => pos.cart.reduce((sum, item) => sum + (parseFloat(item.price || 0) * (item.qty || 1)), 0), [pos.cart]);
    const cartItemCount = React.useMemo(() => pos.cart.reduce((sum, item) => sum + (item.qty || 1), 0), [pos.cart]);

    return (
        <div className="lpos-mobile-tab-content">
            {/* Top Cart Total Summary Banner */}
            <div style={{
                background: 'linear-gradient(135deg, #1e293b 0%, #0f172a 100%)',
                color: '#ffffff',
                borderRadius: '10px',
                padding: '10px 14px',
                marginBottom: 10,
                display: 'flex',
                justifyContent: 'space-between',
                alignItems: 'center',
                boxShadow: '0 3px 8px rgba(0,0,0,0.12)'
            }}>
                <div>
                    <span style={{ fontSize: 11, color: '#94a3b8', textTransform: 'uppercase', letterSpacing: '0.5px', fontWeight: 'bold' }}>
                        🛒 {isTamil ? 'மொத்த கூடை' : 'Cart Total'} {pos.selectedShop ? `· ${pos.selectedShop.name}` : ''}
                    </span>
                    <div style={{ fontSize: 18, fontWeight: '800', color: '#10b981', marginTop: 1 }}>
                        ₹{cartTotal.toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
                    </div>
                </div>
                <div style={{ flexShrink: 0 }}>
                    <span style={{
                        background: cartItemCount > 0 ? '#10b981' : '#334155',
                        color: '#ffffff',
                        padding: '4px 10px',
                        borderRadius: '14px',
                        fontSize: '11.5px',
                        fontWeight: '700',
                        whiteSpace: 'nowrap',
                        display: 'inline-flex',
                        alignItems: 'center',
                        justifyContent: 'center'
                    }}>
                        {cartItemCount} {cartItemCount === 1 ? (isTamil ? 'பொருள்' : 'Item') : (isTamil ? 'பொருட்கள்' : 'Items')}
                    </span>
                </div>
            </div>

            {/* Add-On Order Mode Notice Banner */}
            {pos.addonOrder && (
                <div style={{
                    background: 'linear-gradient(135deg, #7c3aed 0%, #6d28d9 100%)',
                    color: '#ffffff',
                    padding: '10px 14px',
                    borderRadius: '10px',
                    marginBottom: '10px',
                    display: 'flex',
                    justifyContent: 'space-between',
                    alignItems: 'center',
                    boxShadow: '0 4px 12px rgba(124, 58, 237, 0.3)'
                }}>
                    <div>
                        <span style={{ fontWeight: 800, fontSize: 13, display: 'block' }}>➕ ADD-ON ORDER MODE</span>
                        <span style={{ fontSize: 11, opacity: 0.9 }}>
                            {isTamil ? `பில் #${pos.addonOrder.billNumber || pos.addonOrder.billNo} இல் பொருட்கள் சேர்க்கப்படுகின்றன` : `Editing Bill #${pos.addonOrder.billNumber || pos.addonOrder.billNo} • Add or adjust items below`}
                        </span>
                    </div>
                    <button
                        type="button"
                        onClick={pos.cancelAddonOrder}
                        style={{ background: 'rgba(255,255,255,0.2)', border: 'none', color: '#fff', padding: '5px 10px', borderRadius: 6, cursor: 'pointer', fontSize: 11, fontWeight: 700 }}
                    >
                        ✕ {isTamil ? 'ரத்து' : 'Cancel'}
                    </button>
                </div>
            )}

            {/* Mode Switcher Bar */}
            <div className="lpos-add-mode-bar" style={{ marginBottom: 10, padding: '6px 8px', background: 'var(--lpos-surface, #ffffff)', borderRadius: '8px', border: '1px solid var(--lpos-border, #e2e8f0)', display: 'flex', alignItems: 'center', gap: 4, width: '100%', boxSizing: 'border-box', overflow: 'hidden' }}>
                <span style={{ fontSize: 11, fontWeight: 700, color: '#64748b', textTransform: 'uppercase', letterSpacing: '0.5px', whiteSpace: 'nowrap', flexShrink: 0 }}>
                    {isTamil ? 'சேர்க்க:' : 'Add As:'}
                </span>
                <div style={{ display: 'flex', gap: 3, flex: 1, minWidth: 0 }}>
                    <button
                        type="button"
                        className={`lpos-mode-chip sale ${addMode === 'SALE' ? 'active' : ''}`}
                        onClick={() => setAddMode && setAddMode('SALE')}
                        style={{ flex: 1, minWidth: 0, padding: '5px 2px', fontSize: 10.5, fontWeight: 700, borderRadius: 6, cursor: 'pointer', border: addMode === 'SALE' ? '1px solid #2563eb' : '1px solid #e2e8f0', background: addMode === 'SALE' ? '#3b82f6' : '#f8fafc', color: addMode === 'SALE' ? '#fff' : '#64748b', whiteSpace: 'nowrap', textOverflow: 'ellipsis', overflow: 'hidden' }}
                    >
                        🏷️ {isTamil ? 'விற்பனை' : 'Sale'}
                    </button>
                    <button
                        type="button"
                        className={`lpos-mode-chip return ${addMode === 'RETURN' ? 'active' : ''}`}
                        onClick={() => setAddMode && setAddMode('RETURN')}
                        style={{ flex: 1, minWidth: 0, padding: '5px 2px', fontSize: 10.5, fontWeight: 700, borderRadius: 6, cursor: 'pointer', border: addMode === 'RETURN' ? '1px solid #dc2626' : '1px solid #e2e8f0', background: addMode === 'RETURN' ? '#ef4444' : '#f8fafc', color: addMode === 'RETURN' ? '#fff' : '#64748b', whiteSpace: 'nowrap', textOverflow: 'ellipsis', overflow: 'hidden' }}
                    >
                        ↩️ {isTamil ? 'ரிட்டர்ன்' : 'Return'}
                    </button>
                    <button
                        type="button"
                        className={`lpos-mode-chip free ${addMode === 'FREE' ? 'active' : ''}`}
                        onClick={() => setAddMode && setAddMode('FREE')}
                        style={{ flex: 1, minWidth: 0, padding: '5px 2px', fontSize: 10.5, fontWeight: 700, borderRadius: 6, cursor: 'pointer', border: addMode === 'FREE' ? '1px solid #059669' : '1px solid #e2e8f0', background: addMode === 'FREE' ? '#10b981' : '#f8fafc', color: addMode === 'FREE' ? '#fff' : '#64748b', whiteSpace: 'nowrap', textOverflow: 'ellipsis', overflow: 'hidden' }}
                    >
                        🎁 {isTamil ? 'இலவசம்' : 'Free'}
                    </button>
                </div>
            </div>

            {/* Active Mode Notice Banner when not in SALE mode */}
            {addMode && addMode !== 'SALE' && (
                <div style={{
                    padding: '8px 12px',
                    borderRadius: '8px',
                    marginBottom: 10,
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'space-between',
                    background: addMode === 'RETURN' ? 'rgba(239, 68, 68, 0.1)' : 'rgba(16, 185, 129, 0.1)',
                    border: addMode === 'RETURN' ? '1px solid rgba(239, 68, 68, 0.3)' : '1px solid rgba(16, 185, 129, 0.3)',
                    color: addMode === 'RETURN' ? '#dc2626' : '#059669',
                    fontSize: 12,
                    fontWeight: 700
                }}>
                    <span>
                        {addMode === 'RETURN'
                            ? (isTamil ? '↩️ ரிட்டர்ன் பயன்முறை: பொருளை தட்டி சேர்க்கவும்' : '↩️ RETURN MODE: Tap items below to add as Return')
                            : (isTamil ? '🎁 இலவச பயன்முறை: பொருளை தட்டி சேர்க்கவும்' : '🎁 FREE MODE: Tap items below to add as Free')}
                    </span>
                    <button
                        type="button"
                        onClick={() => setAddMode && setAddMode('SALE')}
                        style={{ background: 'none', border: 'none', color: 'inherit', fontWeight: 800, fontSize: 13, cursor: 'pointer', padding: '2px 6px' }}
                    >
                        ✕ {isTamil ? 'விற்பனை' : 'Reset'}
                    </button>
                </div>
            )
            }

            {/* Search & Location / Category Filter Section */}
            <div style={{ marginBottom: 10 }}>
                {/* Search Input Bar */}
                <div style={{ marginBottom: 8, position: 'relative' }}>
                    <input
                        type="text"
                        className="lpos-search-input"
                        placeholder={isTamil ? "🔍 பொருட்கள் தேட (எ.கா. 50g, மிளகு)..." : "🔍 Search items (e.g. 50g, மிளகு, Grocery)..."}
                        value={pos.itemSearch || ''}
                        onChange={(e) => pos.setItemSearch(e.target.value)}
                        style={{
                            width: '100%',
                            padding: '9px 32px 9px 12px',
                            borderRadius: '8px',
                            border: '1px solid var(--lpos-border, #e2e8f0)',
                            background: 'var(--lpos-surface, #ffffff)',
                            color: 'var(--lpos-text, #1e293b)',
                            fontSize: '13px',
                            boxSizing: 'border-box',
                            outline: 'none'
                        }}
                    />
                    {pos.itemSearch && (
                        <button
                            onClick={() => pos.setItemSearch('')}
                            style={{
                                position: 'absolute',
                                right: '8px',
                                top: '50%',
                                transform: 'translateY(-50%)',
                                border: 'none',
                                background: 'transparent',
                                color: '#94a3b8',
                                fontSize: '14px',
                                cursor: 'pointer',
                                padding: '2px 4px'
                            }}
                        >✕</button>
                    )}
                </div>

                {/* Third Line: Full Width Horizontal Category Pill Chips Bar */}
                <div className="lpos-pill-scroll-wrapper" style={{ marginBottom: 0 }}>
                    <button
                        type="button"
                        className="lpos-pill-scroll-btn"
                        onClick={() => {
                            const container = document.getElementById('lpos-cat-pills-mobile');
                            if (container) container.scrollBy({ left: -140, behavior: 'smooth' });
                        }}
                        title="Scroll left"
                    >
                        ‹
                    </button>

                    <div className="lpos-cat-pill-container" id="lpos-cat-pills-mobile">
                        {availableCategoryPills.map(cat => (
                            <button
                                type="button"
                                key={cat}
                                className={`lpos-pill-chip ${(pos.selectedCategory === cat || (cat === (isTamil ? 'அனைத்தும்' : 'All') && pos.selectedCategory === 'All')) ? 'active' : ''}`}
                                onClick={() => pos.setSelectedCategory(cat === 'அனைத்தும்' ? 'All' : cat)}
                            >
                                {cat}
                            </button>
                        ))}
                    </div>

                    <button
                        type="button"
                        className="lpos-pill-scroll-btn"
                        onClick={() => {
                            const container = document.getElementById('lpos-cat-pills-mobile');
                            if (container) container.scrollBy({ left: 140, behavior: 'smooth' });
                        }}
                        title="Scroll right"
                    >
                        ›
                    </button>
                </div>
            </div>

            {
                pos.inventoryLoading
                    ? <div className="lpos-spinner" />
                    : (
                        <div className="lpos-grouped-inventory-container">
                            {groupEntries.length === 0 ? (
                                <div className="lpos-empty-state">
                                    {isTamil ? 'பொருட்கள் எதுவும் கிடைக்கவில்லை.' : 'No items found.'}
                                </div>
                            ) : (
                                groupEntries.map(([groupTitle, groupList]) => (
                                    <div key={groupTitle} className="lpos-group-section" style={{ marginBottom: 16 }}>
                                        <div className="lpos-group-header" data-category-name={groupTitle} style={{
                                            fontSize: '11px',
                                            fontWeight: 700,
                                            color: '#3b82f6',
                                            textTransform: 'uppercase',
                                            letterSpacing: '0.5px',
                                            marginBottom: 8,
                                            padding: '4px 10px',
                                            background: 'rgba(59, 130, 246, 0.08)',
                                            borderRadius: '6px',
                                            display: 'flex',
                                            justifyContent: 'space-between',
                                            alignItems: 'center',
                                            borderLeft: '3px solid #3b82f6'
                                        }}>
                                            <span>🏷️ {groupTitle}</span>
                                            <span style={{ fontSize: '10px', color: '#64748b', fontWeight: 600 }}>{groupList.length} {isTamil ? 'பொருட்கள்' : 'items'}</span>
                                        </div>
                                        <div className="lpos-item-grid-mobile">
                                            {groupList.map(item => {
                                                const rawSrc = getItemImage(item) || item.image || item.imageUrl;
                                                const imgSrc = formatImageUrl(rawSrc);

                                                const itemKey = String(item.id || item._id || item.name);
                                                const itemNameKey = item.name ? String(item.name).toLowerCase() : null;

                                                const cartData = cartQtyMap[itemKey] || (itemNameKey ? cartQtyMap[itemNameKey] : null) || { saleQty: 0, returnQty: 0, freeQty: 0, lines: [] };
                                                const saleQty = cartData.saleQty;
                                                const returnQty = cartData.returnQty;
                                                const freeQty = cartData.freeQty;
                                                const itemCartLines = cartData.lines;

                                                const inCart = saleQty > 0 || returnQty > 0 || freeQty > 0;
                                                const totalCartQty = saleQty + returnQty + freeQty;
                                                const activeModesCount = (saleQty > 0 ? 1 : 0) + (returnQty > 0 ? 1 : 0) + (freeQty > 0 ? 1 : 0);

                                                let modeBoxClass = '';
                                                let containerStyle = {};
                                                if (activeModesCount >= 2) {
                                                    modeBoxClass = 'is-mixed-box';
                                                    containerStyle = { border: '2.5px solid #8b5cf6', background: 'linear-gradient(135deg, rgba(16, 185, 129, 0.12) 0%, rgba(234, 179, 8, 0.12) 50%, rgba(239, 68, 68, 0.12) 100%)', boxShadow: '0 0 14px rgba(139, 92, 246, 0.5)' };
                                                } else if (freeQty > 0) {
                                                    modeBoxClass = 'is-free-box';
                                                    containerStyle = { border: '2.5px solid #eab308', boxShadow: '0 0 14px rgba(234, 179, 8, 0.45)', background: '#fefce8' };
                                                } else if (returnQty > 0) {
                                                    modeBoxClass = 'is-return-box';
                                                    containerStyle = { border: '2.5px solid #ef4444', boxShadow: '0 0 14px rgba(239, 68, 68, 0.45)', background: '#fef2f2' };
                                                } else if (saleQty > 0) {
                                                    modeBoxClass = 'is-sale-box';
                                                    containerStyle = { border: '2.5px solid #10b981', boxShadow: '0 0 14px rgba(16, 185, 129, 0.45)', background: '#f0fdf4' };
                                                }
                                                const displayName = (isTamil && item.tamilName) ? item.tamilName : item.name;

                                                const handleDecrease = (e) => {
                                                    e.stopPropagation();
                                                    const targetLine = itemCartLines.find(c => {
                                                        const cType = c.itemType || (c.isReturn ? 'RETURN' : c.isFree ? 'FREE' : 'SALE');
                                                        return cType === addMode;
                                                    }) || itemCartLines[itemCartLines.length - 1];

                                                    if (targetLine) {
                                                        const curQty = Number(targetLine.qty || 0);
                                                        const nextQty = Math.max(0, Math.round((curQty - 1) * 1000) / 1000);
                                                        pos.updateQty(targetLine.cartId, nextQty);
                                                    }
                                                };

                                                const handleIncrease = (e) => {
                                                    e.stopPropagation();
                                                    if (onAddItem) {
                                                        onAddItem(item);
                                                    } else {
                                                        pos.addToCart(item, addMode);
                                                    }
                                                };

                                                const handleAddFree = (e) => {
                                                    e.stopPropagation();
                                                    pos.addSpecificCartLine(item, 'FREE');
                                                };

                                                const isBeingDragged = draggedItemKey === itemKey;
                                                const isBeingDragOver = dragOverItemKey === itemKey;

                                                if (isBeingDragOver) {
                                                    containerStyle.border = '2.5px dashed #2563eb';
                                                    containerStyle.transform = 'scale(1.04)';
                                                    containerStyle.background = '#eff6ff';
                                                }
                                                if (isBeingDragged) {
                                                    containerStyle.opacity = 0.85;
                                                    containerStyle.transform = 'scale(1.08)';
                                                    containerStyle.boxShadow = '0 12px 28px rgba(37, 99, 235, 0.45)';
                                                    containerStyle.border = '2.5px solid #2563eb';
                                                    containerStyle.zIndex = 50;
                                                    containerStyle.pointerEvents = 'none';
                                                }

                                                const cleanItemCat = item.category || groupTitle.replace(/\s+(Items|பொருட்கள்)$/i, '').trim();

                                                return (
                                                    <div
                                                        key={item.id || item._id}
                                                        data-item-key={itemKey}
                                                        data-item-category={cleanItemCat}
                                                        className={`lpos-app-icon-card ${inCart ? 'in-cart' : ''} ${modeBoxClass} ${isBeingDragged ? 'is-being-dragged' : ''}`}
                                                        onClick={(e) => {
                                                            if (e.target && e.target.closest && e.target.closest('.lpos-card-stepper-inline')) {
                                                                return;
                                                            }
                                                            if (!isTouchDragging && !draggedItemKey && !justFinishedDragRef.current) {
                                                                const now = Date.now();
                                                                if (lastTapTimeRef.current && (now - lastTapTimeRef.current < 350)) {
                                                                    return;
                                                                }
                                                                lastTapTimeRef.current = now;

                                                                if (onAddItem) onAddItem(item);
                                                                else pos.addToCart(item);
                                                            }
                                                        }}
                                                        title={`${displayName} - ₹${item.price || 0} (Press & hold to drag item)`}
                                                        style={{ ...containerStyle, cursor: 'grab', userSelect: 'none', touchAction: isBeingDragged ? 'none' : 'pan-y', pointerEvents: isBeingDragged ? 'none' : 'auto' }}
                                                        draggable={true}
                                                        onTouchStart={(e) => handleTouchStart(e, item)}
                                                        onTouchMove={handleTouchMove}
                                                        onTouchEnd={(e) => handleTouchEnd(e, item)}
                                                        onTouchCancel={(e) => handleTouchEnd(e, item)}
                                                        onMouseDown={(e) => handleTouchStart(e, item)}
                                                        onMouseMove={handleTouchMove}
                                                        onMouseUp={(e) => handleTouchEnd(e, item)}
                                                        onMouseLeave={(e) => handleTouchEnd(e, item)}
                                                        onDragStart={(e) => {
                                                            e.dataTransfer.setData('text/plain', itemKey);
                                                            setDraggedItemKey(itemKey);
                                                        }}
                                                        onDragOver={(e) => {
                                                            e.preventDefault();
                                                            setDragOverItemKey(itemKey);
                                                            if (draggedItemKey && draggedItemKey !== itemKey && pos.reorderShopItems) {
                                                                pos.reorderShopItems(draggedItemKey, itemKey);
                                                            }
                                                        }}
                                                        onDragEnd={() => {
                                                            setDraggedItemKey(null);
                                                            setDragOverItemKey(null);
                                                        }}
                                                        onDrop={(e) => {
                                                            e.preventDefault();
                                                            const srcKey = e.dataTransfer.getData('text/plain') || draggedItemKey;
                                                            if (srcKey && pos.reorderShopItems) {
                                                                pos.reorderShopItems(srcKey, itemKey);
                                                            }
                                                            setDraggedItemKey(null);
                                                            setDragOverItemKey(null);
                                                        }}
                                                    >
                                                        {/* Full-width Media / Image Top Area */}
                                                        <div className="lpos-card-media-wrap">
                                                            {inCart && (
                                                                <div style={{ position: 'absolute', top: 5, left: 5, display: 'flex', flexDirection: 'column', gap: 3, zIndex: 20 }}>
                                                                    {saleQty > 0 && <span style={{ background: '#10b981', color: '#ffffff', fontSize: 10, fontWeight: 900, padding: '2px 6px', borderRadius: 10, boxShadow: '0 2px 4px rgba(0,0,0,0.25)', display: 'inline-flex', alignItems: 'center', justifyContent: 'center' }} title={`${saleQty} Sale`}>{saleQty}</span>}
                                                                    {freeQty > 0 && <span style={{ background: '#f59e0b', color: '#ffffff', fontSize: 10, fontWeight: 900, padding: '2px 6px', borderRadius: 10, boxShadow: '0 2px 4px rgba(0,0,0,0.25)', display: 'inline-flex', alignItems: 'center', justifyContent: 'center' }} title={`${freeQty} Free`}>🎁 {freeQty}</span>}
                                                                    {returnQty > 0 && <span style={{ background: '#ef4444', color: '#ffffff', fontSize: 10, fontWeight: 900, padding: '2px 6px', borderRadius: 10, boxShadow: '0 2px 4px rgba(0,0,0,0.25)', display: 'inline-flex', alignItems: 'center', justifyContent: 'center' }} title={`${returnQty} Return`}>↩ {returnQty}</span>}
                                                                </div>
                                                            )}

                                                            <span className="lpos-app-price-badge">
                                                                ₹{item.price != null ? item.price : (item.sellingPrice || 0)}
                                                            </span>

                                                            {imgSrc ? (
                                                                <img
                                                                    className="lpos-card-img"
                                                                    src={imgSrc}
                                                                    alt={displayName}
                                                                    onError={(e) => { e.target.onerror = null; e.target.style.display = 'none'; }}
                                                                />
                                                            ) : (
                                                                <div className="lpos-card-img-placeholder">
                                                                    <span className="lpos-placeholder-emoji">📦</span>
                                                                </div>
                                                            )}
                                                        </div>

                                                        {/* Bottom Info Body */}
                                                        <div className="lpos-card-info-body" style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'space-between', textAlign: 'center', width: '100%' }}>
                                                            <span className="lpos-app-icon-title" style={{ textAlign: 'center', width: '100%', display: 'block' }}>{displayName}</span>

                                                            {/* Direct Quantity Stepper Controls */}
                                                            {inCart && (
                                                                <div
                                                                    className="lpos-card-stepper-inline"
                                                                    onClick={e => e.stopPropagation()}
                                                                    onTouchStart={e => e.stopPropagation()}
                                                                    onTouchEnd={e => e.stopPropagation()}
                                                                    onMouseDown={e => e.stopPropagation()}
                                                                >
                                                                    <button
                                                                        type="button"
                                                                        className="lpos-card-stepper-btn minus"
                                                                        onClick={handleDecrease}
                                                                        onTouchStart={(e) => e.stopPropagation()}
                                                                        onTouchEnd={(e) => e.stopPropagation()}
                                                                        onMouseDown={(e) => e.stopPropagation()}
                                                                        title={isTamil ? "குறைக்க" : `Decrease Qty`}
                                                                    >
                                                                        −
                                                                    </button>
                                                                    <button
                                                                        type="button"
                                                                        className={`lpos-card-stepper-btn plus ${addMode === 'RETURN' ? 'return-mode' : addMode === 'FREE' ? 'free-mode' : 'sale-mode'}`}
                                                                        onClick={handleIncrease}
                                                                        onTouchStart={(e) => e.stopPropagation()}
                                                                        onTouchEnd={(e) => e.stopPropagation()}
                                                                        onMouseDown={(e) => e.stopPropagation()}
                                                                        title={isTamil ? "அதிகரிக்க" : `Add Qty`}
                                                                    >
                                                                        +
                                                                    </button>
                                                                    <button
                                                                        type="button"
                                                                        className="lpos-card-stepper-btn free"
                                                                        onClick={handleAddFree}
                                                                        onTouchStart={(e) => e.stopPropagation()}
                                                                        onTouchEnd={(e) => e.stopPropagation()}
                                                                        onMouseDown={(e) => e.stopPropagation()}
                                                                        title={isTamil ? "இலவசம் சேர்க்க" : "Add Free Sample"}
                                                                    >
                                                                        🎁
                                                                    </button>
                                                                </div>
                                                            )}
                                                        </div>
                                                    </div>
                                                );
                                            })}
                                        </div>
                                    </div>
                                ))
                            )}
                        </div>
                    )
            }
        </div>
    );
}

// ── Mobile Cart Tab ─────────────────────────────────────────────────────────
function CartTab({ pos, addMode, setAddMode, onGoToItems, onGoToShops }) {
    const { showTamilName, language } = useLanguage();
    const isTamil = showTamilName || language === 'ta';
    const [showDiscount, setShowDiscount] = useState(false);

    if (!pos.selectedShop) {
        return (
            <div className="lpos-mobile-tab-content">
                <div className="lpos-shop-locked-state">
                    <div className="lpos-lock-icon">🏪</div>
                    <h3>{isTamil ? 'முதலில் ஒரு கடையை தேர்ந்தெடுக்கவும்' : 'Please Select a Shop First'}</h3>
                    <p>{isTamil ? 'பில் போட வணிக கடையை தேர்ந்தெடுக்கவும்.' : 'Select a shop before proceeding to cart & checkout.'}</p>
                    <button className="lpos-bill-btn" style={{ marginTop: 12 }} onClick={onGoToShops}>
                        👈 {isTamil ? 'கடையை தேர்ந்தெடுக்க' : 'Select a Shop'}
                    </button>
                </div>
            </div>
        );
    }
    const previousBalance = pos.getShopBalance ? pos.getShopBalance(pos.selectedShop) : 0;
    const effectiveOldBalance = (pos.includeOldBalance && previousBalance > 0) ? previousBalance : 0;
    const totalPayableAmount = pos.grandTotal + effectiveOldBalance;

    const currentPaidInput = pos.customPaidAmount !== '' ? pos.customPaidAmount : (pos.paymentMethod === 'Credit' ? 0 : totalPayableAmount);
    const numericPaid = Number(currentPaidInput) || 0;
    const remainingBalance = Math.max(0, totalPayableAmount - numericPaid);

    return (
        <div className="lpos-mobile-tab-content">
            {/* Top Add-As Mode Selector Bar in Mobile Cart */}
            <div className="lpos-add-mode-bar" style={{ marginBottom: 8, padding: '6px 10px', background: 'var(--lpos-surface, #ffffff)', borderRadius: '8px', border: '1px solid var(--lpos-border, #e2e8f0)', display: 'flex', alignItems: 'center', gap: 6, flexWrap: 'wrap' }}>
                <span style={{ fontSize: 11, fontWeight: 700, color: '#64748b', textTransform: 'uppercase', letterSpacing: '0.5px' }}>
                    {isTamil ? 'சேர்க்க:' : 'Add As:'}
                </span>
                <div style={{ display: 'flex', gap: 4, flex: 1, flexWrap: 'wrap' }}>
                    <button
                        type="button"
                        className={`lpos-mode-chip sale ${addMode === 'SALE' ? 'active' : ''}`}
                        onClick={() => setAddMode && setAddMode('SALE')}
                        style={{ flex: 1, padding: '4px 6px', fontSize: 11, fontWeight: 700, borderRadius: 6, cursor: 'pointer', border: addMode === 'SALE' ? '1px solid #2563eb' : '1px solid #e2e8f0', background: addMode === 'SALE' ? '#3b82f6' : '#f8fafc', color: addMode === 'SALE' ? '#fff' : '#64748b' }}
                    >
                        🏷️ {isTamil ? 'விற்பனை' : 'Sale'}
                    </button>
                    <button
                        type="button"
                        className={`lpos-mode-chip return ${addMode === 'RETURN' ? 'active' : ''}`}
                        onClick={() => {
                            if (setAddMode) setAddMode('RETURN');
                            if (onGoToItems) onGoToItems();
                        }}
                        style={{ flex: 1, padding: '4px 6px', fontSize: 11, fontWeight: 700, borderRadius: 6, cursor: 'pointer', border: addMode === 'RETURN' ? '1px solid #dc2626' : '1px solid #e2e8f0', background: addMode === 'RETURN' ? '#ef4444' : '#f8fafc', color: addMode === 'RETURN' ? '#fff' : '#64748b' }}
                    >
                        ↩️ {isTamil ? 'ரிட்டர்ன்' : 'Return'}
                    </button>
                    <button
                        type="button"
                        className={`lpos-mode-chip free ${addMode === 'FREE' ? 'active' : ''}`}
                        onClick={() => {
                            if (setAddMode) setAddMode('FREE');
                            if (onGoToItems) onGoToItems();
                        }}
                        style={{ flex: 1, padding: '4px 6px', fontSize: 11, fontWeight: 700, borderRadius: 6, cursor: 'pointer', border: addMode === 'FREE' ? '1px solid #059669' : '1px solid #e2e8f0', background: addMode === 'FREE' ? '#10b981' : '#f8fafc', color: addMode === 'FREE' ? '#fff' : '#64748b' }}
                    >
                        🎁 {isTamil ? 'இலவசம்' : 'Free'}
                    </button>
                    <button
                        type="button"
                        className={`lpos-mode-chip discount ${showDiscount || Number(pos.discount) > 0 ? 'active' : ''}`}
                        onClick={() => {
                            if (showDiscount || Number(pos.discount) > 0) {
                                pos.setDiscount(0);
                                setShowDiscount(false);
                            } else {
                                setShowDiscount(true);
                            }
                        }}
                        style={{ flex: 1, padding: '4px 6px', fontSize: 11, fontWeight: 700, borderRadius: 6, cursor: 'pointer', border: '1px solid #93c5fd', background: (showDiscount || Number(pos.discount) > 0) ? '#2563eb' : '#f1f5f9', color: (showDiscount || Number(pos.discount) > 0) ? '#fff' : '#2563eb' }}
                    >
                        🏷️ {showDiscount || Number(pos.discount) > 0 ? '✓ Discount' : '+ Discount'}
                    </button>
                </div>
            </div>

            {pos.cart.length === 0 ? (
                <div className="lpos-empty-state">{isTamil ? 'கூடை காலியாக உள்ளது. பொருட்கள் சேர்க்க Items தட்டுக.' : 'Cart is empty. Go to Items to add products.'}</div>
            ) : (
                <>
                    {pos.cart.map(item => {
                        const isRet = item.itemType === 'RETURN' || item.isReturn;
                        const isFr = item.itemType === 'FREE' || item.isFree;
                        const itemType = item.itemType || (isRet ? 'RETURN' : isFr ? 'FREE' : 'SALE');

                        const lineTotal = isFr ? 0 : item.price * item.qty * (isRet ? -1 : 1);
                        const hasDiscount = !isFr && item.standardPrice != null && item.price < item.standardPrice;
                        const diffPerUnit = hasDiscount ? (item.standardPrice - item.price) : 0;
                        const displayName = (isTamil && item.tamilName) ? item.tamilName : item.name;

                        // Cycle badge mode onClick
                        const cycleType = () => {
                            const next = itemType === 'SALE' ? 'RETURN' : itemType === 'RETURN' ? 'FREE' : 'SALE';
                            pos.updateItemType(item.cartId, next);
                        };

                        return (
                            <div key={item.cartId} className={`lpos-cart-item ${isRet ? 'return-row' : ''} ${isFr ? 'free-row' : ''}`} style={{ marginBottom: 8 }}>
                                <div className="lpos-cart-item-top">
                                    <div className="lpos-cart-item-title-group">
                                        <button
                                            type="button"
                                            className={`lpos-badge-pill ${itemType.toLowerCase()}`}
                                            onClick={cycleType}
                                            title="Click to cycle type (Sale -> Return -> Free)"
                                        >
                                            {isRet ? `↩ ${isTamil ? 'ரிட்டர்ன்' : 'RETURN'}` : isFr ? `🎁 ${isTamil ? 'இலவசம்' : 'FREE'}` : `🏷️ ${isTamil ? 'விற்பனை' : 'SALE'}`}
                                        </button>
                                        <span className="lpos-cart-item-name" title={displayName}>{displayName}</span>
                                    </div>

                                    <div className="lpos-cart-item-price-group">
                                        <span className={`lpos-cart-item-price ${isRet ? 'negative' : ''} ${isFr ? 'free-tag' : ''}`}>
                                            {isFr ? (isTamil ? 'இலவசம்' : 'FREE') : currency(lineTotal)}
                                        </span>
                                        <button className="lpos-cart-remove" onClick={() => pos.removeFromCart(item.cartId)} title="Remove item">✕</button>
                                    </div>
                                </div>

                                {/* Editable Unit Price & Savings Badge */}
                                {!isFr && (
                                    <div className="lpos-cart-price-edit-row">
                                        <label className="lpos-price-label">{isTamil ? 'விலை ₹' : 'Rate ₹'}</label>
                                        <input
                                            className="lpos-unit-price-input"
                                            type="number"
                                            step="0.01"
                                            min="0"
                                            value={item.price}
                                            onChange={e => pos.updateUnitPrice(item.cartId, e.target.value)}
                                            title="Edit unit price for this customer"
                                        />
                                        {hasDiscount && (
                                            <span className="lpos-price-savings-tag" title={`Standard retail price: ₹${item.standardPrice}`}>
                                                Std ₹{item.standardPrice} (Saved ₹{diffPerUnit.toFixed(2)}/unit)
                                            </span>
                                        )}
                                    </div>
                                )}
                                {isFr && (
                                    <div className="lpos-cart-price-edit-row">
                                        <span className="lpos-free-notice">🎁 {isTamil ? 'இலவச பொருள் — விலை ₹0.00' : 'Sample / Free Item — Price set to ₹0.00'}</span>
                                    </div>
                                )}

                                <div className="lpos-cart-item-controls">
                                    <div className="lpos-qty-stepper">
                                        <button className="lpos-qty-btn" onClick={() => pos.updateQty(item.cartId, Math.max(0, Math.round((Number(item.qty || 0) - 1) * 1000) / 1000))}>−</button>
                                        <input
                                            className="lpos-qty-val"
                                            type="number"
                                            step="any"
                                            min="0"
                                            value={item.qty}
                                            onChange={e => {
                                                const val = e.target.value;
                                                if (val === '' || val === '.' || val === '0.') {
                                                    pos.updateQty(item.cartId, val);
                                                } else {
                                                    const num = parseFloat(val);
                                                    pos.updateQty(item.cartId, isNaN(num) ? val : num);
                                                }
                                            }}
                                        />
                                        <button className="lpos-qty-btn" onClick={() => pos.updateQty(item.cartId, Math.round((Number(item.qty || 0) + 1) * 1000) / 1000)}>+</button>
                                    </div>
                                </div>
                            </div>
                        );
                    })}

                    <hr className="lpos-divider" />
                    <div className="lpos-total-row"><span>{isTamil ? 'இப்போதைய பொருட்கள்' : 'Current Items Subtotal'}</span><span>{currency(pos.subtotal)}</span></div>
                    {/* Conditional Discount Row (shown when + Discount active in header) */}
                    {(showDiscount || Number(pos.discount) > 0) && (
                        <div className="lpos-discount-row" style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', margin: '4px 0', background: '#eff6ff', padding: '4px 8px', borderRadius: 6, border: '1px solid #bfdbfe' }}>
                            <div style={{ display: 'flex', alignItems: 'center', gap: 4 }}>
                                <label style={{ fontSize: 12, fontWeight: 700, color: '#1e40af' }}>{isTamil ? 'தள்ளுபடி ₹' : 'Discount ₹'}</label>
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
                                style={{ width: 75, padding: '2px 6px', fontSize: 13, fontWeight: 700, textAlign: 'right', borderRadius: 4, border: '1px solid #93c5fd' }}
                                autoFocus
                            />
                        </div>
                    )}

                    {/* Inline Previous Balance row with checkbox directly next to text */}
                    {previousBalance > 0 && (
                        <div className="lpos-total-row" style={{ fontSize: 12, color: '#ef4444', fontWeight: 600, margin: '4px 0', display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
                            <label style={{ display: 'flex', alignItems: 'center', gap: 6, cursor: 'pointer', userSelect: 'none' }}>
                                <input
                                    type="checkbox"
                                    checked={pos.includeOldBalance}
                                    onChange={e => pos.setIncludeOldBalance(e.target.checked)}
                                    style={{ cursor: 'pointer', accentColor: '#ef4444', width: 14, height: 14 }}
                                />
                                <span>{isTamil ? 'முந்தைய பாக்கி' : 'Previous Balance'}</span>
                            </label>
                            <span>{pos.includeOldBalance ? `+${currency(previousBalance)}` : <span style={{ textDecoration: 'line-through', opacity: 0.5 }}>{currency(previousBalance)}</span>}</span>
                        </div>
                    )}

                    <div className="lpos-total-row grand" style={{ fontSize: 14, fontWeight: 800, marginTop: 4, paddingTop: 4, borderTop: '1px dashed #cbd5e1' }}>
                        <span>{isTamil ? 'மொத்த செலுத்த வேண்டியது' : 'Grand Total Due'}</span>
                        <span style={{ color: '#0f172a' }}>{currency(totalPayableAmount)}</span>
                    </div>

                    {/* Paid Amount Input Row */}
                    <div style={{ marginTop: 6, background: '#f8fafc', padding: '6px 8px', borderRadius: 6, border: '1px solid #cbd5e1' }}>
                        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 2 }}>
                            <label style={{ fontSize: 11, fontWeight: 700, color: '#475569' }}>
                                💵 {isTamil ? 'இப்போது செலுத்தும் தொகை (₹)' : 'Paid Amount (₹)'}
                            </label>
                            {remainingBalance > 0 ? (
                                <span style={{ fontSize: 10, fontWeight: 700, color: '#ef4444' }}>
                                    {isTamil ? 'பாக்கி:' : 'Due:'} ₹{remainingBalance.toFixed(2)}
                                </span>
                            ) : (
                                <span style={{ fontSize: 10, fontWeight: 700, color: '#10b981' }}>
                                    {isTamil ? '✓ முழு கட்டணம்' : '✓ Full Payment'}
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
                                padding: '8px 10px',
                                borderRadius: '6px',
                                border: '1px solid #94a3b8',
                                fontSize: '15px',
                                fontWeight: '700',
                                color: '#0f172a',
                                boxSizing: 'border-box',
                                outline: 'none'
                            }}
                        />
                    </div>

                    <div className="lpos-payment-row" style={{ marginTop: 10 }}>
                        {['Cash', 'UPI', 'Credit'].map(m => {
                            const label = m === 'Cash' ? (isTamil ? 'ரொக்கம்' : 'Cash') : m === 'Credit' ? (isTamil ? 'கடன்' : 'Credit') : 'UPI';
                            return (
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
                                >
                                    {m === 'Cash' ? '💵' : m === 'UPI' ? '📱' : '🏦'} {label}
                                </button>
                            );
                        })}
                    </div>

                    <button
                        className="lpos-bill-btn"
                        onClick={pos.submitBill}
                        disabled={pos.billingLoading || !pos.cart.length}
                    >
                        {pos.billingLoading ? (isTamil ? '⏳ சேமிக்கிறது…' : '⏳ Saving…') : `💾 ${isTamil ? 'சேமி & பிரிண்ட்' : 'Save & Print'} ${currency(numericPaid > 0 ? numericPaid : totalPayableAmount)}`}
                    </button>
                    <button className="lpos-clear-btn" onClick={pos.clearCart}>{isTamil ? 'கூடையை அழி' : 'Clear Cart'}</button>
                </>
            )}
        </div>
    );
}

// ── Mobile History Tab ──────────────────────────────────────────────────────
function HistoryTab({ pos, onEditPayment, onOpenPdfInvoice, onSwitchTab }) {
    const { showTamilName, language } = useLanguage();
    const isTamil = showTamilName || language === 'ta';

    if (!pos.selectedShop) {
        return <div className="lpos-empty-state" style={{ padding: 40 }}>{isTamil ? 'வாங்கிய வரலாற்றை பார்க்க முதலில் ஒரு கடையை தேர்ந்தெடுக்கவும்.' : 'Select a shop first to view purchase history.'}</div>;
    }
    const totalShopBal = pos.getShopBalance ? pos.getShopBalance(pos.selectedShop) : 0;

    return (
        <div className="lpos-mobile-tab-content">
            <div style={{ marginBottom: 12, display: 'flex', justifyContent: 'space-between', alignItems: 'center', background: '#f1f5f9', padding: '8px 12px', borderRadius: 8 }}>
                <div>
                    <div style={{ fontSize: 14, fontWeight: 700, marginBottom: 2 }}>{pos.selectedShop.name}</div>
                    <div style={{ fontSize: 12, color: '#64748b' }}>{pos.selectedShop.phone}</div>
                </div>
                <div style={{ textAlign: 'right' }}>
                    <div style={{ fontSize: 10, color: '#64748b', textTransform: 'uppercase', fontWeight: 600 }}>{isTamil ? 'மொத்த பாக்கி' : 'Total Balance'}</div>
                    <div style={{ fontSize: 13, fontWeight: 700, color: totalShopBal > 0 ? '#ef4444' : '#10b981' }}>
                        ₹{totalShopBal.toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
                    </div>
                </div>
            </div>

            {pos.historyLoading ? <div className="lpos-spinner" /> : (
                <>
                    {pos.purchaseHistory.length > 0 && (
                        <div>
                            <div style={{ fontSize: 11, fontWeight: 600, color: '#8b949e', textTransform: 'uppercase', marginBottom: 10, display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                                <span>📜 {isTamil ? 'அனைத்து விற்பனை பில்கள்' : 'All Purchase Bills'} ({pos.purchaseHistory.length})</span>
                                <span style={{ fontSize: 10, textTransform: 'none', color: '#6e7681' }}>{isTamil ? 'புதியது முதல் பழையது வரை' : 'Newest to Oldest'}</span>
                            </div>
                            {pos.purchaseHistory.map((order, oIdx) => {
                                const billNum = getDisplayBillNumber(order, pos.purchaseHistory);
                                const dateStr = order.createdAt
                                    ? new Date(order.createdAt).toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric' }) + ', ' + new Date(order.createdAt).toLocaleTimeString('en-IN', { hour: '2-digit', minute: '2-digit' })
                                    : 'Recent Transaction';
                                const itemsList = order.items || order.orderItems || [];
                                const billTotal = order.total ?? order.grandTotal ?? 0;
                                const payInfo = pos.getOrderPaymentDetails ? pos.getOrderPaymentDetails(order) : { paidAmount: billTotal, balance: 0, paymentMethod: 'Cash', isCredit: false };

                                return (
                                    <div key={order._id || order.id || oIdx} className="lpos-hist-order-card" style={{ marginBottom: 14 }}>
                                        <div className="lpos-hist-card-head">
                                            <div className="lpos-hist-card-left">
                                                <span className="lpos-hist-bill-badge">🧾 {billNum}</span>
                                                <span className="lpos-hist-card-date">📅 {dateStr}</span>
                                            </div>
                                            <div className="lpos-hist-card-total">{currency(billTotal)}</div>
                                        </div>

                                        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', background: '#f8fafc', padding: '6px 10px', borderRadius: 6, fontSize: 11, margin: '6px 0', border: '1px solid #e2e8f0' }}>
                                            <div>
                                                <span>{isTamil ? 'முறை:' : 'Mode:'} <strong>{payInfo.paymentMethod === 'Cash' ? (isTamil ? 'ரொக்கம்' : 'Cash') : payInfo.paymentMethod === 'Credit' ? (isTamil ? 'கடன்' : 'Credit') : payInfo.paymentMethod}</strong></span>
                                                <span style={{ marginLeft: 10, color: '#10b981', fontWeight: 600 }}>{isTamil ? 'செலுத்தியது:' : 'Paid:'} {currency(payInfo.paidAmount)}</span>
                                            </div>
                                            <div style={{ fontWeight: 700, color: payInfo.balance > 0 ? '#ef4444' : '#10b981' }}>
                                                {payInfo.balance > 0 ? `${isTamil ? 'பாக்கி:' : 'Due:'} ${currency(payInfo.balance)}` : (isTamil ? '✓ தீர்க்கப்பட்டது' : '✓ Settled')}
                                            </div>
                                        </div>

                                        <div className="lpos-hist-card-items">
                                            {itemsList.map((it, idx) => {
                                                const isRet = it.itemType === 'RETURN' || it.isReturn || (it.name && it.name.includes('(Return)'));
                                                const isFr = it.itemType === 'FREE' || it.isFree || (it.name && it.name.includes('(Free)'));
                                                const rawName = (it.name || it.itemName || 'Item').replace(' (Return)', '').replace(' (Free)', '');
                                                const cleanName = (isTamil && it.tamilName) ? it.tamilName : rawName;
                                                return (
                                                    <div key={idx} className="lpos-hist-item-row">
                                                        <span className="lpos-hist-item-name">
                                                            {isRet && <span className="lpos-badge-icon return">↩ {isTamil ? 'ரிட்டர்ன்' : 'RET'}</span>}
                                                            {isFr && <span className="lpos-badge-icon free">🎁 {isTamil ? 'இலவசம்' : 'FREE'}</span>}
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
                                                style={{ background: '#0284c7', color: '#fff', border: 'none', padding: '5px 9px', borderRadius: 6, fontSize: 11, cursor: 'pointer', fontWeight: 600 }}
                                                onClick={() => onOpenPdfInvoice && onOpenPdfInvoice(order)}
                                            >
                                                📄 {isTamil ? 'PDF பில்' : 'PDF Bill'}
                                            </button>
                                            <button
                                                className="lpos-mini-share-btn"
                                                style={{ background: '#3b82f6', color: '#fff', border: 'none', padding: '5px 9px', borderRadius: 6, fontSize: 11, cursor: 'pointer', fontWeight: 600 }}
                                                onClick={() => {
                                                    const shopOrders = pos.purchaseHistory || [];
                                                    const extraShopOrders = shopOrders.filter(o => String(o.id || o._id) !== String(order.id || order._id));
                                                    let oldCredit = 0;
                                                    extraShopOrders.forEach(o => {
                                                        const p = pos.getOrderPaymentDetails(o);
                                                        oldCredit += p.balance;
                                                    });
                                                    printBill({ ...order, ...getDeviceTimestampPayload(), oldCredit }, pos.selectedShop);
                                                }}
                                            >
                                                🖨️ {isTamil ? 'பிரிண்ட் பில்' : 'Print Bill'}
                                            </button>
                                            <button
                                                className="lpos-mini-share-btn"
                                                style={{ background: '#f59e0b', color: '#fff', border: 'none', padding: '5px 9px', borderRadius: 6, fontSize: 11, cursor: 'pointer', fontWeight: 600 }}
                                                onClick={() => onEditPayment(order)}
                                            >
                                                ✏️ {isTamil ? 'தொகையை மாற்று' : 'Edit Paid'}
                                            </button>
                                            <button
                                                className="lpos-mini-share-btn"
                                                style={{ background: '#7c3aed', color: '#fff', border: 'none', padding: '5px 9px', borderRadius: 6, fontSize: 11, cursor: 'pointer', fontWeight: 600 }}
                                                onClick={() => {
                                                    pos.startAddonOrder(order, (t) => onSwitchTab && onSwitchTab(t));
                                                }}
                                            >
                                                ➕ {isTamil ? 'அட்-ஆன் ஆர்டர்' : 'Add-On Order'}
                                            </button>
                                            <button
                                                className="lpos-mini-share-btn whatsapp"
                                                onClick={() => shareViaWhatsApp(pos.selectedShop?.phone, order)}
                                            >
                                                📱 {isTamil ? 'வாட்ஸ்அப்' : 'WhatsApp'}
                                            </button>
                                            <button
                                                className="lpos-mini-share-btn sms"
                                                onClick={() => shareViaSMS(pos.selectedShop?.phone, order)}
                                            >
                                                💬 {isTamil ? 'எஸ்எம்எஸ்' : 'SMS'}
                                            </button>
                                        </div>
                                    </div>
                                );
                            })}
                        </div>
                    )}
                    {pos.purchaseHistory.length === 0 && (
                        <div className="lpos-empty-state">{isTamil ? 'இந்த கடைக்கு விற்பனை வரலாறு இல்லை.' : 'No purchase history for this shop.'}</div>
                    )}
                </>
            )}
        </div>
    );
}

// ── Edit Payment / Varavu Modal ─────────────────────────────────────────────
export function EditPaymentModal({ order, pos, onSave, onClose }) {
    const { showTamilName, language } = useLanguage();
    const isTamil = showTamilName || language === 'ta';

    const details = pos.getOrderPaymentDetails ? pos.getOrderPaymentDetails(order) : { total: order.total || 0, paidAmount: order.total || 0, paymentMethod: 'Cash' };
    const total = details.total || (order.total ?? order.grandTotal ?? 0);
    const initialPaid = Number(details.paidAmount) || 0;
    const initialBalance = Math.max(0, total - initialPaid);

    const [mode, setMode] = useState('varavu'); // 'varavu' or 'direct'
    const [varavuAmount, setVaravuAmount] = useState('');
    const [directPaid, setDirectPaid] = useState(initialPaid);
    const [method, setMethod] = useState(details.paymentMethod || 'Cash');

    const varavuVal = Number(varavuAmount) || 0;
    const finalPaid = mode === 'varavu' ? Math.min(total, initialPaid + varavuVal) : (Number(directPaid) || 0);
    const finalBalance = Math.max(0, total - finalPaid);

    return (
        <div className="lpos-modal-backdrop" onClick={e => e.target === e.currentTarget && onClose()}>
            <div className="lpos-modal" style={{ maxWidth: 380, padding: 18 }}>
                <h3 style={{ margin: '0 0 10px 0', fontSize: 16 }}>💰 {isTamil ? 'பில் வரவு / கட்டணம் திருத்துக' : 'Bill Payment / Varavu Settlement'}</h3>

                {/* Mode Selector */}
                <div style={{ display: 'flex', gap: 4, background: '#f1f5f9', padding: 3, borderRadius: 8, marginBottom: 12 }}>
                    <button
                        type="button"
                        onClick={() => setMode('varavu')}
                        style={{ flex: 1, padding: '6px 8px', fontSize: 11, fontWeight: 700, borderRadius: 6, border: 'none', cursor: 'pointer', background: mode === 'varavu' ? '#10b981' : 'transparent', color: mode === 'varavu' ? '#fff' : '#64748b' }}
                    >
                        ➕ {isTamil ? 'வரவு சேர்க்க' : 'Add Varavu'}
                    </button>
                    <button
                        type="button"
                        onClick={() => setMode('direct')}
                        style={{ flex: 1, padding: '6px 8px', fontSize: 11, fontWeight: 700, borderRadius: 6, border: 'none', cursor: 'pointer', background: mode === 'direct' ? '#3b82f6' : 'transparent', color: mode === 'direct' ? '#fff' : '#64748b' }}
                    >
                        ✏️ {isTamil ? 'நேரடியாக திருத்து' : 'Direct Edit'}
                    </button>
                </div>

                {/* Bill Summary Banner */}
                <div style={{ background: '#f8fafc', border: '1px solid #e2e8f0', borderRadius: 8, padding: '8px 10px', marginBottom: 12, fontSize: 12 }}>
                    <div style={{ display: 'flex', justifyContent: 'space-between', marginBottom: 3 }}>
                        <span style={{ color: '#64748b' }}>{isTamil ? 'மொத்த பில் தொகை:' : 'Bill Total:'}</span>
                        <strong style={{ color: '#0f172a' }}>₹{total.toFixed(2)}</strong>
                    </div>
                    <div style={{ display: 'flex', justifyContent: 'space-between', marginBottom: 3 }}>
                        <span style={{ color: '#64748b' }}>{isTamil ? 'ஏற்கனவே செலுத்தியது:' : 'Previously Paid:'}</span>
                        <span style={{ fontWeight: 600, color: '#10b981' }}>₹{initialPaid.toFixed(2)}</span>
                    </div>
                    <div style={{ display: 'flex', justifyContent: 'space-between' }}>
                        <span style={{ color: '#64748b' }}>{isTamil ? 'தற்போதைய பாக்கி:' : 'Current Balance Due:'}</span>
                        <strong style={{ color: initialBalance > 0 ? '#ef4444' : '#10b981' }}>₹{initialBalance.toFixed(2)}</strong>
                    </div>
                </div>

                {/* Mode 1: Varavu (Add Payment) */}
                {mode === 'varavu' ? (
                    <div className="lpos-modal-field" style={{ marginBottom: 12 }}>
                        <label style={{ fontSize: 12, fontWeight: 700, color: '#1e293b', display: 'block', marginBottom: 4 }}>
                            ➕ {isTamil ? 'புதிய வரவு தொகை (+₹)' : 'New Payment Received (+₹)'}
                        </label>
                        <input
                            className="lpos-modal-input"
                            type="number"
                            min="0"
                            max={initialBalance}
                            step="any"
                            placeholder={isTamil ? 'வரவு தொகையை உள்ளிடுக...' : 'Enter amount received...'}
                            value={varavuAmount}
                            onChange={e => setVaravuAmount(e.target.value)}
                            autoFocus
                            style={{ width: '100%', padding: '9px 12px', fontSize: 15, fontWeight: 700, borderRadius: 6, border: '2px solid #10b981', color: '#0f172a', background: '#f0fdf4' }}
                        />

                        {/* Quick Presets */}
                        {initialBalance > 0 && (
                            <div style={{ display: 'flex', gap: 4, flexWrap: 'wrap', marginTop: 6 }}>
                                {[100, 200, 500, 1000].filter(amt => amt <= initialBalance).map(amt => (
                                    <button
                                        key={amt}
                                        type="button"
                                        onClick={() => setVaravuAmount(String(amt))}
                                        style={{ padding: '3px 8px', fontSize: 10, fontWeight: 700, background: '#e2e8f0', border: 'none', borderRadius: 4, cursor: 'pointer', color: '#334155' }}
                                    >
                                        +₹{amt}
                                    </button>
                                ))}
                                <button
                                    type="button"
                                    onClick={() => setVaravuAmount(String(initialBalance))}
                                    style={{ padding: '3px 8px', fontSize: 10, fontWeight: 700, background: 'rgba(16,185,129,0.15)', border: '1px solid #10b981', borderRadius: 4, cursor: 'pointer', color: '#047857' }}
                                >
                                    ⚡ {isTamil ? 'பாக்கி முழுவதும்' : 'Full Pay'}
                                </button>
                            </div>
                        )}
                    </div>
                ) : (
                    /* Mode 2: Direct Edit Total Paid */
                    <div className="lpos-modal-field" style={{ marginBottom: 12 }}>
                        <label style={{ fontSize: 12, fontWeight: 600, color: '#475569', display: 'block', marginBottom: 4 }}>
                            {isTamil ? 'செலுத்திய மொத்த தொகை (₹)' : 'Total Paid Amount (₹)'}
                        </label>
                        <input
                            className="lpos-modal-input"
                            type="number"
                            min="0"
                            max={total}
                            step="any"
                            value={directPaid}
                            onChange={e => setDirectPaid(e.target.value)}
                            style={{ width: '100%', padding: '8px 10px', fontSize: 14, borderRadius: 6, border: '1px solid #cbd5e1' }}
                        />
                    </div>
                )}

                {/* Updated Summary Card */}
                <div className="lpos-modal-field" style={{ marginBottom: 12 }}>
                    <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: 12, marginBottom: 4 }}>
                        <span style={{ color: '#64748b' }}>{isTamil ? 'புதிய செலுத்திய மொத்தம்:' : 'New Total Paid:'}</span>
                        <strong style={{ color: '#10b981' }}>₹{finalPaid.toFixed(2)}</strong>
                    </div>
                    <div style={{ fontSize: 12, fontWeight: 700, color: finalBalance > 0 ? '#ef4444' : '#10b981', padding: '8px 10px', background: finalBalance > 0 ? 'rgba(239,68,68,0.08)' : 'rgba(16,185,129,0.08)', borderRadius: 6, border: finalBalance > 0 ? '1px solid rgba(239,68,68,0.2)' : '1px solid rgba(16,185,129,0.2)', display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                        <span>{isTamil ? 'புதிய மீதி பாக்கி:' : 'New Remaining Balance:'}</span>
                        <span>₹{finalBalance.toFixed(2)} {finalBalance > 0 ? (isTamil ? '(கடனுள்ளது)' : '(Credit)') : (isTamil ? '(தீர்க்கப்பட்டது)' : '(Cleared)')}</span>
                    </div>
                </div>

                {/* Payment Method Selector */}
                <div className="lpos-modal-field" style={{ marginBottom: 16 }}>
                    <label style={{ fontSize: 12, fontWeight: 600, color: '#475569', display: 'block', marginBottom: 6 }}>{isTamil ? 'செலுத்தும் முறை' : 'Payment Method'}</label>
                    <div style={{ display: 'flex', gap: 6 }}>
                        {['Cash', 'UPI', 'Credit', 'Card'].map(m => {
                            const label = m === 'Cash' ? (isTamil ? 'ரொக்கம்' : 'Cash') : m === 'Credit' ? (isTamil ? 'கடன்' : 'Credit') : m === 'Card' ? (isTamil ? 'கார்டு' : 'Card') : 'UPI';
                            return (
                                <button
                                    key={m}
                                    type="button"
                                    className={`lpos-pay-btn ${method === m ? 'active' : ''}`}
                                    style={{ flex: 1, padding: '6px 2px', fontSize: 11, fontWeight: 600, cursor: 'pointer', borderRadius: 6 }}
                                    onClick={() => setMethod(m)}
                                >
                                    {label}
                                </button>
                            );
                        })}
                    </div>
                </div>

                {/* Modal Action Buttons */}
                <div className="lpos-modal-actions" style={{ display: 'flex', gap: 6, justifyContent: 'flex-end', flexWrap: 'wrap' }}>
                    <button className="secondary-btn" onClick={onClose} style={{ padding: '8px 10px', fontSize: 11 }}>{isTamil ? 'ரத்து' : 'Cancel'}</button>
                    <button className="primary-btn" onClick={() => onSave(order.id || order._id, finalPaid, method, false)} style={{ padding: '8px 10px', fontSize: 11, background: '#f59e0b', color: '#fff', border: 'none', borderRadius: 6, fontWeight: 700 }}>{isTamil ? 'கட்டணம் சேமி' : 'Save Payment'}</button>
                    <button className="primary-btn" onClick={() => onSave(order.id || order._id, finalPaid, method, true)} style={{ padding: '8px 10px', fontSize: 11, background: '#10b981', color: '#fff', border: 'none', borderRadius: 6, fontWeight: 700 }}>🖨️ {isTamil ? 'சேமி & பிரிண்ட்' : 'Save & Print'}</button>
                </div>
            </div>
        </div>
    );
}

// ── Add Shop Modal (reusable) ──────────────────────────────────────────────
function AddShopModal({ newShop, setNewShop, onSave, onClose }) {
    const { showTamilName, language } = useLanguage();
    const isTamil = showTamilName || language === 'ta';

    return (
        <div className="lpos-modal-backdrop" onClick={e => e.target === e.currentTarget && onClose()}>
            <div className="lpos-modal">
                <h3>➕ {isTamil ? 'புதிய கடை சேர்' : 'Add New Shop'}</h3>
                {[
                    { label: isTamil ? 'கடை பெயர் *' : 'Shop Name *', key: 'name', placeholder: isTamil ? 'எ.கா. ரவி ஸ்டோர்ஸ்' : 'e.g. Ravi Stores' },
                    { label: isTamil ? 'போன் எண் *' : 'Phone *', key: 'phone', placeholder: '9876543210', type: 'tel' },
                    { label: isTamil ? 'பகுதி / இருப்பிடம்' : 'Area / Location', key: 'area', placeholder: isTamil ? 'எ.கா. அண்ணா நகர்' : 'e.g. Anna Nagar' },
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
                    <button className="secondary-btn" onClick={onClose}>{isTamil ? 'ரத்து' : 'Cancel'}</button>
                    <button className="primary-btn" onClick={onSave}>{isTamil ? 'சேமி' : 'Save Shop'}</button>
                </div>
            </div>
        </div>
    );
}

// ── Main Mobile Component ───────────────────────────────────────────────────
export default function LineMobilePOS() {
    const pos = useLinePOS();
    const { showTamilName, language } = useLanguage();
    const isTamil = showTamilName || language === 'ta';

    const [activeTab, setActiveTab] = useState('shops');
    const [addMode, setAddMode] = useState('SALE'); // 'SALE' | 'RETURN' | 'FREE'
    const [editingOrder, setEditingOrder] = useState(null);
    const [pdfOrder, setPdfOrder] = useState(null);
    const [isOnline, setIsOnline] = useState(navigator.onLine);
    const [showPayPendingModal, setShowPayPendingModal] = useState(false);
    const [pendingPayAmount, setPendingPayAmount] = useState('');
    const [pendingPayMode, setPendingPayMode] = useState('Cash');

    // Automatically switch back to Shops tab & reset addMode to SALE whenever no shop is selected
    useEffect(() => {
        if (!pos.selectedShop) {
            setActiveTab('shops');
            setAddMode('SALE');
        }
    }, [pos.selectedShop]);

    // Network status listener — updates immediately on connect/disconnect
    useEffect(() => {
        const goOnline = () => setIsOnline(true);
        const goOffline = () => setIsOnline(false);
        window.addEventListener('online', goOnline);
        window.addEventListener('offline', goOffline);
        return () => {
            window.removeEventListener('online', goOnline);
            window.removeEventListener('offline', goOffline);
        };
    }, []);

    const handleAddItem = (item) => {
        if (addMode === 'RETURN') {
            pos.addSpecificCartLine(item, 'RETURN');
        } else if (addMode === 'FREE') {
            pos.addSpecificCartLine(item, 'FREE');
        } else {
            pos.addToCart(item);
        }
    };

    const TABS = [
        { id: 'shops', icon: '🏪', label: isTamil ? 'கடைகள்' : 'Shops' },
        { id: 'items', icon: '📦', label: isTamil ? 'பொருட்கள்' : 'Items' },
        { id: 'cart', icon: '🛒', label: isTamil ? 'கூடை' : 'Cart' },
        { id: 'history', icon: '📋', label: isTamil ? 'வரலாறு' : 'History' },
    ];

    return (
        <div className="lpos-mobile-root">
            {/* Top Segmented Navigation Bar with Network Indicator */}
            <div className="lpos-top-nav-segmented">
                {TABS.map(tab => (
                    <button
                        key={tab.id}
                        className={`lpos-top-nav-tab ${activeTab === tab.id ? 'active' : ''}`}
                        onClick={() => setActiveTab(tab.id)}
                    >
                        <span className="nav-icon">{tab.icon}</span>
                        <span className="nav-label">{tab.label}</span>
                        {tab.id === 'cart' && pos.cart.length > 0 && (
                            <span className="lpos-cart-badge">{pos.cart.length}</span>
                        )}
                    </button>
                ))}
            </div>

            {/* Tab content */}
            <div className="lpos-mobile-content">
                {activeTab === 'shops' && <ShopsTab pos={pos} onSelectShop={() => setActiveTab('items')} />}
                {activeTab === 'items' && (
                    <ItemsTab
                        pos={pos}
                        addMode={addMode}
                        setAddMode={setAddMode}
                        onAddItem={handleAddItem}
                        onGoToShops={() => setActiveTab('shops')}
                    />
                )}
                {activeTab === 'cart' && (
                    <CartTab
                        pos={pos}
                        addMode={addMode}
                        setAddMode={setAddMode}
                        onGoToItems={() => setActiveTab('items')}
                        onGoToShops={() => setActiveTab('shops')}
                    />
                )}
                {activeTab === 'history' && <HistoryTab pos={pos} onEditPayment={setEditingOrder} onOpenPdfInvoice={setPdfOrder} onSwitchTab={setActiveTab} />}
            </div>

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
                            printBill({ ...editingOrder, ...getDeviceTimestampPayload(), paidAmount: paidVal, paymentMethod: methodVal, oldCredit }, pos.selectedShop);
                        }
                        setEditingOrder(null);
                    }}
                    onClose={() => setEditingOrder(null)}
                />
            )}

            {/* Add Shop Modal */}
            {showPayPendingModal && (
                <div className="lpos-modal-overlay">
                    <div className="lpos-modal-card" style={{ maxWidth: 380, padding: 18 }}>
                        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 12 }}>
                            <h3 style={{ margin: 0, fontSize: 16, fontWeight: 800, color: '#0f172a' }}>💳 Pay Pending Credit (Varavu)</h3>
                            <button onClick={() => setShowPayPendingModal(false)} style={{ background: 'none', border: 'none', fontSize: 18, cursor: 'pointer', color: '#64748b' }}>✕</button>
                        </div>
                        <div style={{ background: '#f8fafc', padding: 10, borderRadius: 8, marginBottom: 12, border: '1px solid #e2e8f0' }}>
                            <div style={{ fontSize: 13, fontWeight: 700, color: '#1e293b' }}>{pos.selectedShop?.name}</div>
                            <div style={{ fontSize: 12, color: '#ef4444', fontWeight: 700, marginTop: 2 }}>
                                Total Pending Balance: ₹{pos.getShopBalance(pos.selectedShop).toFixed(2)}
                            </div>
                        </div>
                        <div style={{ marginBottom: 12 }}>
                            <label style={{ fontSize: 12, fontWeight: 700, color: '#475569', display: 'block', marginBottom: 4 }}>
                                Amount Received (₹)
                            </label>
                            <input
                                type="number"
                                min="1"
                                step="any"
                                max={pos.getShopBalance(pos.selectedShop)}
                                value={pendingPayAmount}
                                onChange={e => setPendingPayAmount(e.target.value)}
                                placeholder={pos.getShopBalance(pos.selectedShop).toFixed(2)}
                                style={{ width: '100%', padding: '8px 10px', fontSize: 15, fontWeight: 700, borderRadius: 6, border: '1px solid #94a3b8', boxSizing: 'border-box' }}
                            />
                        </div>
                        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(3, 1fr)', gap: 6, marginBottom: 16 }}>
                            {['Cash', 'UPI', 'Card'].map(mode => (
                                <button
                                    key={mode}
                                    type="button"
                                    onClick={() => setPendingPayMode(mode)}
                                    style={{
                                        padding: '8px 4px',
                                        fontSize: 12,
                                        fontWeight: 700,
                                        borderRadius: 6,
                                        border: pendingPayMode === mode ? '2px solid #2563eb' : '1px solid #cbd5e1',
                                        background: pendingPayMode === mode ? '#eff6ff' : '#ffffff',
                                        color: pendingPayMode === mode ? '#1d4ed8' : '#334155',
                                        cursor: 'pointer'
                                    }}
                                >
                                    {mode === 'Cash' ? '💵' : mode === 'UPI' ? '📱' : '🏦'} {mode}
                                </button>
                            ))}
                        </div>
                        <button
                            type="button"
                            onClick={() => {
                                const bal = pos.getShopBalance(pos.selectedShop);
                                const amt = Number(pendingPayAmount) || bal;
                                pos.settleDirectCredit(amt, pendingPayMode);
                                setShowPayPendingModal(false);
                                setPendingPayAmount('');
                            }}
                            style={{
                                width: '100%',
                                padding: '10px',
                                background: '#10b981',
                                color: '#ffffff',
                                border: 'none',
                                borderRadius: 6,
                                fontSize: 14,
                                fontWeight: 800,
                                cursor: 'pointer'
                            }}
                        >
                            ✓ Settle Balance (₹{Number(pendingPayAmount || pos.getShopBalance(pos.selectedShop)).toFixed(2)})
                        </button>
                    </div>
                </div>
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
                        setActiveTab('shops');
                        setAddMode('SALE');
                        if (pos.loadShops) pos.loadShops(true);
                        if (pos.loadInventory) pos.loadInventory(true);
                    }}
                />
            )}

            {/* PDF Invoice Modal */}
            {pdfOrder && (
                <InvoicePdfModal
                    order={pdfOrder}
                    shop={pos.selectedShop}
                    customer={pos.selectedShop}
                    onClose={() => setPdfOrder(null)}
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
