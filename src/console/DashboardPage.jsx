import React, { useState } from 'react'
import { Link } from 'react-router-dom'
import { useConsoleData, moneyTotals } from './data.js'
import { Stat, Card, Table, StatusPill, accountCell, validityCell } from './ui.jsx'
import { formatMoney } from '../pages/SalesShared.jsx'

const LISTS = [
    ['all', 'Accounts', '#0f766e', a => !a.deleted],
    ['active', 'Active', '#16a34a', a => a.status === 'Active' || a.status === 'Expiring' || a.status === 'Trial'],
    ['trial', 'On trial', '#2563eb', a => a.trial && !a.deleted],
    ['expiring', 'Expiring in 7 days', '#d97706', a => a.status === 'Expiring'],
    ['expired', 'Expired', '#dc2626', a => a.status === 'Expired'],
    ['closed', 'Suspended / deleted', '#6b7280', a => a.status === 'Suspended' || a.status === 'Deleted'],
    ['due', 'With balance due', '#b45309', a => !a.deleted && a.balance > 0],
]

export default function DashboardPage({ scope }) {
    const { data, error } = useConsoleData(scope)
    const [open, setOpen] = useState('all')
    const base = scope === 'hq' ? '/probloom-hq' : '/sales-hq'

    if (error) return <div className="console-body"><div className="console-attention">{error}</div></div>
    if (!data) return <div className="console-body"><div className="console-empty">Loading...</div></div>

    const money = moneyTotals(data)
    const rows = key => data.accounts.filter(LISTS.find(l => l[0] === key)[3])
    const full = data.accounts.filter(a => !a.deleted && ((a.maxStaff && a.staff >= a.maxStaff) || (a.maxDevices && a.devices >= a.maxDevices)))
    const alerts = [
        [rows('expired').length, 'account(s) have expired'],
        [rows('expiring').length, 'account(s) expire within 7 days'],
        [rows('due').length, `account(s) owe a balance`],
        [full.length, 'account(s) have used up their staff or device limit'],
    ].filter(([count]) => count > 0)
    const limit = data.totals?.clientLimit
    const [, openLabel] = LISTS.find(l => l[0] === open)

    return (
        <div className="console-body">
            {alerts.length > 0 && (
                <div className="console-attention">
                    <b>Needs attention</b>
                    {alerts.map(([count, text]) => <p key={text}><b>{count}</b> {text}</p>)}
                </div>
            )}

            <div className="console-stats">
                {LISTS.map(([key, label, tone]) => (
                    <Stat key={key} label={label} tone={tone} on={open === key} onClick={() => setOpen(key)}
                        value={key === 'all' && limit !== undefined ? `${rows(key).length} / ${limit}` : rows(key).length} />
                ))}
                <Stat label="Cloud / Onprime" tone="#0d9488" value={`${rows('all').filter(a => a.type === 'Cloud').length} / ${rows('all').filter(a => a.type === 'Onprime').length}`} />
            </div>

            <div className="console-stats">
                <Stat label="Closing amount" tone="#065f46" value={formatMoney(money.closing)} />
                <Stat label="Collected" tone="#16a34a" value={formatMoney(money.received)} />
                <Stat label="Balance due" tone="#b45309" value={formatMoney(money.balance)} />
                <Stat label="Wages" tone="#7c3aed" value={formatMoney(money.wages)} />
            </div>

            <Card title={openLabel} tools={<Link to={`${base}/accounts`}>Manage accounts</Link>}>
                <Table empty="Nothing in this list." head={['Account', 'Type', 'State', 'Valid till', 'Closing', 'Balance']}
                    rows={rows(open).map(a => [a.id, accountCell(a), a.type, <StatusPill status={a.status} />, validityCell(a), formatMoney(a.closing), formatMoney(a.balance)])} />
            </Card>

            {data.people && (
                <Card title="Sales team" tools={<Link to={`${base}/sales`}>Open Sales Team</Link>}>
                    <Table empty="No sales logins yet." head={['Sales person', 'Accounts / limit', 'Trials', 'Closing', 'Collected']}
                        rows={data.people.map(p => [p._id, <><b>{p.name}</b><small>{p.email}</small></>, `${p.stats.clients} / ${p.stats.clientLimit}`, p.stats.trials, formatMoney(p.stats.totalAmount), formatMoney(p.stats.received)])} />
                </Card>
            )}
        </div>
    )
}
