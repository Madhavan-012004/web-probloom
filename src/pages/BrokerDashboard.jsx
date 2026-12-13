import React, { useState, useMemo, useCallback } from 'react'
import { useNavigate } from 'react-router-dom'
import { useBrokerage } from '../context/BrokerageContext.jsx'
import { loadBrokerTransactions, loadCustomerBrokerMap } from '../utils/brokerageUtils.js'
import './BrokerDashboard.css'

const fmt = n => (n || 0).toLocaleString('en-IN')
const fmtCurr = n => `₹${(n || 0).toLocaleString('en-IN')}`

function getDateRange(period) {
    const now = new Date()
    const start = new Date(now)
    switch (period) {
        case 'today': start.setHours(0, 0, 0, 0); break
        case 'yesterday': start.setDate(now.getDate() - 1); start.setHours(0, 0, 0, 0); const end = new Date(start); end.setHours(23, 59, 59, 999); return { start, end }
        case 'week': start.setDate(now.getDate() - 7); break
        case 'month': start.setDate(now.getDate() - 30); break
        default: return null
    }
    return { start, end: now }
}

function filterByDate(transactions, period, customStart, customEnd) {
    let range = null
    if (period === 'custom' && customStart) {
        range = {
            start: new Date(customStart),
            end: customEnd ? new Date(customEnd + 'T23:59:59') : new Date()
        }
    } else if (period && period !== 'all') {
        range = getDateRange(period)
    }
    if (!range) return transactions
    return transactions.filter(t => {
        const d = new Date(t.createdAt)
        return d >= range.start && d <= range.end
    })
}

// ── Performance Report ────────────────────────────────────────────────────────
function PerformanceReport({ brokers, transactions, brokerLabel }) {
    const perf = useMemo(() => {
        return brokers.map(b => {
            const txns = transactions.filter(t => t.brokerId === b.id && t.transactionType === 'earned')
            const custSet = new Set(txns.map(t => t.customerId).filter(Boolean))
            return { ...b, customersReferred: custSet.size, txnCount: txns.length }
        }).sort((a, b) => (b.totalBusinessGenerated || 0) - (a.totalBusinessGenerated || 0))
    }, [brokers, transactions])

    return (
        <div style={{ overflowX: 'auto' }}>
            <table className="perf-table">
                <thead><tr>
                    <th>{brokerLabel}</th><th>Customers</th><th>Sales</th>
                    <th>Pts Earned</th><th>Pts Redeemed</th><th>Available</th><th>Status</th>
                </tr></thead>
                <tbody>
                    {perf.length === 0 && <tr><td colSpan={7} style={{ textAlign: 'center', padding: 30, color: '#94a3b8' }}>No data yet</td></tr>}
                    {perf.map(b => (
                        <tr key={b.id}>
                            <td>
                                <div className="perf-name-cell">
                                    <div className="perf-avatar">{(b.name || 'B').substring(0, 2).toUpperCase()}</div>
                                    <div>
                                        <div style={{ fontWeight: 700 }}>{b.name}</div>
                                        <div style={{ fontSize: 11, color: '#6366f1' }}>{b.category || '—'}</div>
                                    </div>
                                </div>
                            </td>
                            <td style={{ fontWeight: 700 }}>{fmt(b.customersReferred)}</td>
                            <td style={{ fontWeight: 700 }}>{fmtCurr(b.totalBusinessGenerated)}</td>
                            <td><span className="pts-badge pts-earned">{fmt(b.totalPoints)}</span></td>
                            <td><span className="pts-badge pts-redeem">{fmt(b.redeemedPoints)}</span></td>
                            <td><span className="pts-badge pts-avail">{fmt(b.availablePoints)}</span></td>
                            <td><span style={{ padding: '2px 8px', borderRadius: 20, fontSize: 11, fontWeight: 700, background: b.status === 'active' ? 'rgba(34,197,94,0.1)' : 'rgba(239,68,68,0.08)', color: b.status === 'active' ? '#16a34a' : '#dc2626' }}>{b.status}</span></td>
                        </tr>
                    ))}
                </tbody>
            </table>
        </div>
    )
}

