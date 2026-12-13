import React, { useState, useMemo, useCallback } from 'react'
import { useNavigate } from 'react-router-dom'
import { useBrokerage } from '../context/BrokerageContext.jsx'
import { getBrokerTransactions } from '../utils/brokerageUtils.js'
import './Brokers.css'

const CATEGORIES = [
    'Electrician', 'Plumber', 'Contractor', 'Technician',
    'Sales Agent', 'Commission Agent', 'Referral Partner',
    'Architect', 'Interior Designer', 'Doctor',
    'Medical Representative', 'Mechanic', 'Other'
]

const EMPTY_FORM = {
    name: '', mobile: '', address: '', category: '',
    commissionType: 'points', commissionBase: 1000, commissionRate: 10, status: 'active', notes: ''
}

const REDEMPTION_METHODS = ['Cash Payment', 'Bank Transfer', 'Store Credit', 'Gift', 'Discount', 'Manual Settlement']

function fmt(n) { return (n || 0).toLocaleString('en-IN') }
function fmtCurr(n) { return `₹${(n || 0).toLocaleString('en-IN', { minimumFractionDigits: 0 })}` }

// Helper for formatting commission rule descriptions
function formatCommissionRule(b) {
    if (!b) return '-'
    if (b.commissionType === 'percentage') {
        return `${b.commissionRate || 0}% commission`
    }
    if (b.commissionType === 'fixed') {
        const base = b.commissionBase || 1000
        const cut = b.commissionRate || 0
        return `₹${cut} cut per ₹${base.toLocaleString('en-IN')} bill`
    }
    return `${b.commissionRate || 0} pts per ₹1,000`
}

