import React, { useState } from 'react'
import { Link } from 'react-router-dom'
import { AlertTriangle, ArrowRight } from 'lucide-react'
import { useConsoleData, moneyTotals } from './data.js'
import { Card, Table, StatusPill, accountCell, validityCell } from './ui.jsx'
import { formatMoney } from '../pages/SalesShared.jsx'

const LISTS = [
    ['all', 'All', a => !a.deleted],
    ['active', 'Active', a => a.status === 'Active' || a.status === 'Expiring' || a.status === 'Trial'],
    ['trial', 'On trial', a => a.trial && !a.deleted],
    ['expiring', 'Expiring in 7 days', a => a.status === 'Expiring'],
    ['expired', 'Expired', a => a.status === 'Expired'],
    ['closed', 'Suspended / deleted', a => a.status === 'Suspended' || a.status === 'Deleted'],
    ['due', 'Balance due', a => !a.deleted && a.balance > 0],
]

export default function DashboardPage({ scope }) {
    const { data, error } = useConsoleData(scope)
    const [open, setOpen] = useState('all')
    const base = scope === 'hq' ? '/probloom-hq' : '/sales-hq'

    if (error) return <div className="console-body"><div className="console-attention">{error}</div></div>
    if (!data) return <div className="console-body"><div className="console-empty">Loading...</div></div>

    const money = moneyTotals(data)
    const rows = key => data.accounts.filter(LISTS.find(l => l[0] === key)[2])
    const live = rows('all')
    const full = data.accounts.filter(a => !a.deleted && ((a.maxStaff && a.staff >= a.maxStaff) || (a.maxDevices && a.devices >= a.maxDevices)))
    // The third entry is the list the alert opens, where there is one
    const alerts = [
        [rows('expired').length, 'expired', 'expired'],
        [rows('expiring').length, 'expiring within 7 days', 'expiring'],
        [rows('due').length, 'with balance due', 'due'],
        [full.length, 'at their staff or device limit'],
    ].filter(([count]) => count > 0)
    const limit = data.totals?.clientLimit
    const collected = money.closing > 0 ? Math.min(100, Math.round(money.received / money.closing * 100)) : 0
    const owing = rows('due').length
    const count = n => `${n} ${n === 1 ? 'account' : 'accounts'}`

    const kpi = (label, value, note, tone, extra) => (
        <div className="console-stat" style={{ '--tone': tone }}>
            <span>{label}</span>
            <b>{value}</b>
            <small>{note}</small>
            {extra}
        </div>
    )

    return (
        <div className="console-body">
            {alerts.length > 0 && (
                <div className="dash-alerts">
                    <b><AlertTriangle size={16} /> Needs attention</b>
                    {alerts.map(([n, text, list]) => list
                        ? <button key={text} type="button" onClick={() => setOpen(list)}><strong>{n}</strong> {text}</button>
                        : <span key={text}><strong>{n}</strong> {text}</span>)}
                </div>
            )}

            <div className="console-stats dash-kpis">
                {kpi('Closing amount', formatMoney(money.closing), count(live.length), '#065f46')}
                {kpi('Collected', formatMoney(money.received), `${collected}% of closing amount`, '#16a34a',
                    <i className="dash-bar"><i style={{ width: `${collected}%` }} /></i>)}
                {kpi('Balance due', formatMoney(money.balance), owing ? `${count(owing)} to collect` : 'Nothing to collect', '#d97706')}
            </div>

            <Card title={<>Accounts <em className="dash-sub">{live.filter(a => a.type === 'Cloud').length} Cloud · {live.filter(a => a.type === 'Onprime').length} Onprime</em></>}
                tools={<Link className="dash-link" to={`${base}/accounts`}>Manage accounts <ArrowRight size={14} /></Link>}>
                <div className="dash-tabs" role="group" aria-label="Filter accounts">
                    {LISTS.map(([key, label]) => (
                        <button key={key} type="button" className={open === key ? 'on' : ''} aria-pressed={open === key} onClick={() => setOpen(key)}>
                            {label}
                            <span>{key === 'all' && limit !== undefined ? `${live.length} / ${limit}` : rows(key).length}</span>
                        </button>
                    ))}
                </div>
                <div className="dash-table dash-accounts">
                    <Table empty="No accounts in this list." head={['Account', 'Type', 'State', 'Valid till', 'Closing', 'Balance']}
                        rows={rows(open).map(a => [a.id, accountCell(a), a.type, <StatusPill status={a.status} />, validityCell(a), formatMoney(a.closing),
                            <span className={a.balance > 0 ? 'dash-owed' : ''}>{formatMoney(a.balance)}</span>])} />
                </div>
            </Card>

            {data.people && (
                <Card title="Sales team" tools={<Link className="dash-link" to={`${base}/sales`}>Open Sales Team <ArrowRight size={14} /></Link>}>
                    <div className="dash-table dash-people">
                        <Table empty="No sales logins yet." head={['Sales person', 'Accounts / limit', 'Trials', 'Closing', 'Collected']}
                            rows={data.people.map(p => [p._id, <><b>{p.name}</b><small>{p.email}</small></>, `${p.stats.clients} / ${p.stats.clientLimit}`, p.stats.trials, formatMoney(p.stats.totalAmount), formatMoney(p.stats.received)])} />
                    </div>
                </Card>
            )}
        </div>
    )
}
