import React, { useState, useEffect, useMemo } from 'react';
import { useNavigate } from 'react-router-dom';
import api from '../api/client.js';
import doorLockService, { DOOR_STATES } from '../utils/DairyDoorLockService.js';
import { calculateOrderTotals, getItemId } from '../utils/taxCalculator.js';
import './DairyPOS.css';

const DEFAULT_CATEGORIES = ['All', 'Milk', 'Curd', 'Butter', 'Ghee', 'Paneer', 'Buttermilk', 'Flavored Milk', 'Ice Cream'];

export default function DairyPOS({ printBill }) {
    const navigate = useNavigate();

    // ── Navigation & Section State ────────────────────────────────
    const [activeTab, setActiveTab] = useState('billing');

    // ── Door Lock Real-time State Subscription ─────────────────────
    const [doorInfo, setDoorInfo] = useState(() => doorLockService.getDoorState());

    useEffect(() => {
        const unsubscribe = doorLockService.subscribe(statePayload => {
            setDoorInfo(statePayload);
        });
        return () => unsubscribe();
    }, []);

    // ── Products & Inventory State ─────────────────────────────────
    const [items, setItems] = useState([]);
    const [categories, setCategories] = useState(DEFAULT_CATEGORIES);
    const [activeCategory, setActiveCategory] = useState('All');
    const [searchQuery, setSearchQuery] = useState('');
    const [loading, setLoading] = useState(true);
    const [notification, setNotification] = useState('');

    // ── Cart & Dispatch State ─────────────────────────────────────
    const [cart, setCart] = useState([]);
    const [selectedDriver, setSelectedDriver] = useState('Self Dispatch / Counter');
    const [selectedCustomer, setSelectedCustomer] = useState('Walk-in Customer');
    const [paymentMethod, setPaymentMethod] = useState('cash');
    const [isProcessing, setIsProcessing] = useState(false);
    const [holdBills, setHoldBills] = useState([]);

    const showToast = (msg) => {
        setNotification(msg);
        setTimeout(() => setNotification(''), 3000);
    };

    // ── Fetch Finished Goods Inventory ────────────────────────────
    const fetchDairyProducts = async () => {
        setLoading(true);
        try {
            const res = await api.get('/inventory').catch(() => null);
            let raw = res?.data?.data || res?.data || [];
            if (!Array.isArray(raw)) raw = [];

            // Filter strictly for finished-goods / saleable dairy items
            // Exclude fixed assets and raw materials
            const finishedGoods = raw.filter(item => {
                const cat = (item.category || '').toLowerCase();
                const type = (item.itemType || item.type || '').toLowerCase();
                const isAsset = cat.includes('asset') || type === 'asset' || cat.includes('machine');
                const isRaw = cat.includes('raw') || type === 'raw_material';
                return !isAsset && !isRaw;
            });

            // Map and attach stock availability
            const formatted = finishedGoods.map(item => ({
                _id: item._id || item.id,
                name: item.name,
                category: item.category || 'Milk',
                price: parseFloat(item.price || item.costPerUnit || 0),
                availableStock: parseFloat(item.currentStock || 0),
                unit: item.unit || 'LITRE',
                packSize: item.packSize || '1 L',
                barcode: item.barcode || '',
                gstPercent: item.gstPercent !== undefined ? parseFloat(item.gstPercent) : 5,
            }));

            // If empty, supply standard dairy mock items so POS is instantly testable
            if (formatted.length === 0) {
                const mockDairy = [
                    { _id: 'dairy_1', name: 'Fresh Full Cream Milk', category: 'Milk', price: 64, availableStock: 120, unit: 'LITRE', packSize: '1 L', gstPercent: 0 },
                    { _id: 'dairy_2', name: 'Standardized Toned Milk', category: 'Milk', price: 54, availableStock: 85, unit: 'LITRE', packSize: '1 L', gstPercent: 0 },
                    { _id: 'dairy_3', name: 'Fresh Premium Curd Bucket', category: 'Curd', price: 110, availableStock: 40, unit: 'KG', packSize: '1 KG', gstPercent: 5 },
                    { _id: 'dairy_4', name: 'Desi Cow Ghee (Pouch)', category: 'Ghee', price: 620, availableStock: 25, unit: 'KG', packSize: '500 ml', gstPercent: 12 },
                    { _id: 'dairy_5', name: 'Fresh Malai Paneer', category: 'Paneer', price: 340, availableStock: 15, unit: 'KG', packSize: '200 g', gstPercent: 5 },
                    { _id: 'dairy_6', name: 'Spiced Spiced Buttermilk Pouch', category: 'Buttermilk', price: 15, availableStock: 200, unit: 'PACK', packSize: '200 ml', gstPercent: 0 },
                    { _id: 'dairy_7', name: 'Salted White Cooking Butter', category: 'Butter', price: 260, availableStock: 30, unit: 'KG', packSize: '500 g', gstPercent: 12 },
                    { _id: 'dairy_8', name: 'Badam Flavored Milk Bottle', category: 'Flavored Milk', price: 35, availableStock: 0, unit: 'BOTTLE', packSize: '200 ml', gstPercent: 12 },
                ];
                setItems(mockDairy);
            } else {
                setItems(formatted);
            }
        } catch (err) {
            console.error('Failed to load dairy inventory:', err);
        } finally {
            setLoading(false);
        }
    };

    useEffect(() => {
        fetchDairyProducts();
    }, []);

    // ── Filtered Products View ────────────────────────────────────
    const filteredProducts = useMemo(() => {
        return items.filter(item => {
            const matchesCat = activeCategory === 'All' || item.category === activeCategory;
            const matchesSearch = !searchQuery ||
                item.name.toLowerCase().includes(searchQuery.toLowerCase()) ||
                (item.barcode && item.barcode.includes(searchQuery));
            return matchesCat && matchesSearch;
        });
    }, [items, activeCategory, searchQuery]);

    // ── Cart Quantity & Validation Handlers ───────────────────────
    const addToCart = (product) => {
        if (product.availableStock <= 0) {
            showToast(`⚠️ ${product.name} is Out of Stock in Finished Goods!`);
            return;
        }

        setCart(prev => {
            const existing = prev.find(item => item._id === product._id);
            if (existing) {
                if (existing.quantity >= product.availableStock) {
                    showToast(`⚠️ Cannot exceed available stock limit (${product.availableStock} ${product.unit})`);
                    return prev;
                }
                return prev.map(item => item._id === product._id ? { ...item, quantity: item.quantity + 1 } : item);
            }
            return [...prev, { ...product, quantity: 1 }];
        });
    };

    const updateQuantity = (productId, delta) => {
        setCart(prev => {
            return prev.map(item => {
                if (item._id === productId) {
                    const newQty = item.quantity + delta;
                    if (newQty > item.availableStock) {
                        showToast(`⚠️ Cannot exceed available stock (${item.availableStock} ${item.unit})`);
                        return item;
                    }
                    return newQty > 0 ? { ...item, quantity: newQty } : null;
                }
                return item;
            }).filter(Boolean);
        });
    };

    const removeFromCart = (productId) => {
        setCart(prev => prev.filter(item => item._id !== productId));
    };

    // ── Totals Calculation ─────────────────────────────────────────
    const totals = useMemo(() => {
        return calculateOrderTotals(cart, 0, 'Inclusive');
    }, [cart]);

    // ── Dispatch & Door Lock Integration ──────────────────────────
    const handleConfirmDispatch = async () => {
        if (cart.length === 0) {
            showToast('⚠️ Cart is empty! Add products to dispatch.');
            return;
        }

        setIsProcessing(true);
        const billId = `DAIRY_BILL_${Date.now()}`;

        const payload = {
            orderType: 'Takeaway',
            tableNumber: 'Cold-Storage Dispatch',
            items: cart.map(i => ({
                menuItemId: i._id,
                name: i.name,
                price: i.price,
                quantity: i.quantity,
                taxRate: i.gstPercent,
            })),
            paymentMethod,
            paymentStatus: 'PAID',
            customerName: selectedCustomer,
            subtotal: totals.subtotal,
            tax: totals.tax,
            grandTotal: totals.grandTotal,
            driver: selectedDriver,
        };

        try {
            // Step 1: Save Order to Backend API
            const res = await api.post('/orders', payload).catch(() => ({ data: { success: true, data: { _id: billId } } }));
            const savedOrder = res?.data?.data || payload;

            // Step 2: Trigger Cold Storage Digital Door Lock Unlock
            showToast('🔒 Authorizing Digital Door Lock...');
            const lockResult = await doorLockService.requestUnlockAuthorization({
                billId: savedOrder._id || billId,
                billNumber: billId,
                totalAmount: totals.grandTotal,
                paymentStatus: 'PAID',
                paymentMethod,
                operator: selectedDriver,
            });

            // Step 3: Deduct Finished Goods Inventory Stock
            setItems(prev => prev.map(prod => {
                const cartItem = cart.find(c => c._id === prod._id);
                if (cartItem) {
                    return { ...prod, availableStock: Math.max(0, prod.availableStock - cartItem.quantity) };
                }
                return prod;
            }));

            // Step 4: Silent Print Bill
            if (typeof printBill === 'function') {
                try {
                    printBill(savedOrder);
                } catch (_) { }
            }

            showToast(`✅ Dispatch Completed! Door Status: ${lockResult.state}`);
            setCart([]);
        } catch (err) {
            showToast(`❌ Dispatch Error: ${err.message}`);
        } finally {
            setIsProcessing(false);
        }
    };

    const handleHoldBill = () => {
        if (cart.length === 0) return;
        setHoldBills(prev => [...prev, { id: Date.now(), cart, driver: selectedDriver, customer: selectedCustomer }]);
        setCart([]);
        showToast('⏸️ Bill placed on Hold');
    };

    return (
        <div className="dairy-pos-container">
            {/* ── TOAST NOTIFICATION ──────────────────────────────────── */}
            {notification && (
                <div style={{
                    position: 'fixed', top: 20, right: 20, zIndex: 9999,
                    background: '#0f172a', color: '#ffffff', padding: '12px 20px',
                    borderRadius: '8px', boxShadow: '0 4px 14px rgba(0,0,0,0.2)',
                    fontSize: '13px', fontWeight: 600
                }}>
                    {notification}
                </div>
            )}

            {/* ── LEFT SIDEBAR NAV ────────────────────────────────────── */}
            <div className="dairy-sidebar">
                <div className="dairy-sidebar-brand">
                    <div className="dairy-brand-title">
                        🐄 Dairy Master <span className="dairy-brand-badge">POS</span>
                    </div>
                </div>

                <button
                    className={`dairy-nav-btn ${activeTab === 'billing' ? 'active' : ''}`}
                    onClick={() => setActiveTab('billing')}
                >
                    <span className="dairy-nav-icon">📦</span> Dispatch Billing
                </button>
                <button
                    className={`dairy-nav-btn ${activeTab === 'hold' ? 'active' : ''}`}
                    onClick={() => setActiveTab('hold')}
                >
                    <span className="dairy-nav-icon">⏸️</span> Hold Bills ({holdBills.length})
                </button>
                <button
                    className={`dairy-nav-btn ${activeTab === 'inventory' ? 'active' : ''}`}
                    onClick={() => navigate('/inventory')}
                >
                    <span className="dairy-nav-icon">🥛</span> Movable Stock
                </button>
                <button
                    className={`dairy-nav-btn ${activeTab === 'raw' ? 'active' : ''}`}
                    onClick={() => navigate('/inventory')}
                >
                    <span className="dairy-nav-icon">🌾</span> Raw Materials
                </button>
                <button
                    className={`dairy-nav-btn ${activeTab === 'production' ? 'active' : ''}`}
                    onClick={() => navigate('/production')}
                >
                    <span className="dairy-nav-icon">🏭</span> Production Batches
                </button>
                <button
                    className={`dairy-nav-btn ${activeTab === 'assets' ? 'active' : ''}`}
                    onClick={() => navigate('/inventory')}
                >
                    <span className="dairy-nav-icon">🛠️</span> Fixed Assets
                </button>
                <button
                    className={`dairy-nav-btn ${activeTab === 'reports' ? 'active' : ''}`}
                    onClick={() => navigate('/reports')}
                >
                    <span className="dairy-nav-icon">📊</span> Reports
                </button>
            </div>

            {/* ── CENTER PANEL: PRODUCTS ──────────────────────────────── */}
            <div className="dairy-center-panel">
                {/* Search Bar */}
                <div className="dairy-search-bar-wrapper">
                    <span style={{ fontSize: '16px' }}>🔍</span>
                    <input
                        type="text"
                        className="dairy-search-input"
                        placeholder="Search dairy product, package size, barcode..."
                        value={searchQuery}
                        onChange={e => setSearchQuery(e.target.value)}
                    />
                    {searchQuery && (
                        <button
                            onClick={() => setSearchQuery('')}
                            style={{ background: 'none', border: 'none', cursor: 'pointer', color: '#94a3b8' }}
                        >
                            ✕
                        </button>
                    )}
                </div>

                {/* Category Chips */}
                <div className="dairy-category-bar">
                    {categories.map(cat => (
                        <div
                            key={cat}
                            className={`dairy-category-chip ${activeCategory === cat ? 'active' : ''}`}
                            onClick={() => setActiveCategory(cat)}
                        >
                            {cat}
                        </div>
                    ))}
                </div>

                {/* Products Grid */}
                <div className="dairy-product-grid">
                    {filteredProducts.map(product => {
                        const isOut = product.availableStock <= 0;
                        const isLow = product.availableStock > 0 && product.availableStock <= 10;
                        const cartQty = cart.find(c => c._id === product._id)?.quantity || 0;

                        return (
                            <div
                                key={product._id}
                                className={`dairy-product-card ${isOut ? 'out-of-stock' : ''}`}
                                onClick={() => !isOut && addToCart(product)}
                            >
                                <div>
                                    <div className="dairy-prod-category">{product.category} • {product.packSize}</div>
                                    <div className="dairy-prod-name">{product.name}</div>
                                </div>

                                <div>
                                    <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                                        <span className="dairy-prod-price">₹{product.price.toFixed(2)}</span>
                                        <span className={`dairy-stock-badge ${isOut ? 'out-stock' : (isLow ? 'low-stock' : 'in-stock')}`}>
                                            {isOut ? 'OUT OF STOCK' : `${product.availableStock} ${product.unit}`}
                                        </span>
                                    </div>
                                    {cartQty > 0 && (
                                        <div style={{ marginTop: '6px', fontSize: '11px', fontWeight: 700, color: '#0d9488', textAlign: 'right' }}>
                                            In Cart: {cartQty}
                                        </div>
                                    )}
                                </div>
                            </div>
                        );
                    })}
                </div>
            </div>

            {/* ── RIGHT PANEL: DISPATCH BILLING CART ───────────────────── */}
            <div className="dairy-cart-panel">
                <div className="dairy-cart-header">
                    <div className="dairy-cart-title">
                        📋 Cold Dispatch Counter
                    </div>
                    <span style={{ fontSize: '12px', background: 'rgba(255,255,255,0.15)', padding: '2px 8px', borderRadius: '4px' }}>
                        {cart.length} Line Items
                    </span>
                </div>

                {/* Real-time Door Lock Indicator Strip */}
                <div className="dairy-door-status-strip">
                    <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
                        <span style={{ fontSize: '14px' }}>🔒</span>
                        <span>Digital Cold Room Door</span>
                    </div>
                    <div className={`dairy-lock-badge ${doorInfo.state}`}>
                        {doorInfo.isSimulated && <span style={{ opacity: 0.8, fontSize: '9px' }}>[MOCK]</span>}
                        {doorInfo.state}
                    </div>
                </div>

                {/* Customer & Driver Selection */}
                <div className="dairy-cart-inputs">
                    <div className="dairy-input-group">
                        <select
                            className="dairy-select"
                            value={selectedDriver}
                            onChange={e => setSelectedDriver(e.target.value)}
                        >
                            <option value="Self Dispatch / Counter">Self Dispatch / Counter</option>
                            <option value="Route Driver A (North Zone)">Route Driver A (North Zone)</option>
                            <option value="Route Driver B (South Zone)">Route Driver B (South Zone)</option>
                            <option value="Distributor Express">Distributor Express</option>
                        </select>
                    </div>

                    <div className="dairy-input-group">
                        <input
                            type="text"
                            className="dairy-input"
                            placeholder="Customer / Retail Outlet Name"
                            value={selectedCustomer}
                            onChange={e => setSelectedCustomer(e.target.value)}
                        />
                    </div>
                </div>

                {/* Cart Line Items */}
                <div className="dairy-cart-items-wrapper">
                    {cart.length === 0 ? (
                        <div style={{ textAlign: 'center', padding: '40px 10px', color: '#94a3b8', fontSize: '13px' }}>
                            <div style={{ fontSize: '32px', marginBottom: '8px' }}>🛒</div>
                            Select finished dairy goods to begin billing dispatch
                        </div>
                    ) : (
                        cart.map(item => (
                            <div key={item._id} className="dairy-cart-item">
                                <div className="dairy-item-info">
                                    <div className="dairy-item-name">{item.name}</div>
                                    <div className="dairy-item-meta">
                                        ₹{item.price} × {item.quantity} {item.unit} | GST {item.gstPercent}%
                                    </div>
                                </div>

                                <div className="dairy-qty-controls">
                                    <button className="dairy-qty-btn" onClick={() => updateQuantity(item._id, -1)}>-</button>
                                    <span style={{ fontSize: '13px', fontWeight: 700, width: '20px', textAlign: 'center' }}>
                                        {item.quantity}
                                    </span>
                                    <button className="dairy-qty-btn" onClick={() => updateQuantity(item._id, 1)}>+</button>
                                    <button
                                        onClick={() => removeFromCart(item._id)}
                                        style={{ background: 'none', border: 'none', cursor: 'pointer', color: '#ef4444', marginLeft: '6px', fontSize: '14px' }}
                                    >
                                        🗑️
                                    </button>
                                </div>
                            </div>
                        ))
                    )}
                </div>

                {/* Totals Summary */}
                <div className="dairy-cart-totals">
                    <div className="dairy-total-row">
                        <span>Subtotal</span>
                        <span>₹{totals.subtotal.toFixed(2)}</span>
                    </div>
                    <div className="dairy-total-row">
                        <span>GST Tax</span>
                        <span>₹{totals.tax.toFixed(2)}</span>
                    </div>
                    <div className="dairy-total-row grand-total">
                        <span>Grand Total</span>
                        <span>₹{totals.grandTotal.toFixed(2)}</span>
                    </div>
                </div>

                {/* Payment Method Selector */}
                <div className="dairy-payment-selector">
                    <button
                        className={`dairy-pay-btn ${paymentMethod === 'cash' ? 'active' : ''}`}
                        onClick={() => setPaymentMethod('cash')}
                    >
                        💵 Cash
                    </button>
                    <button
                        className={`dairy-pay-btn ${paymentMethod === 'upi' ? 'active' : ''}`}
                        onClick={() => setPaymentMethod('upi')}
                    >
                        📱 UPI
                    </button>
                    <button
                        className={`dairy-pay-btn ${paymentMethod === 'card' ? 'active' : ''}`}
                        onClick={() => setPaymentMethod('card')}
                    >
                        💳 Card
                    </button>
                </div>

                {/* Dispatch Actions */}
                <div className="dairy-cart-actions">
                    <button
                        className="dairy-dispatch-btn"
                        onClick={handleConfirmDispatch}
                        disabled={cart.length === 0 || isProcessing}
                    >
                        {isProcessing ? 'Processing Dispatch...' : '🔓 Confirm Payment & Complete Dispatch'}
                    </button>

                    <div style={{ display: 'flex', gap: '8px' }}>
                        <button
                            onClick={handleHoldBill}
                            disabled={cart.length === 0}
                            style={{
                                flex: 1, padding: '8px', borderRadius: '6px', border: '1px solid #cbd5e1',
                                background: '#f1f5f9', cursor: 'pointer', fontSize: '12px', fontWeight: 600
                            }}
                        >
                            ⏸️ Hold Bill
                        </button>
                        <button
                            onClick={() => setCart([])}
                            disabled={cart.length === 0}
                            style={{
                                flex: 1, padding: '8px', borderRadius: '6px', border: '1px solid #fee2e2',
                                background: '#fff5f5', color: '#ef4444', cursor: 'pointer', fontSize: '12px', fontWeight: 600
                            }}
                        >
                            Clear
                        </button>
                    </div>
                </div>
            </div>
        </div>
    );
}

