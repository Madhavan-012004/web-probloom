import React, { useState } from 'react'
import { useConsoleData } from './data.js'
import { Card, Table, SearchBox, matches, downloadCsv } from './ui.jsx'
import { formatMoney, ACTION_LABELS } from '../pages/SalesShared.jsx'

const when = d => new Date(d).toLocaleString('en-IN', { dateStyle: 'medium', timeStyle: 'short' })

export default function ActivityPage({ scope }) {
    const { data, error } = useConsoleData(scope)
    const [query, setQuery] = useState('')
    const [action, setAction] = useState('')

    if (error) return <div className="console-body"><div className="console-attention">{error}</div></div>
    if (!data) return <div className="console-body"><div className="console-empty">Loading...</div></div>

    const hq = scope === 'hq'
    const list = data.activity.filter(a => (!action || a.action === action)
        && matches(query, a.clientName, a.clientEmail, a.salesPersonName, a.detail))

    const exportCsv = () => downloadCsv('probloom-activity.csv',
        ['When', ...(hq ? ['Sales person'] : []), 'What', 'Account', 'Email', 'Money received', 'Details'],
        list.map(a => [when(a.createdAt), ...(hq ? [a.salesPersonName] : []), ACTION_LABELS[a.action] || a.action, a.clientName, a.clientEmail, a.amount || 0, a.detail]))

    return (
        <div className="console-body">
            <Card title={`Activity (${list.length})`} tools={<>
                <select className="console-input" aria-label="Kind" value={action} onChange={e => setAction(e.target.value)}>
                    <option value="">All activity</option>
                    {Object.entries(ACTION_LABELS).map(([value, label]) => <option key={value} value={value}>{label}</option>)}
                </select>
                <SearchBox value={query} onChange={setQuery} />
                <button type="button" className="console-input" onClick={exportCsv}>Export CSV</button>
            </>}>
                <Table empty="No activity to show." head={['When', ...(hq ? ['Sales person'] : []), 'What', 'Account', 'Money', 'Details']}
                    rows={list.map(a => [a._id, when(a.createdAt), ...(hq ? [a.salesPersonName || '—'] : []), ACTION_LABELS[a.action] || a.action,
                        <><b>{a.clientName}</b><small>{a.clientEmail}</small></>, a.amount ? formatMoney(a.amount) : '—', <small>{a.detail}</small>])} />
            </Card>
        </div>
    )
}