// ── Add / Edit Broker Modal ───────────────────────────────────────────────────
function BrokerFormModal({ broker, onClose, onSave }) {
    const [form, setForm] = useState(broker ? { commissionBase: 1000, ...broker } : { ...EMPTY_FORM })
    const [saving, setSaving] = useState(false)

    // Category helper: determine if category is standard or custom ("Other")
    const STANDARD_CATS = CATEGORIES.filter(c => c !== 'Other')
    const isCustomCategory = useMemo(() => {
        if (!form.category) return false
        return !STANDARD_CATS.includes(form.category)
    }, [form.category, STANDARD_CATS])

    const set = (k, v) => setForm(p => ({ ...p, [k]: v }))

    const handleCategorySelectChange = (e) => {
        const val = e.target.value
        if (val === 'Other') {
            set('category', 'Other')
        } else {
            set('category', val)
        }
    }

    const handleSubmit = async (e) => {
        e.preventDefault()
        if (!form.name.trim() || !form.mobile.trim()) return
        setSaving(true)
        try { await onSave(form) } finally { setSaving(false) }
    }

    const isEdit = !!broker

    // Proportional preview calculation values
    const currentBase = parseFloat(form.commissionBase) || 1000
    const currentCut = parseFloat(form.commissionRate) || 0
    const sampleHalfBill = Math.round((currentBase / 2))
    const sampleHalfCut = Math.round((sampleHalfBill / currentBase) * currentCut)

    return (
        <div className="broker-modal-overlay" onClick={e => e.target === e.currentTarget && onClose()}>
            <div className="broker-modal wider-modal">
                <div className="broker-modal-header compact">
                    <div className="broker-modal-title">
                        <span className="modal-tag">REFERRAL PARTNER MANAGEMENT</span>
                        <h3>{isEdit ? '✏️ Edit Partner Profile' : '🤝 Register New Referral Partner'}</h3>
                        <p>{isEdit ? `Modifying profile and commission settings for ${broker.name}` : 'Configure partner details, profession category, and referral commission rules'}</p>
                    </div>
                    <button className="broker-modal-close" onClick={onClose} title="Close">✕</button>
                </div>
                <div className="broker-modal-body compact-body">
                    <form id="broker-form" onSubmit={handleSubmit}>
                        <div className="modal-two-columns">
                            {/* Left Column: Basic Information */}
                            <div className="modal-column-panel">
                                <div className="column-panel-header">
                                    <span>👤</span> Basic Information
                                </div>
                                <div className="panel-form-stack">
                                    <div className="broker-form-group">
                                        <label className="broker-form-label">Full Name *</label>
                                        <div className="input-with-icon">
                                            <span className="input-icon">👤</span>
                                            <input
                                                className="broker-form-input compact"
                                                value={form.name}
                                                onChange={e => set('name', e.target.value)}
                                                required
                                                placeholder="e.g. Kumar Electrician"
                                            />
                                        </div>
                                    </div>
                                    <div className="broker-form-group">
                                        <label className="broker-form-label">Mobile / WhatsApp *</label>
                                        <div className="input-with-icon">
                                            <span className="input-icon">📞</span>
                                            <input
                                                className="broker-form-input compact"
                                                type="tel"
                                                value={form.mobile}
                                                onChange={e => set('mobile', e.target.value)}
                                                required
                                                placeholder="e.g. 9876543210"
                                            />
                                        </div>
                                    </div>
                                    <div className="broker-form-group">
                                        <label className="broker-form-label">Category / Profession</label>
                                        <div className="input-with-icon">
                                            <span className="input-icon">💼</span>
                                            <select
                                                className="broker-form-select compact"
                                                value={isCustomCategory ? 'Other' : (form.category || '')}
                                                onChange={handleCategorySelectChange}
                                            >
                                                <option value="">Select profession...</option>
                                                {CATEGORIES.map(c => <option key={c} value={c}>{c}</option>)}
                                            </select>
                                        </div>
                                    </div>

                                    {/* Custom Profession Input (appears when Other is selected) */}
                                    {isCustomCategory && (
                                        <div className="broker-form-group" style={{ marginTop: '4px' }}>
                                            <label className="broker-form-label">Specify Profession / Category *</label>
                                            <div className="input-with-icon">
                                                <span className="input-icon">✏️</span>
                                                <input
                                                    className="broker-form-input compact"
                                                    value={form.category === 'Other' ? '' : form.category}
                                                    onChange={e => set('category', e.target.value || 'Other')}
                                                    placeholder="Type custom profession (e.g. Carpenter, Painter)..."
                                                    required
                                                />
                                            </div>
                                        </div>
                                    )}

                                    <div className="broker-form-group">
                                        <label className="broker-form-label">Account Status</label>
                                        <div className="input-with-icon">
                                            <span className="input-icon">⚡</span>
                                            <select className="broker-form-select compact" value={form.status} onChange={e => set('status', e.target.value)}>
                                                <option value="active">🟢 Active</option>
                                                <option value="inactive">🔴 Inactive / Suspended</option>
                                            </select>
                                        </div>
                                    </div>
                                </div>
                            </div>

                            {/* Right Column: Commission & Referral Rules */}
                            <div className="modal-column-panel">
                                <div className="column-panel-header">
                                    <span>⚙️</span> Commission & Referral Rules
                                </div>
                                <div className="panel-form-stack">
                                    <div className="broker-form-group">
                                        <label className="broker-form-label">Commission Method</label>
                                        <select className="broker-form-select compact" value={form.commissionType} onChange={e => set('commissionType', e.target.value)}>
                                            <option value="fixed">Fixed Cash Cut (Proportional ₹)</option>
                                            <option value="percentage">Percentage Split (%)</option>
                                            <option value="points">Reward Points (pts per ₹ spent)</option>
                                        </select>
                                    </div>

                                    {form.commissionType === 'fixed' ? (
                                        <div className="form-row-duo">
                                            <div className="broker-form-group flex-1">
                                                <label className="broker-form-label">Bill Base Amount (₹) *</label>
                                                <input
                                                    className="broker-form-input compact"
                                                    type="number"
                                                    min="1"
                                                    value={form.commissionBase || 1000}
                                                    onChange={e => set('commissionBase', parseFloat(e.target.value) || 1000)}
                                                    placeholder="e.g. 1000"
                                                />
                                            </div>
                                            <div className="broker-form-group flex-1">
                                                <label className="broker-form-label">Partner Cut Fee (₹) *</label>
                                                <input
                                                    className="broker-form-input compact"
                                                    type="number"
                                                    min="0"
                                                    step="any"
                                                    value={form.commissionRate}
                                                    onChange={e => set('commissionRate', parseFloat(e.target.value) || 0)}
                                                    placeholder="e.g. 100"
                                                />
                                            </div>
                                        </div>
                                    ) : (
                                        <div className="broker-form-group">
                                            <label className="broker-form-label">
                                                {form.commissionType === 'percentage' ? 'Commission Rate (%)' : 'Points Rate (pts per ₹1000)'}
                                            </label>
                                            <input
                                                className="broker-form-input compact"
                                                type="number"
                                                min="0"
                                                step="any"
                                                value={form.commissionRate}
                                                onChange={e => set('commissionRate', parseFloat(e.target.value) || 0)}
                                            />
                                        </div>
                                    )}

                                    {/* Live Calculation Preview Banner */}
                                    <div className="comm-preview-box">
                                        <span className="preview-icon">💡</span>
                                        <span className="preview-text">
                                            {form.commissionType === 'fixed' ? (
                                                <>Calculation: <strong>₹{currentCut}</strong> cut per <strong>₹{currentBase.toLocaleString('en-IN')}</strong> bill (e.g. ₹{sampleHalfCut} cut on a ₹{sampleHalfBill.toLocaleString('en-IN')} bill)</>
                                            ) : form.commissionType === 'percentage' ? (
                                                <>Calculation: <strong>{currentCut}%</strong> of net bill total (e.g. ₹{currentCut * 10} commission on a ₹1,000 bill)</>
                                            ) : (
                                                <>Calculation: <strong>{currentCut} points</strong> for every ₹1,000 customer bill</>
                                            )}
                                        </span>
                                    </div>

                                    <div className="broker-form-group">
                                        <label className="broker-form-label">Address / Area</label>
                                        <div className="input-with-icon">
                                            <span className="input-icon">📍</span>
                                            <input
                                                className="broker-form-input compact"
                                                value={form.address}
                                                onChange={e => set('address', e.target.value)}
                                                placeholder="City or shop address"
                                            />
                                        </div>
                                    </div>
                                    <div className="broker-form-group">
                                        <label className="broker-form-label">Notes & Remarks</label>
                                        <textarea
                                            className="broker-form-textarea compact"
                                            value={form.notes}
                                            onChange={e => set('notes', e.target.value)}
                                            placeholder="Special remarks or payment terms..."
                                        />
                                    </div>

                                    {/* Direct Point Balance Editing (Admin) */}
                                    {isEdit && (
                                        <div style={{ marginTop: '10px', paddingTop: '10px', borderTop: '1px dashed var(--border)' }}>
                                            <div style={{ fontSize: '11px', fontWeight: '800', color: 'var(--accent, #6366f1)', marginBottom: '8px' }}>
                                                ⚖️ DIRECT POINT BALANCE EDITING (ADMIN)
                                            </div>
                                            <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '8px' }}>
                                                <div className="broker-form-group">
                                                    <label className="broker-form-label">Available Points Balance</label>
                                                    <input
                                                        className="broker-form-input compact"
                                                        type="number"
                                                        min="0"
                                                        value={form.availablePoints ?? 0}
                                                        onChange={e => set('availablePoints', parseInt(e.target.value) || 0)}
                                                    />
                                                </div>
                                                <div className="broker-form-group">
                                                    <label className="broker-form-label">Total Points Earned <span style={{ fontSize: '9px', color: '#94a3b8' }}>(Read-Only)</span></label>
                                                    <input
                                                        className="broker-form-input compact"
                                                        type="number"
                                                        min="0"
                                                        value={form.totalPoints ?? 0}
                                                        disabled
                                                        readOnly
                                                        title="Total points earned is read-only and recorded automatically from rewards"
                                                        style={{ background: '#f1f5f9', color: '#64748b', cursor: 'not-allowed', borderColor: '#cbd5e1' }}
                                                    />
                                                </div>
                                            </div>
                                        </div>
                                    )}
                                </div>
                            </div>
                        </div>
                    </form>
                </div>
                <div className="broker-modal-footer compact-footer">
                    <button className="btn-broker-cancel compact" onClick={onClose}>Cancel</button>
                    <button className="btn-broker-save compact" type="submit" form="broker-form" disabled={saving}>
                        {saving ? 'Saving...' : (isEdit ? '✓ Update Partner Profile' : '➕ Register Partner')}
                    </button>
                </div>
            </div>
        </div>
    )
}