// ── Transaction Report ────────────────────────────────────────────────────────
function TransactionReport({ transactions, brokers, period, setPeriod, customStart, setCustomStart, customEnd, setCustomEnd }) {
    const brokerMap = useMemo(() => Object.fromEntries(brokers.map(b => [b.id, b.name])), [brokers])
    const filtered = useMemo(() => filterByDate(transactions, period, customStart, customEnd), [transactions, period, customStart, customEnd])

    const txnBadgeClass = t => ({ earned: 'pts-earned', redeemed: 'pts-redeem', adjusted: '', reversed: '' }[t] || '')

    return (
        <>
            <div className="report-date-filter">
                {['all', 'today', 'yesterday', 'week', 'month', 'custom'].map(p => (
                    <button key={p} className={`date-chip ${period === p ? 'active' : ''}`} onClick={() => setPeriod(p)}>
                        {{ all: 'All Time', today: 'Today', yesterday: 'Yesterday', week: 'This Week', month: 'This Month', custom: 'Custom' }[p]}
                    </button>
                ))}
                {period === 'custom' && (
                    <>
                        <input type="date" className="report-date-input" value={customStart} onChange={e => setCustomStart(e.target.value)} />
                        <span style={{ color: '#94a3b8', fontSize: 12 }}>to</span>
                        <input type="date" className="report-date-input" value={customEnd} onChange={e => setCustomEnd(e.target.value)} />
                    </>
                )}
            </div>
            <div style={{ overflowX: 'auto' }}>
                <table className="perf-table">
                    <thead><tr><th>Date</th><th>Broker</th><th>Customer</th><th>Invoice</th><th>Bill Amt</th><th>Points</th><th>Type</th></tr></thead>
                    <tbody>
                        {filtered.length === 0 && <tr><td colSpan={7} style={{ textAlign: 'center', padding: 30, color: '#94a3b8' }}>No transactions for this period</td></tr>}
                        {filtered.map(t => (
                            <tr key={t.id}>
                                <td style={{ whiteSpace: 'nowrap' }}>{new Date(t.createdAt).toLocaleDateString('en-IN', { day: '2-digit', month: 'short', year: '2-digit' })}</td>
                                <td style={{ fontWeight: 600 }}>{brokerMap[t.brokerId] || '—'}</td>
                                <td>{t.customerName || '—'}</td>
                                <td style={{ fontFamily: 'monospace', color: '#6366f1', fontSize: 11 }}>{t.invoiceNumber || '—'}</td>
                                <td>{t.billAmount ? fmtCurr(t.billAmount) : '—'}</td>
                                <td style={{ fontWeight: 700, color: t.transactionType === 'earned' ? '#16a34a' : t.transactionType === 'reversed' ? '#dc2626' : '#0f172a' }}>
                                    {t.transactionType === 'earned' ? '+' : t.transactionType === 'reversed' ? '-' : ''}{fmt(Math.abs(t.points || 0))}
                                </td>
                                <td><span className={`pts-badge ${txnBadgeClass(t.transactionType)}`} style={{ fontSize: 11, fontWeight: 700, padding: '2px 8px', borderRadius: 20, textTransform: 'capitalize' }}>{t.transactionType}</span></td>
                            </tr>
                        ))}
                    </tbody>
                </table>
            </div>
            <div style={{ marginTop: 12, fontSize: 12, color: '#64748b', textAlign: 'right' }}>
                {filtered.length} records · Total points in period: {fmt(filtered.filter(t => t.transactionType === 'earned').reduce((s, t) => s + (t.points || 0), 0))} earned
            </div>
        </>
    )
}

