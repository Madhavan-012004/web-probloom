import React, { useState } from 'react'
import { useConsoleData } from './data.js'
import { Card, Table, SearchBox, StatusPill, matches, accountCell, validityCell, downloadCsv } from './ui.jsx'
import { formatDate } from '../pages/SalesShared.jsx'
import { OfflineLicenseGenerator } from '../pages/MasterBackoffice.jsx'

const usage = (used, max) => max
    ? <span className={`console-pill ${used >= max ? 'red' : 'green'}`}>{used} / {max}</span>
    : <span className="console-pill gray">{used} · no limit</span>

export default function LicencesPage({ scope }) {
    const { data, error, reload } = useConsoleData(scope)
    const [query, setQuery] = useState('')
    const [status, setStatus] = useState('')

    if (error) return <div className="console-body"><div className="console-attention">{error}</div></div>
    if (!data) return <div className="console-body"><div className="console-empty">Loading...</div></div>

    // Soonest to end first
    const list = data.accounts
        .filter(a => (!status || a.status === status) && matches(query, a.shop, a.email, a.owner, a.sales))
        .sort((x, y) => new Date(x.expiresAt || 8e15) - new Date(y.expiresAt || 8e15))

    const exportCsv = () => downloadCsv('probloom-licences.csv',
        ['Shop', 'Email', 'Type', 'State', 'Valid till', 'Staff', 'Staff limit', 'Devices', 'Device limit', 'Sales person'],
        list.map(a => [a.shop, a.email, a.type, a.status, formatDate(a.expiresAt), a.staff, a.maxStaff, a.devices, a.maxDevices, a.sales]))

    return (
        <div className="console-body">
            {scope === 'hq' && <div className="hq-layout"><OfflineLicenseGenerator refreshList={reload} /></div>}
            <Card title={`Licences (${list.length})`} tools={<>
                <select className="console-input" aria-label="State" value={status} onChange={e => setStatus(e.target.value)}>
                    <option value="">All states</option>
                    {['Active', 'Trial', 'Expiring', 'Expired', 'Suspended', 'Deleted'].map(s => <option key={s}>{s}</option>)}
                </select>
                <SearchBox value={query} onChange={setQuery} />
                <button type="button" className="console-input" onClick={exportCsv}>Export CSV</button>
            </>}>
                <Table empty="No accounts match." head={['Account', 'Type', 'State', 'Valid till', 'Staff', 'Devices', 'Offline license']}
                    rows={list.map(a => [a.id, accountCell(a), a.type, <StatusPill status={a.status} />, validityCell(a),
                        usage(a.staff, a.maxStaff), usage(a.devices, a.maxDevices),
                        a.type === 'Onprime' ? (a.hasLicense ? 'Issued' : 'Not yet') : '—'])} />
            </Card>
        </div>
    )
}