// ── Settle Dealer Points & Commission Modal ──────────────────────────────────────
function SettleDealerModal({ broker, onClose, onSettle }) {
    const [points, setPoints] = useState(broker.availablePoints ? String(broker.availablePoints) : '0')
    const [method, setMethod] = useState('Cash Payment')
    const [notes, setNotes] = useState('')
    const [saving, setSaving] = useState(false)

    const handleSubmit = async (e) => {
        e.preventDefault()
        const pts = parseInt(points)
        if (!pts || pts <= 0 || pts > broker.availablePoints) return
        setSaving(true)
        try {
            await onSettle({ points: pts, method, notes: notes ? notes : `Dealer settlement payout of ${pts} points to ${broker.name}` })
        } finally {
            setSaving(false)
        }
    }

    const currentPts = parseInt(points) || 0
    const remainingPts = Math.max(0, broker.availablePoints - currentPts)

    return (
        <div className="broker-modal-overlay" onClick={e => e.target === e.currentTarget && onClose()}>
            <div className="broker-modal wider-settle-modal">
                {/* Executive Header */}
                <div className="broker-modal-header settle-header">
                    <div className="settle-header-left">
                        <div className="settle-badge">DEALER SETTLEMENT PAYOUT WORKSTATION</div>
                        <h3>💵 Settle Points & Payout to {broker.name}</h3>
                        <p>{broker.category || 'Dealer Partner'} • {broker.mobile || 'No Mobile'} — Available Balance: <strong>{fmt(broker.availablePoints)} pts</strong></p>
                    </div>
                    <button className="broker-modal-close" onClick={onClose} title="Close">✕</button>
                </div>

                <div className="broker-modal-body compact-body">
                    <form id="settle-dealer-form" onSubmit={handleSubmit}>
                        <div className="modal-two-columns">
                            {/* Left Column: Payout Metrics & Live Balance */}
                            <div className="modal-column-panel summary-panel">
                                <div className="column-panel-header">
                                    <span>📊</span> Settlement Overview
                                </div>
                                <div className="panel-form-stack">
                                    <div className="payout-stat-card primary">
                                        <div className="payout-stat-label">TOTAL AVAILABLE BALANCE</div>
                                        <div className="payout-stat-value">{fmt(broker.availablePoints)} <span className="stat-unit">pts</span></div>
                                        <div className="payout-stat-sub">Equivalent Value: <strong>₹{fmt(broker.availablePoints)}</strong></div>
                                    </div>

                                    <div className="payout-stat-card info">
                                        <div className="payout-stat-label">PAYOUT AMOUNT BEING SETTLED</div>
                                        <div className="payout-stat-value green">₹{fmt(currentPts)} <span className="stat-unit">({fmt(currentPts)} pts)</span></div>
                                        <div className="payout-stat-sub">Paid out to <strong>{broker.name}</strong></div>
                                    </div>

                                    <div className="payout-stat-card neutral">
                                        <div className="payout-stat-label">REMAINING BALANCE AFTER SETTLEMENT</div>
                                        <div className="payout-stat-value">{fmt(remainingPts)} <span className="stat-unit">pts</span></div>
                                        <div className="payout-stat-sub">Will remain in partner account</div>
                                    </div>
                                </div>
                            </div>

                            {/* Right Column: Settlement Form Fields */}
                            <div className="modal-column-panel">
                                <div className="column-panel-header">
                                    <span>⚙️</span> Payment & Audit Details
                                </div>
                                <div className="panel-form-stack">
                                    <div className="broker-form-group">
                                        <div className="label-with-quick-btns">
                                            <label className="broker-form-label">Points / Amount to Settle (₹) *</label>
                                            <div className="quick-fill-btns">
                                                <button type="button" className="quick-fill-btn" onClick={() => setPoints(String(broker.availablePoints))}>Full (100%)</button>
                                                <button type="button" className="quick-fill-btn" onClick={() => setPoints(String(Math.floor(broker.availablePoints / 2)))}>Half (50%)</button>
                                            </div>
                                        </div>
                                        <div className="input-with-icon">
                                            <span className="input-icon">💵</span>
                                            <input
                                                className="broker-form-input compact font-bold"
                                                type="number"
                                                min="1"
                                                max={broker.availablePoints}
                                                value={points}
                                                onChange={e => setPoints(e.target.value)}
                                                required
                                                placeholder="Enter amount..."
                                            />
                                        </div>
                                    </div>

                                    <div className="broker-form-group">
                                        <label className="broker-form-label">Payment Method</label>
                                        <div className="input-with-icon">
                                            <span className="input-icon">💳</span>
                                            <select className="broker-form-select compact" value={method} onChange={e => setMethod(e.target.value)}>
                                                {REDEMPTION_METHODS.map(m => <option key={m} value={m}>{m}</option>)}
                                            </select>
                                        </div>
                                    </div>

                                    <div className="broker-form-group">
                                        <label className="broker-form-label">Settlement Remarks / Notes</label>
                                        <textarea
                                            className="broker-form-textarea compact"
                                            style={{ minHeight: 75 }}
                                            value={notes}
                                            onChange={e => setNotes(e.target.value)}
                                            placeholder="e.g. Dealer payout settled in cash by shop owner"
                                        />
                                    </div>
                                </div>
                            </div>
                        </div>
                    </form>
                </div>

                <div className="broker-modal-footer settle-footer">
                    <div className="audit-note">
                        🔒 Transaction will be auto-recorded in partner ledger
                    </div>
                    <div className="footer-actions">
                        <button className="btn-broker-cancel" onClick={onClose}>Cancel</button>
                        <button
                            className="btn-primary-action green-btn"
                            type="submit"
                            form="settle-dealer-form"
                            disabled={saving || !currentPts || currentPts > broker.availablePoints}
                        >
                            {saving ? 'Processing...' : `💵 Confirm Settlement (₹${fmt(currentPts)})`}
                        </button>
                    </div>
                </div>
            </div>
        </div>
    )
}

