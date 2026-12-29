import React, { useState } from 'react'
import api from '../api/client.js'
import { useConsoleData, moneyTotals, balanceDue, splitCollected } from './data.js'
import { Stat, Card, Table, SearchBox, StatusPill, matches, accountCell, downloadCsv } from './ui.jsx'
import { formatMoney, errorText } from '../pages/SalesShared.jsx'

export default function FinancePage({ scope }) {
    const { data, error, reload } = useConsoleData(scope)
    const [query, setQuery] = useState('')
    const [dueOnly, setDueOnly] = useState(false)
    const [drafts, setDrafts] = useState({})
    const [busy, setBusy] = useState(null)
    const [notice, setNotice] = useState(null)

    if (!data) return <div className="console-body"><div className={error ? 'console-attention' : 'console-empty'}>{error || 'Loading...'}</div></div>

    const money = moneyTotals(data)
    const list = data.accounts
        .filter(a => (!dueOnly || a.balance > 0) && matches(query, a.shop, a.email, a.owner, a.sales))
        .sort((x, y) => y.balance - x.balance)

    const drop = id => setDrafts(({ [id]: _, ...rest }) => rest)

    const save = async (a) => {
        const draft = drafts[a.id]
        const body = {}
        const closing = draft.closing === undefined ? a.closing : Number(draft.closing || 0)
        const received = draft.received === undefined ? a.received : Number(draft.received || 0)
        if (closing < 0 || received < 0) return setNotice({ bad: true, text: 'Amounts cannot be negative.' })
        if (closing !== a.closing) body.totalAmount = closing
        if (received !== a.received) Object.assign(body, splitCollected(received, a.advance))
        if (!Object.keys(body).length) return drop(a.id)

        setBusy(a.id)
        setNotice(null)
        try {
            const res = await api.put(scope === 'hq' ? `/master/clients/${a.id}` : `/sales/clients/${a.id}`, body)
            if (res.data?.success === false) throw new Error('Cannot reach the server.')
            await reload()
            drop(a.id)
            setNotice({ text: `${a.shop}: saved.` })
        } catch (err) {
            setNotice({ bad: true, text: `${a.shop}: not saved. ${err.response ? errorText(err) : 'Cannot reach the server.'}` })
        } finally {
            setBusy(null)
        }
    }

    const amount = (a, key) => {
        // A sales person cannot change an account that has been deleted
        if (scope !== 'hq' && a.deleted) return formatMoney(a[key === 'closing' ? 'closing' : 'received'])
        return <input type="number" min="0" step="any" className="console-input console-money"
            aria-label={`${key === 'closing' ? 'Closing amount' : 'Collected amount'} of ${a.shop}`}
            value={drafts[a.id]?.[key] ?? a[key]} disabled={busy === a.id}
            onChange={e => setDrafts(d => ({ ...d, [a.id]: { ...d[a.id], [key]: e.target.value } }))}
            onKeyDown={e => e.key === 'Enter' && drafts[a.id] && save(a)} />
    }

    const actions = a => drafts[a.id] && <span className="console-tools">
        <button type="button" className="console-input" onClick={() => save(a)} disabled={busy === a.id}>{busy === a.id ? 'Saving...' : 'Save'}</button>
        <button type="button" className="console-input" onClick={() => drop(a.id)} disabled={busy === a.id}>Cancel</button>
    </span>

    const exportCsv = () => downloadCsv('probloom-finance.csv',
        ['Shop', 'Email', 'Sales person', 'State', 'Closing amount', 'Collected', 'Balance due'],
        list.map(a => [a.shop, a.email, a.sales, a.status, a.closing, a.received, a.balance]))

    return (
        <div className="console-body">
            {error && <div className="console-attention">{error}</div>}
            <div className="console-stats dash-kpis">
                <Stat label="Closing amount" tone="#065f46" value={formatMoney(money.closing)} />
                <Stat label="Collected" tone="#16a34a" value={formatMoney(money.received)} />
                <Stat label="Balance due" tone="#b45309" value={formatMoney(money.balance)} />
            </div>

            {data.people && (
                <Card title="By sales person">
                    <Table empty="No sales logins yet." head={['Sales person', 'Closing', 'Collected', 'Balance due']}
                        rows={data.people.map(p => [p._id, <b>{p.name}</b>, formatMoney(p.stats.totalAmount), formatMoney(p.stats.received),
                            formatMoney(p.stats.balanceDue ?? balanceDue(p.stats.totalAmount, p.stats.received))])} />
                </Card>
            )}

            {notice && <p className={notice.bad ? 'console-bad' : 'console-ok'} role="status">{notice.text}</p>}

            <Card title={`By account (${list.length})`} tools={<>
                <label className="console-tools"><input type="checkbox" checked={dueOnly} onChange={e => setDueOnly(e.target.checked)} /> Balance due only</label>
                <SearchBox value={query} onChange={setQuery} />
                <button type="button" className="console-input" onClick={exportCsv}>Export CSV</button>
            </>}>
                <Table empty="No accounts match." head={['Account', 'State', 'Closing (₹)', 'Collected (₹)', 'Balance due', '']}
                    rows={list.map(a => [a.id, accountCell(a), <StatusPill status={a.status} />, amount(a, 'closing'), amount(a, 'received'), formatMoney(a.balance), actions(a)])} />
            </Card>
        </div>
    )
}