// ── Customer Referral Report ───────────────────────────────────────────────────
function CustomerReferralReport({ transactions, brokers }) {
    const brokerMap = useMemo(() => Object.fromEntries(brokers.map(b => [b.id, b])), [brokers])

    const customerSummary = useMemo(() => {
        const map = {}
        transactions.filter(t => t.transactionType === 'earned' && t.customerId).forEach(t => {
            if (!map[t.customerId]) map[t.customerId] = { customerId: t.customerId, customerName: t.customerName, brokerId: t.brokerId, totalBill: 0, totalPoints: 0, invoices: new Set() }
            map[t.customerId].totalBill += t.billAmount || 0
            map[t.customerId].totalPoints += t.points || 0
            map[t.customerId].invoices.add(t.invoiceId)
        })
        return Object.values(map).map(c => ({ ...c, invoiceCount: c.invoices.size })).sort((a, b) => b.totalBill - a.totalBill)
    }, [transactions])

    return (
        <div style={{ overflowX: 'auto' }}>
            <table className="perf-table">
                <thead><tr><th>Customer</th><th>Referred By (Broker)</th><th>Purchases</th><th>Total Spent</th><th>Broker Points Earned</th></tr></thead>
                <tbody>
                    {customerSummary.length === 0 && <tr><td colSpan={5} style={{ textAlign: 'center', padding: 30, color: '#94a3b8' }}>No data yet</td></tr>}
                    {customerSummary.map(c => (
                        <tr key={c.customerId}>
                            <td style={{ fontWeight: 700 }}>{c.customerName || `Customer #${c.customerId}`}</td>
                            <td>
                                {brokerMap[c.brokerId] ? (
                                    <span style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                                        🤝 <span style={{ fontWeight: 600, color: '#6366f1' }}>{brokerMap[c.brokerId].name}</span>
                                    </span>
                                ) : '—'}
                            </td>
                            <td>{fmt(c.invoiceCount)}</td>
                            <td style={{ fontWeight: 700 }}>{fmtCurr(c.totalBill)}</td>
                            <td><span className="pts-badge pts-earned">{fmt(c.totalPoints)}</span></td>
                        </tr>
                    ))}
                </tbody>
            </table>
        </div>
    )
}

// ── Commission Settlement Report ───────────────────────────────────────────────
function SettlementReport({ brokers }) {
    return (
        <div style={{ overflowX: 'auto' }}>
            <table className="perf-table">
                <thead><tr><th>Broker</th><th>Total Business</th><th>Total Commission Value</th><th>Points Earned</th><th>Points Redeemed</th><th>Pending (Available)</th></tr></thead>
                <tbody>
                    {brokers.length === 0 && <tr><td colSpan={6} style={{ textAlign: 'center', padding: 30, color: '#94a3b8' }}>No brokers yet</td></tr>}
                    {brokers.map(b => (
                        <tr key={b.id}>
                            <td>
                                <div style={{ fontWeight: 700 }}>{b.name}</div>
                                <div style={{ fontSize: 11, color: '#6366f1' }}>{b.category}</div>
                            </td>
                            <td style={{ fontWeight: 700 }}>{fmtCurr(b.totalBusinessGenerated)}</td>
                            <td style={{ fontWeight: 700 }}>{fmtCurr(b.totalCommissionValue)}</td>
                            <td><span className="pts-badge pts-earned">{fmt(b.totalPoints)}</span></td>
                            <td><span className="pts-badge pts-redeem">{fmt(b.redeemedPoints)}</span></td>
                            <td><span className="pts-badge pts-avail">{fmt(b.availablePoints)}</span></td>
                        </tr>
                    ))}
                </tbody>
            </table>
        </div>
    )
}