// ── Redeem Points Modal ────────────────────────────────────────────────────────
function RedeemModal({ broker, onClose, onRedeem }) {
    const [points, setPoints] = useState('')
    const [method, setMethod] = useState('Cash Payment')
    const [notes, setNotes] = useState('')
    const [saving, setSaving] = useState(false)

    const handleSubmit = async (e) => {
        e.preventDefault()
        const pts = parseInt(points)
        if (!pts || pts <= 0 || pts > broker.availablePoints) return
        setSaving(true)
        try { await onRedeem({ points: pts, method, notes }) } finally { setSaving(false) }
    }

    return (
        <div className="broker-modal-overlay" onClick={e => e.target === e.currentTarget && onClose()}>
            <div className="broker-modal" style={{ maxWidth: 420 }}>
                <div className="broker-modal-header">
                    <div className="broker-modal-title">
                        <h3>💰 Redeem Points</h3>
                        <p>{broker.name} — Available: {fmt(broker.availablePoints)} pts</p>
                    </div>
                    <button className="broker-modal-close" onClick={onClose}>✕</button>
                </div>
                <div className="broker-modal-body">
                    <form id="redeem-form" onSubmit={handleSubmit}>
                        <div className="broker-form-group" style={{ marginBottom: 16 }}>
                            <label className="broker-form-label">Points to Redeem</label>
                            <input className="broker-form-input" type="number" min="1" max={broker.availablePoints} value={points} onChange={e => setPoints(e.target.value)} required placeholder={`Max: ${fmt(broker.availablePoints)}`} />
                        </div>
                        <div className="broker-form-group" style={{ marginBottom: 16 }}>
                            <label className="broker-form-label">Redemption Method</label>
                            <select className="broker-form-select" value={method} onChange={e => setMethod(e.target.value)}>
                                {REDEMPTION_METHODS.map(m => <option key={m} value={m}>{m}</option>)}
                            </select>
                        </div>
                        <div className="broker-form-group">
                            <label className="broker-form-label">Notes</label>
                            <textarea className="broker-form-textarea" style={{ minHeight: 60 }} value={notes} onChange={e => setNotes(e.target.value)} placeholder="Optional notes..." />
                        </div>
                    </form>
                </div>
                <div className="broker-modal-footer">
                    <button className="btn-broker-cancel" onClick={onClose}>Cancel</button>
                    <button className="btn-broker-save" type="submit" form="redeem-form" disabled={saving || !points || parseInt(points) > broker.availablePoints}>
                        {saving ? '...' : 'Redeem'}
                    </button>
                </div>
            </div>
        </div>
    )
}

// ── Adjust Points Modal ───────────────────────────────────────────────────────
function AdjustModal({ broker, onClose, onAdjust }) {
    const [adjustType, setAdjustType] = useState('add')
    const [points, setPoints] = useState('')
    const [reason, setReason] = useState('')
    const [saving, setSaving] = useState(false)
    const currentUser = useMemo(() => { try { return JSON.parse(localStorage.getItem('km_user') || '{}') } catch { return {} } }, [])

    const handleSubmit = async (e) => {
        e.preventDefault()
        if (!points || !reason) return
        setSaving(true)
        try { await onAdjust({ adjustmentType: adjustType, points: parseInt(points), reason, adjustedBy: currentUser.name || 'Admin' }) } finally { setSaving(false) }
    }

    return (
        <div className="broker-modal-overlay" onClick={e => e.target === e.currentTarget && onClose()}>
            <div className="broker-modal" style={{ maxWidth: 420 }}>
                <div className="broker-modal-header">
                    <div className="broker-modal-title">
                        <h3>⚖️ Adjust Points</h3>
                        <p>{broker.name} — Current: {fmt(broker.availablePoints)} pts</p>
                    </div>
                    <button className="broker-modal-close" onClick={onClose}>✕</button>
                </div>
                <div className="broker-modal-body">
                    <form id="adjust-form" onSubmit={handleSubmit}>
                        <div className="broker-form-group" style={{ marginBottom: 16 }}>
                            <label className="broker-form-label">Adjustment Type</label>
                            <select className="broker-form-select" value={adjustType} onChange={e => setAdjustType(e.target.value)}>
                                <option value="add">➕ Add Points</option>
                                <option value="deduct">➖ Deduct Points</option>
                            </select>
                        </div>
                        <div className="broker-form-group" style={{ marginBottom: 16 }}>
                            <label className="broker-form-label">Points</label>
                            <input className="broker-form-input" type="number" min="1" value={points} onChange={e => setPoints(e.target.value)} required placeholder="Enter points amount" />
                        </div>
                        <div className="broker-form-group">
                            <label className="broker-form-label">Reason *</label>
                            <textarea className="broker-form-textarea" style={{ minHeight: 60 }} value={reason} onChange={e => setReason(e.target.value)} required placeholder="e.g. Manual bonus, correction..." />
                        </div>
                    </form>
                </div>
                <div className="broker-modal-footer">
                    <button className="btn-broker-cancel" onClick={onClose}>Cancel</button>
                    <button className="btn-broker-save" type="submit" form="adjust-form" disabled={saving || !points || !reason}>
                        {saving ? '...' : 'Save Adjustment'}
                    </button>
                </div>
            </div>
        </div>
    )
}

