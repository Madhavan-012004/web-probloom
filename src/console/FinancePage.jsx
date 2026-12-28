import React, { useState } from 'react'
import { useConsoleData, moneyTotals } from './data.js'
import { Stat, Card, Table, SearchBox, StatusPill, matches, accountCell, downloadCsv } from './ui.jsx'
import { formatMoney } from '../pages/SalesShared.jsx'

export default function FinancePage({ scope }) {
    const { data, error } = useConsoleData(scope)
    const [query, setQuery] = useState('')
    const [dueOnly, setDueOnly] = useState(false)

    if (error) return <div className="console-body"><div className="console-attention">{error}</div></div>
    if (!data) return <div className="console-body"><div className="console-empty">Loading...</div></div>

    const money = moneyTotals(data)
    const list = data.accounts
        .filter(a => (!dueOnly || a.balance > 0) && matches(query, a.shop, a.email, a.owner, a.sales))
        .sort((x, y) => y.balance - x.balance)

    const exportCsv = () => downloadCsv('probloom-finance.csv',
        ['Shop', 'Email', 'Sales person', 'State', 'Closing amount', 'Collected', 'Balance', 'Wages'],
        list.map(a => [a.shop, a.email, a.sales, a.status, a.closing, a.received, a.balance, a.wages]))

    return (
        <div className="console-body">
            <div className="console-stats">
                <Stat label="Closing amount" tone="#065f46" value={formatMoney(money.closing)} />
                <Stat label="Collected" tone="#16a34a" value={formatMoney(money.received)} />
                <Stat label="Balance due" tone="#b45309" value={formatMoney(money.balance)} />
                <Stat label="Wages" tone="#7c3aed" value={formatMoney(money.wages)} />
            </div>

            {data.people && (
                <Card title="By sales person">
                    <Table empty="No sales logins yet." head={['Sales person', 'Closing', 'Collected', 'Balance', 'Wages']}
                        rows={data.people.map(p => [p._id, <b>{p.name}</b>, formatMoney(p.stats.totalAmount), formatMoney(p.stats.received),
                            formatMoney(p.stats.totalAmount - p.stats.received), formatMoney(p.stats.wages)])} />
                </Card>
            )}

            <Card title={`By account (${list.length})`} tools={<>
                <label className="console-tools"><input type="checkbox" checked={dueOnly} onChange={e => setDueOnly(e.target.checked)} /> Balance due only</label>
                <SearchBox value={query} onChange={setQuery} />
                <button type="button" className="console-input" onClick={exportCsv}>Export CSV</button>
            </>}>
                <Table empty="No accounts match." head={['Account', 'State', 'Closing', 'Collected', 'Balance', 'Wages']}
                    rows={list.map(a => [a.id, accountCell(a), <StatusPill status={a.status} />, formatMoney(a.closing), formatMoney(a.received), formatMoney(a.balance), formatMoney(a.wages)])} />
            </Card>
        </div>
    )
}