// ── Main Dashboard ────────────────────────────────────────────────────────────
export default function BrokerDashboard() {
    const { brokers, getDashboardStats, settings } = useBrokerage()
    const navigate = useNavigate()
    const [reportTab, setReportTab] = useState('performance')
    const [period, setPeriod] = useState('month')
    const [customStart, setCustomStart] = useState('')
    const [customEnd, setCustomEnd] = useState('')

    const stats = useMemo(() => getDashboardStats(), [brokers])
    const allTransactions = useMemo(() => loadBrokerTransactions(), [brokers])
    const brokerLabel = settings.brokerLabel || 'Broker'

    const REPORT_TABS = [
        { key: 'performance', label: '📊 Performance' },
        { key: 'referral', label: '👥 Referrals' },
        { key: 'transactions', label: '📋 Transactions' },
        { key: 'settlement', label: '💳 Settlement' },
    ]

    const SUMMARY_CARDS = [
        { icon: '🤝', label: `Total ${brokerLabel}s`, value: fmt(stats.totalBrokers), accent: '#6366f1' },
        { icon: '✅', label: 'Active', value: fmt(stats.activeBrokers), accent: '#22c55e' },
        { icon: '⭐', label: 'Points Issued', value: fmt(stats.totalPointsIssued), accent: '#f59e0b' },
        { icon: '💰', label: 'Points Redeemed', value: fmt(stats.totalPointsRedeemed), accent: '#ec4899' },
        { icon: '⏳', label: 'Points Pending', value: fmt(stats.totalPointsIssued - stats.totalPointsRedeemed), accent: '#8b5cf6' },
        { icon: '📈', label: 'Total Business', value: fmtCurr(stats.totalBusiness), accent: '#0ea5e9' },
    ]

    return (
        <div className="broker-dash">
            <div className="broker-dash-header">
                <div className="broker-dash-title">
                    <h2>📈 {brokerLabel} Dashboard</h2>
                    <p>Performance overview and brokerage reports</p>
                </div>
                <button className="dash-back-btn" onClick={() => navigate('/brokers')}>
                    ← Manage {brokerLabel}s
                </button>
            </div>

            {/* Summary Cards */}
            <div className="dash-summary-row">
                {SUMMARY_CARDS.map(c => (
                    <div key={c.label} className="dash-card" style={{ '--card-accent': c.accent }}>
                        <span className="dash-card-icon">{c.icon}</span>
                        <div className="dash-card-label">{c.label}</div>
                        <div className="dash-card-value">{c.value}</div>
                    </div>
                ))}
            </div>

            {/* Top Performers */}
            {brokers.length > 0 && (
                <div className="dash-section" style={{ marginBottom: 20 }}>
                    <div className="dash-section-header">
                        <h3 className="dash-section-title">🏆 Top Performers</h3>
                    </div>
                    <div style={{ display: 'flex', gap: 12, flexWrap: 'wrap' }}>
                        {[...brokers]
                            .sort((a, b) => (b.totalBusinessGenerated || 0) - (a.totalBusinessGenerated || 0))
                            .slice(0, 5)
                            .map((b, i) => (
                                <div key={b.id} onClick={() => navigate('/brokers')} style={{ background: '#f8fafc', border: '1px solid #e2e8f0', borderRadius: 12, padding: '12px 16px', display: 'flex', alignItems: 'center', gap: 10, cursor: 'pointer', transition: 'all 0.15s', flex: '1 1 180px', minWidth: 160 }}>
                                    <div style={{ width: 28, height: 28, borderRadius: '50%', background: ['#f59e0b', '#9ca3af', '#d97706', '#6366f1', '#14b8a6'][i] || '#6366f1', color: '#fff', display: 'flex', alignItems: 'center', justifyContent: 'center', fontWeight: 800, fontSize: 13 }}>
                                        {i + 1}
                                    </div>
                                    <div>
                                        <div style={{ fontWeight: 700, fontSize: 13 }}>{b.name}</div>
                                        <div style={{ fontSize: 11, color: '#64748b' }}>{fmtCurr(b.totalBusinessGenerated)} business</div>
                                    </div>
                                </div>
                            ))
                        }
                    </div>
                </div>
            )}

            {/* Reports Section */}
            <div className="dash-section">
                <div className="dash-section-header">
                    <h3 className="dash-section-title">📑 Reports</h3>
                </div>
                <div className="report-tabs">
                    {REPORT_TABS.map(t => (
                        <button key={t.key} className={`report-tab ${reportTab === t.key ? 'active' : ''}`} onClick={() => setReportTab(t.key)}>
                            {t.label}
                        </button>
                    ))}
                </div>

                {reportTab === 'performance' && <PerformanceReport brokers={brokers} transactions={allTransactions} brokerLabel={brokerLabel} />}
                {reportTab === 'referral' && <CustomerReferralReport transactions={allTransactions} brokers={brokers} />}
                {reportTab === 'transactions' && (
                    <TransactionReport
                        transactions={allTransactions}
                        brokers={brokers}
                        period={period}
                        setPeriod={setPeriod}
                        customStart={customStart}
                        setCustomStart={setCustomStart}
                        customEnd={customEnd}
                        setCustomEnd={setCustomEnd}
                    />
                )}
                {reportTab === 'settlement' && <SettlementReport brokers={brokers} />}
            </div>
        </div>
    )
}