// ── Broker Detail Modal ───────────────────────────────────────────────────────
function BrokerDetailModal({ broker, onClose, onEdit, onRedeem, onAdjust, onSettle }) {
    const [detailTab, setDetailTab] = useState('overview')
    const transactions = useMemo(() => getBrokerTransactions(broker.id), [broker.id])

    const filteredTxns = useMemo(() => {
        return transactions.slice(0, 50) // latest 50
    }, [transactions])

    const txnBadgeClass = (type) => {
        if (type === 'earned') return 'earned'
        if (type === 'redeemed') return 'redeemed'
        if (type === 'adjusted') return 'adjusted'
        if (type === 'reversed') return 'reversed'
        return ''
    }

    const getAvatarColors = (name) => {
        const palette = [
            'linear-gradient(135deg, #6366f1, #8b5cf6)',
            'linear-gradient(135deg, #3b82f6, #1d4ed8)',
            'linear-gradient(135deg, #10b981, #047857)',
            'linear-gradient(135deg, #f59e0b, #d97706)',
            'linear-gradient(135deg, #ec4899, #be185d)'
        ]
        return palette[(name || 'A').charCodeAt(0) % palette.length]
    }

    return (
        <div className="broker-modal-overlay" onClick={e => e.target === e.currentTarget && onClose()}>
            <div className="broker-modal broker-modal-wide">
                <div className="broker-modal-header" style={{ padding: '20px 24px' }}>
                    <div style={{ display: 'flex', alignItems: 'center', gap: '14px' }}>
                        <div style={{
                            width: '46px',
                            height: '46px',
                            borderRadius: '14px',
                            background: getAvatarColors(broker.name),
                            color: '#ffffff',
                            fontWeight: '800',
                            fontSize: '1.2rem',
                            display: 'flex',
                            alignItems: 'center',
                            justifyContent: 'center',
                            boxShadow: '0 4px 12px rgba(0,0,0,0.15)'
                        }}>
                            {(broker.name || 'P').charAt(0).toUpperCase()}
                        </div>
                        <div className="broker-modal-title">
                            <span className="modal-tag">PARTNER OVERVIEW</span>
                            <h3 style={{ fontSize: '1.3rem', display: 'flex', alignItems: 'center', gap: '8px' }}>
                                {broker.name}
                                <span className={`status-pill ${broker.status === 'active' ? 'active' : 'inactive'}`} style={{ fontSize: '10px', padding: '2px 8px' }}>
                                    {broker.status?.toUpperCase() || 'ACTIVE'}
                                </span>
                            </h3>
                            <p style={{ display: 'flex', alignItems: 'center', gap: '8px', opacity: 0.9 }}>
                                <span>🏷️ {broker.category || 'Broker'}</span>
                                <span>•</span>
                                <span>📞 {broker.mobile}</span>
                            </p>
                        </div>
                    </div>
                    <button className="broker-modal-close" onClick={onClose}>✕</button>
                </div>

                <div className="broker-modal-body">
                    <div className="broker-detail-tabs">
                        {['overview', 'history'].map(tab => (
                            <button key={tab} className={`broker-detail-tab ${detailTab === tab ? 'active' : ''}`} onClick={() => setDetailTab(tab)}>
                                {tab === 'overview' ? '📊 Overview & Profile' : `📋 Ledger History (${transactions.length})`}
                            </button>
                        ))}
                    </div>

                    {detailTab === 'overview' && (
                        <>
                            {/* 4-Card Responsive Stats Grid */}
                            <div className="broker-profile-grid">
                                <div className="broker-profile-stat">
                                    <div className="broker-profile-stat-label">Total Points Earned</div>
                                    <div className="broker-profile-stat-value pts">{fmt(broker.totalPoints)}</div>
                                </div>
                                <div className="broker-profile-stat" style={{ background: 'rgba(16,185,129,0.05)', borderColor: 'rgba(16,185,129,0.3)' }}>
                                    <div className="broker-profile-stat-label" style={{ color: '#059669' }}>Available Balance</div>
                                    <div className="broker-profile-stat-value avail">{fmt(broker.availablePoints)}</div>
                                </div>
                                <div className="broker-profile-stat">
                                    <div className="broker-profile-stat-label">Points Redeemed</div>
                                    <div className="broker-profile-stat-value redeemed">{fmt(broker.redeemedPoints)}</div>
                                </div>
                                <div className="broker-profile-stat">
                                    <div className="broker-profile-stat-label">Business Generated</div>
                                    <div className="broker-profile-stat-value biz">{fmtCurr(broker.totalBusinessGenerated)}</div>
                                </div>
                            </div>

                            {/* Partner Info Details Box */}
                            <div className="broker-info-card">
                                <div className="broker-info-header">
                                    <span>👤</span>
                                    <span>Partner Profile Details</span>
                                </div>
                                <div className="broker-info-details-grid">
                                    <div className="broker-info-item">
                                        <span className="broker-info-item-label">Category</span>
                                        <span className="broker-info-item-val">{broker.category || '—'}</span>
                                    </div>
                                    <div className="broker-info-item">
                                        <span className="broker-info-item-label">Mobile Number</span>
                                        <span className="broker-info-item-val" style={{ fontFamily: 'monospace' }}>{broker.mobile || '—'}</span>
                                    </div>
                                    <div className="broker-info-item">
                                        <span className="broker-info-item-label">Commission Method</span>
                                        <span className="broker-info-item-val" style={{ textTransform: 'capitalize' }}>{broker.commissionType || 'points'}</span>
                                    </div>
                                    <div className="broker-info-item">
                                        <span className="broker-info-item-label">Commission Rate</span>
                                        <span className="broker-info-item-val">
                                            {broker.commissionType === 'percentage' ? `${broker.commissionRate}%` : broker.commissionType === 'fixed' ? `₹${broker.commissionRate}` : `${broker.commissionRate} pts/₹1000`}
                                        </span>
                                    </div>
                                    <div className="broker-info-item">
                                        <span className="broker-info-item-label">Address</span>
                                        <span className="broker-info-item-val">{broker.address || '—'}</span>
                                    </div>
                                    <div className="broker-info-item">
                                        <span className="broker-info-item-label">Account Status</span>
                                        <span className="broker-info-item-val" style={{ color: broker.status === 'active' ? '#16a34a' : '#dc2626' }}>
                                            ● {broker.status?.toUpperCase() || 'ACTIVE'}
                                        </span>
                                    </div>
                                </div>
                                {broker.notes && (
                                    <div className="broker-notes-box">
                                        <strong>Notes:</strong> {broker.notes}
                                    </div>
                                )}
                            </div>

                            {/* Action Buttons Toolbar */}
                            <div className="broker-detail-actions">
                                <button className="bk-btn bk-btn-settle" onClick={() => onSettle(broker)} disabled={broker.availablePoints <= 0}>
                                    <span>💵</span> Settle Dealer Points
                                </button>
                                <button className="bk-btn bk-btn-edit" onClick={() => onEdit(broker)}>
                                    <span>✏️</span> Edit Profile
                                </button>
                                <button className="bk-btn bk-btn-redeem" onClick={() => onRedeem(broker)} disabled={broker.availablePoints <= 0}>
                                    <span>💰</span> Redeem
                                </button>
                                <button className="bk-btn bk-btn-adjust" onClick={() => onAdjust(broker)}>
                                    <span>⚖️</span> Adjust
                                </button>
                            </div>
                        </>
                    )}

                    {detailTab === 'history' && (
                        <>
                            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 12 }}>
                                <p className="broker-section-title" style={{ margin: 0 }}>Transaction Ledger ({transactions.length} records)</p>
                            </div>
                            {filteredTxns.length === 0 ? (
                                <div className="broker-empty-state" style={{ padding: 40 }}>
                                    <div className="empty-icon-wrap" style={{ fontSize: '2.5rem' }}>📋</div>
                                    <h3>No Transactions Found</h3>
                                    <p>No transaction history has been recorded for this partner yet.</p>
                                </div>
                            ) : (
                                <div style={{ overflowX: 'auto', borderRadius: 12, border: '1px solid #e2e8f0' }}>
                                    <table className="broker-txn-table">
                                        <thead>
                                            <tr>
                                                <th>Date</th>
                                                <th>Customer</th>
                                                <th>Invoice</th>
                                                <th>Bill Amt</th>
                                                <th>Points</th>
                                                <th>Type</th>
                                                <th>Notes</th>
                                            </tr>
                                        </thead>
                                        <tbody>
                                            {filteredTxns.map(t => (
                                                <tr key={t.id}>
                                                    <td style={{ whiteSpace: 'nowrap', fontWeight: 600 }}>{new Date(t.createdAt).toLocaleDateString('en-IN', { day: '2-digit', month: 'short', year: '2-digit' })}</td>
                                                    <td>{t.customerName || '—'}</td>
                                                    <td style={{ fontFamily: 'monospace', color: '#4f46e5', fontWeight: 600 }}>{t.invoiceNumber || '—'}</td>
                                                    <td style={{ fontWeight: 600 }}>{t.billAmount ? fmtCurr(t.billAmount) : '—'}</td>
                                                    <td style={{ fontWeight: 'bold', color: t.points >= 0 ? '#10b981' : '#ef4444' }}>
                                                        {t.points > 0 ? `+${fmt(t.points)}` : fmt(t.points)}
                                                    </td>
                                                    <td><span className={`txn-type-badge ${txnBadgeClass(t.transactionType)}`}>{t.transactionType}</span></td>
                                                    <td style={{ fontSize: 12, color: '#64748b' }}>{t.reason || '—'}</td>
                                                </tr>
                                            ))}
                                        </tbody>
                                    </table>
                                </div>
                            )}
                        </>
                    )}
                </div>
                <div className="broker-modal-footer">
                    <button className="btn-broker-cancel compact" onClick={onClose}>Close</button>
                </div>
            </div>
        </div >
    )
}

// ── Main Brokers Page ─────────────────────────────────────────────────────────
export default function BrokersPage() {
    const { brokers, addBroker, updateBroker, deleteBroker, redeemPoints, adjustPoints, getDashboardStats, settings } = useBrokerage()
    const navigate = useNavigate()
    const [search, setSearch] = useState('')
    const [statusFilter, setStatusFilter] = useState('all')
    const [categoryFilter, setCategoryFilter] = useState('all')
    const [viewMode, setViewMode] = useState('table') // 'table' or 'grid'

    const [showAdd, setShowAdd] = useState(false)
    const [editBroker, setEditBroker] = useState(null)
    const [viewBroker, setViewBroker] = useState(null)
    const [redeemBroker, setRedeemBroker] = useState(null)
    const [settleBroker, setSettleBroker] = useState(null)
    const [adjustBroker, setAdjustBroker] = useState(null)

    const currentUser = useMemo(() => { try { return JSON.parse(localStorage.getItem('km_user') || '{}') } catch { return {} } }, [])
    const isOwnerOrManager = useMemo(() => ['owner', 'manager', 'admin'].includes((currentUser?.role || '').toLowerCase()) || Boolean(currentUser?.isProBloomAdmin), [currentUser])

    const stats = useMemo(() => getDashboardStats(), [brokers])

    const categoriesInUse = useMemo(() => {
        const set = new Set(brokers.map(b => b.category).filter(Boolean))
        return Array.from(set)
    }, [brokers])

    const filtered = useMemo(() => {
        let r = [...brokers]
        if (statusFilter !== 'all') r = r.filter(b => b.status === statusFilter)
        if (categoryFilter !== 'all') r = r.filter(b => b.category === categoryFilter)
        if (search) { const q = search.toLowerCase(); r = r.filter(b => b.name.toLowerCase().includes(q) || b.mobile.includes(q) || (b.category || '').toLowerCase().includes(q) || (b.address || '').toLowerCase().includes(q)) }
        return r.sort((a, b) => a.name.localeCompare(b.name))
    }, [brokers, statusFilter, categoryFilter, search])

    const handleSave = useCallback(async (form) => {
        if (editBroker) {
            if (form.availablePoints !== undefined && form.availablePoints !== editBroker.availablePoints) {
                const diff = form.availablePoints - editBroker.availablePoints;
                adjustPoints({
                    brokerId: editBroker.id,
                    points: Math.abs(diff),
                    adjustmentType: diff >= 0 ? 'add' : 'deduct',
                    reason: `Manual balance edit in partner profile (changed from ${editBroker.availablePoints} to ${form.availablePoints} pts)`,
                    adjustedBy: currentUser.name || 'Admin'
                });
            }
            updateBroker(editBroker.id, form)
        }
        else { addBroker(form) }
        setShowAdd(false)
        setEditBroker(null)
    }, [editBroker, addBroker, updateBroker, adjustPoints, currentUser])

    const handleDelete = useCallback((b) => {
        if (!isOwnerOrManager) return alert('Only Owners or Managers can delete brokers.')
        if (!window.confirm(`Delete broker "${b.name}"? This cannot be undone.`)) return
        deleteBroker(b.id)
    }, [isOwnerOrManager, deleteBroker])

    const handleRedeem = useCallback(async ({ points, method, notes }) => {
        redeemPoints({ brokerId: redeemBroker.id, points, method, notes, adjustedBy: currentUser.name || 'Admin' })
        setRedeemBroker(null)
    }, [redeemBroker, redeemPoints, currentUser])

    const handleSettle = useCallback(async ({ points, method, notes }) => {
        redeemPoints({
            brokerId: settleBroker.id,
            points,
            method: method || 'Cash Settlement',
            notes: notes || `Dealer payout of ${points} points to ${settleBroker.name}`,
            adjustedBy: currentUser.name || 'Admin'
        })
        setSettleBroker(null)
    }, [settleBroker, redeemPoints, currentUser])

    const handleAdjust = useCallback(async ({ adjustmentType, points, reason, adjustedBy }) => {
        adjustPoints({ brokerId: adjustBroker.id, points, adjustmentType, reason, adjustedBy })
        setAdjustBroker(null)
    }, [adjustBroker, adjustPoints])

    const brokerLabel = settings.brokerLabel || 'Broker'

    const getAvatarColors = (name) => {
        const palette = [
            'linear-gradient(135deg, #6366f1, #8b5cf6)',
            'linear-gradient(135deg, #3b82f6, #1d4ed8)',
            'linear-gradient(135deg, #10b981, #047857)',
            'linear-gradient(135deg, #f59e0b, #d97706)',
            'linear-gradient(135deg, #ec4899, #be185d)',
            'linear-gradient(135deg, #8b5cf6, #6d28d9)',
            'linear-gradient(135deg, #0ea5e9, #0284c7)'
        ]
        return palette[(name || 'A').charCodeAt(0) % palette.length]
    }

    const getCategoryBadgeClass = (category) => {
        const cat = (category || '').toLowerCase()
        if (cat.includes('electric')) return 'cat-badge electric'
        if (cat.includes('plumb')) return 'cat-badge plumber'
        if (cat.includes('contract')) return 'cat-badge contractor'
        if (cat.includes('tech')) return 'cat-badge tech'
        if (cat.includes('sales') || cat.includes('agent')) return 'cat-badge sales'
        if (cat.includes('arch') || cat.includes('interior')) return 'cat-badge design'
        return 'cat-badge default'
    }

    return (
        <div className="brokers-page">
            {/* Top Header */}
            <div className="brokers-header-banner">
                <div className="brokers-header-left">
                    <div className="header-tag">NETWORK & REFERRALS</div>
                    <h2>🤝 {brokerLabel} Management</h2>
                    <p>Manage referral partners, issue & redeem points, and track business growth.</p>
                </div>
                <div className="brokers-header-right">
                    <button className="btn-dash-link" onClick={() => navigate('/broker-dashboard')}>
                        <span>📈</span> Dashboard & Analytics
                    </button>
                    {isOwnerOrManager && (
                        <button className="btn-primary-action" onClick={() => setShowAdd(true)}>
                            <span>➕</span> Add New {brokerLabel}
                        </button>
                    )}
                </div>
            </div>

            {/* 5-Column Stats Grid (Single-Line Compact Layout) */}
            <div className="broker-stats-grid compact-row">
                <div className="broker-stat-card theme-indigo single-line-card">
                    <div className="stat-line-left">
                        <span className="stat-icon-sm">👥</span>
                        <span className="stat-card-label-inline">Total {brokerLabel}s</span>
                    </div>
                    <div className="stat-card-val-inline">{fmt(stats.totalBrokers)}</div>
                </div>

                <div className="broker-stat-card theme-emerald single-line-card">
                    <div className="stat-line-left">
                        <span className="stat-icon-sm">⚡</span>
                        <span className="stat-card-label-inline">Active Partners</span>
                    </div>
                    <div className="stat-card-val-inline">{fmt(stats.activeBrokers)}</div>
                </div>

                <div className="broker-stat-card theme-amber single-line-card">
                    <div className="stat-line-left">
                        <span className="stat-icon-sm">🏆</span>
                        <span className="stat-card-label-inline">Points Earned</span>
                    </div>
                    <div className="stat-card-val-inline">{fmt(stats.totalPointsEarned)}</div>
                </div>

                <div className="broker-stat-card theme-purple single-line-card">
                    <div className="stat-line-left">
                        <span className="stat-icon-sm">💳</span>
                        <span className="stat-card-label-inline">Available Points</span>
                    </div>
                    <div className="stat-card-val-inline">{fmt(stats.totalPointsAvailable)}</div>
                </div>

                <div className="broker-stat-card theme-cyan single-line-card">
                    <div className="stat-line-left">
                        <span className="stat-icon-sm">🛍️</span>
                        <span className="stat-card-label-inline">Business Driven</span>
                    </div>
                    <div className="stat-card-val-inline">{fmtCurr(stats.totalBusiness)}</div>
                </div>
            </div>

            {/* Category Filter Chips */}
            {categoriesInUse.length > 0 && (
                <div className="broker-category-chips">
                    <button
                        className={`chip-btn ${categoryFilter === 'all' ? 'active' : ''}`}
                        onClick={() => setCategoryFilter('all')}
                    >
                        All Professions ({brokers.length})
                    </button>
                    {categoriesInUse.map(cat => (
                        <button
                            key={cat}
                            className={`chip-btn ${categoryFilter === cat ? 'active' : ''}`}
                            onClick={() => setCategoryFilter(cat)}
                        >
                            {cat} ({brokers.filter(b => b.category === cat).length})
                        </button>
                    ))}
                </div>
            )}

            {/* Main Controls & Search Bar */}
            <div className="broker-toolbar">
                <div className="toolbar-search">
                    <span className="search-icon">🔍</span>
                    <input
                        type="text"
                        placeholder={`Search by name, mobile, profession or address...`}
                        value={search}
                        onChange={e => setSearch(e.target.value)}
                    />
                    {search && (
                        <button className="clear-search-btn" onClick={() => setSearch('')}>✕</button>
                    )}
                </div>

                <div className="toolbar-actions">
                    <select className="toolbar-select" value={statusFilter} onChange={e => setStatusFilter(e.target.value)}>
                        <option value="all">All Status</option>
                        <option value="active">Active Only</option>
                        <option value="inactive">Inactive Only</option>
                    </select>

                    <div className="view-toggle">
                        <button
                            className={`toggle-btn ${viewMode === 'table' ? 'active' : ''}`}
                            onClick={() => setViewMode('table')}
                            title="Table View"
                        >
                            ☰ Table
                        </button>
                        <button
                            className={`toggle-btn ${viewMode === 'grid' ? 'active' : ''}`}
                            onClick={() => setViewMode('grid')}
                            title="Grid Cards"
                        >
                            ⊞ Cards
                        </button>
                    </div>
                </div>
            </div>

            {/* Content Section */}
            {filtered.length === 0 ? (
                <div className="broker-empty-state">
                    <div className="empty-icon-wrap">🤝</div>
                    <h3>{brokers.length === 0 ? `No ${brokerLabel}s Registered` : 'No Matching Results'}</h3>
                    <p>{brokers.length === 0 ? `Add your first referral partner to start tracking brokerage and rewards.` : 'Try clearing your search or profession filters.'}</p>
                    {brokers.length === 0 && isOwnerOrManager && (
                        <button className="btn-primary-action" style={{ margin: '16px auto', display: 'inline-flex' }} onClick={() => setShowAdd(true)}>
                            ➕ Add First {brokerLabel}
                        </button>
                    )}
                </div>
            ) : viewMode === 'grid' ? (
                /* Grid View */
                <div className="broker-cards-grid">
                    {filtered.map(b => (
                        <div key={b.id} className="broker-card-item" onClick={() => setViewBroker(b)}>
                            <div className="bcard-header">
                                <div className="bcard-avatar" style={{ background: getAvatarColors(b.name) }}>
                                    {(b.name || 'B').substring(0, 2).toUpperCase()}
                                </div>
                                <div className="bcard-main-info">
                                    <h4 className="bcard-name">{b.name}</h4>
                                    <span className={getCategoryBadgeClass(b.category)}>{b.category || 'Partner'}</span>
                                </div>
                                <span className={`status-pill ${b.status}`}>{b.status}</span>
                            </div>

                            <div className="bcard-body">
                                <div className="bcard-detail-line">
                                    <span>📞 Phone:</span>
                                    <strong>{b.mobile}</strong>
                                </div>
                                <div className="bcard-detail-line">
                                    <span>⚙️ Rate:</span>
                                    <strong>
                                        {b.commissionType === 'percentage' ? `${b.commissionRate}%` : b.commissionType === 'fixed' ? `₹${b.commissionRate}/bill` : `${b.commissionRate} pts/₹1k`}
                                    </strong>
                                </div>
                            </div>

                            <div className="bcard-stats-box">
                                <div className="bcard-stat">
                                    <span className="bstat-lbl">Earned</span>
                                    <span className="bstat-val indigo">{fmt(b.totalPoints)}</span>
                                </div>
                                <div className="bcard-stat">
                                    <span className="bstat-lbl">Available</span>
                                    <span className="bstat-val emerald">{fmt(b.availablePoints)}</span>
                                </div>
                                <div className="bcard-stat">
                                    <span className="bstat-lbl">Sales</span>
                                    <span className="bstat-val cyan">{fmtCurr(b.totalBusinessGenerated)}</span>
                                </div>
                            </div>

                            <div className="bcard-actions" onClick={e => e.stopPropagation()}>
                                <button className="action-btn" style={{ background: '#ecfdf5', color: '#047857', border: '1px solid #a7f3d0' }} onClick={() => setSettleBroker(b)} disabled={b.availablePoints <= 0} title="Settle Dealer Points">💵 Settle</button>
                                <button className="action-btn view" onClick={() => setViewBroker(b)} title="View Profile">👁️</button>
                                {isOwnerOrManager && <button className="action-btn edit" onClick={() => setEditBroker(b)} title="Edit">✏️</button>}
                                <button className="action-btn redeem" onClick={() => setRedeemBroker(b)} disabled={b.availablePoints <= 0} title="Redeem Points">💰</button>
                                {isOwnerOrManager && <button className="action-btn adjust" onClick={() => setAdjustBroker(b)} title="Adjust Points">⚖️</button>}
                                {isOwnerOrManager && <button className="action-btn delete" onClick={() => handleDelete(b)} title="Delete">🗑️</button>}
                            </div>
                        </div>
                    ))}
                </div>
            ) : (
                /* Table View */
                <div className="broker-table-card">
                    <table className="broker-master-table">
                        <thead>
                            <tr>
                                <th>{brokerLabel}</th>
                                <th>Category / Profession</th>
                                <th>Contact</th>
                                <th>Commission Rule</th>
                                <th style={{ textAlign: 'right' }}>Points Earned</th>
                                <th style={{ textAlign: 'right' }}>Available</th>
                                <th style={{ textAlign: 'right' }}>Redeemed</th>
                                <th style={{ textAlign: 'right' }}>Total Business</th>
                                <th style={{ textAlign: 'center' }}>Status</th>
                                <th style={{ textAlign: 'right' }}>Actions</th>
                            </tr>
                        </thead>
                        <tbody>
                            {filtered.map(b => (
                                <tr key={b.id}>
                                    <td onClick={() => setViewBroker(b)}>
                                        <div className="tbl-user-cell">
                                            <div className="tbl-avatar" style={{ background: getAvatarColors(b.name) }}>
                                                {(b.name || 'B').substring(0, 2).toUpperCase()}
                                            </div>
                                            <div>
                                                <div className="tbl-name">{b.name}</div>
                                                {b.address && <div className="tbl-sub">{b.address}</div>}
                                            </div>
                                        </div>
                                    </td>
                                    <td>
                                        <span className={getCategoryBadgeClass(b.category)}>{b.category || 'General'}</span>
                                    </td>
                                    <td>
                                        <span className="phone-code">📞 {b.mobile}</span>
                                    </td>
                                    <td>
                                        <span className="comm-rule-badge">
                                            {b.commissionType === 'percentage' ? `${b.commissionRate}%` : b.commissionType === 'fixed' ? `₹${b.commissionRate}/bill` : `${b.commissionRate} pts/₹1000`}
                                        </span>
                                    </td>
                                    <td style={{ textAlign: 'right' }}>
                                        <span className="pts-val earned">{fmt(b.totalPoints)}</span>
                                    </td>
                                    <td style={{ textAlign: 'right' }}>
                                        <span className="pts-val avail">{fmt(b.availablePoints)}</span>
                                    </td>
                                    <td style={{ textAlign: 'right' }}>
                                        <span className="pts-val redeemed">{fmt(b.redeemedPoints)}</span>
                                    </td>
                                    <td style={{ textAlign: 'right' }}>
                                        <span className="biz-val">{fmtCurr(b.totalBusinessGenerated)}</span>
                                    </td>
                                    <td style={{ textAlign: 'center' }}>
                                        <span className={`status-pill ${b.status}`}>{b.status}</span>
                                    </td>
                                    <td style={{ textAlign: 'right' }}>
                                        <div className="tbl-actions">
                                            <button className="action-btn" style={{ background: '#ecfdf5', color: '#047857', border: '1px solid #a7f3d0', fontWeight: 'bold' }} onClick={() => setSettleBroker(b)} disabled={b.availablePoints <= 0} title="Settle Dealer Points">💵 Settle</button>
                                            <button className="action-btn view" onClick={() => setViewBroker(b)} title="View Details">👁️</button>
                                            {isOwnerOrManager && <button className="action-btn edit" onClick={() => setEditBroker(b)} title="Edit Partner">✏️</button>}
                                            <button className="action-btn redeem" onClick={() => setRedeemBroker(b)} disabled={b.availablePoints <= 0} title="Redeem Points">💰</button>
                                            {isOwnerOrManager && <button className="action-btn adjust" onClick={() => setAdjustBroker(b)} title="Adjust Points">⚖️</button>}
                                            {isOwnerOrManager && <button className="action-btn delete" onClick={() => handleDelete(b)} title="Delete Partner">🗑️</button>}
                                        </div>
                                    </td>
                                </tr>
                            ))}
                        </tbody>
                    </table>
                </div>
            )}

            {/* Modals */}
            {showAdd && <BrokerFormModal onClose={() => setShowAdd(false)} onSave={handleSave} />}
            {editBroker && <BrokerFormModal broker={editBroker} onClose={() => setEditBroker(null)} onSave={handleSave} />}
            {viewBroker && (
                <BrokerDetailModal
                    broker={brokers.find(b => b.id === viewBroker.id) || viewBroker}
                    onClose={() => setViewBroker(null)}
                    onEdit={(b) => { setViewBroker(null); setEditBroker(b) }}
                    onRedeem={(b) => { setViewBroker(null); setRedeemBroker(b) }}
                    onAdjust={(b) => { setViewBroker(null); setAdjustBroker(b) }}
                    onSettle={(b) => { setViewBroker(null); setSettleBroker(b) }}
                />
            )}
            {settleBroker && (
                <SettleDealerModal
                    broker={brokers.find(b => b.id === settleBroker.id) || settleBroker}
                    onClose={() => setSettleBroker(null)}
                    onSettle={handleSettle}
                />
            )}
            {redeemBroker && (
                <RedeemModal
                    broker={brokers.find(b => b.id === redeemBroker.id) || redeemBroker}
                    onClose={() => setRedeemBroker(null)}
                    onRedeem={handleRedeem}
                />
            )}
            {adjustBroker && (
                <AdjustModal
                    broker={adjustBroker}
                    onClose={() => setAdjustBroker(null)}
                    onAdjust={handleAdjust}
                />
            )}
        </div>
    )
}
