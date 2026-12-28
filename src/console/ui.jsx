import React from 'react'
import { Capacitor } from '@capacitor/core'
import { saveFileAndroid } from '../utils/capacitorDownload.js'
import { formatDate } from '../pages/SalesShared.jsx'

const STATUS_TONE = { Active: 'green', Trial: 'blue', Expiring: 'amber', Expired: 'red', Suspended: 'gray', Deleted: 'gray' }

export const StatusPill = ({ status }) => <span className={`console-pill ${STATUS_TONE[status] || 'gray'}`}>{status}</span>

export function Stat({ label, value, tone, onClick, on }) {
    const Tag = onClick ? 'button' : 'div'
    return (
        <Tag type={onClick ? 'button' : undefined} className={`console-stat ${on ? 'on' : ''}`} style={{ '--tone': tone }} onClick={onClick} aria-pressed={onClick ? !!on : undefined}>
            <b>{value}</b>
            <span>{label}</span>
        </Tag>
    )
}

export function Card({ title, tools, children }) {
    return (
        <section className="console-card">
            <div className="console-card-head">
                <h3>{title}</h3>
                {tools && <div className="console-tools">{tools}</div>}
            </div>
            {children}
        </section>
    )
}

export function Table({ head, rows, empty }) {
    if (!rows.length) return <div className="console-empty">{empty}</div>
    return (
        <div className="console-scroll">
            <table className="console-table">
                <thead><tr>{head.map(h => <th key={h}>{h}</th>)}</tr></thead>
                <tbody>
                    {rows.map(([key, ...cells]) => <tr key={key}>{cells.map((cell, i) => <td key={i}>{cell}</td>)}</tr>)}
                </tbody>
            </table>
        </div>
    )
}

export const SearchBox = ({ value, onChange }) => (
    <input className="console-input" type="search" aria-label="Search" placeholder="Search..." value={value} onChange={e => onChange(e.target.value)} />
)

export const matches = (query, ...values) => !query || values.some(v => String(v || '').toLowerCase().includes(query.toLowerCase()))

export const accountCell = a => <><b>{a.shop}</b><small>{a.email}</small>{a.sales && <small>Sales: {a.sales}</small>}</>

export const validityCell = a => <>
    {formatDate(a.expiresAt)}
    {a.daysLeft !== null && <small>{a.daysLeft < 0 ? `${-a.daysLeft} days ago` : `${a.daysLeft} days left`}</small>}
</>

export async function downloadCsv(filename, head, rows) {
    // A leading = + - @ would run as a formula when the file is opened in a spreadsheet
    const cell = v => {
        const s = String(v ?? '')
        return `"${(/^[=+\-@]/.test(s) && typeof v !== 'number' ? `'${s}` : s).replace(/"/g, '""')}"`
    }
    const text = '\ufeff' + [head, ...rows].map(r => r.map(cell).join(',')).join('\r\n')
    if (Capacitor.isNativePlatform()) {
        const bytes = new TextEncoder().encode(text)
        return saveFileAndroid(btoa(Array.from(bytes, b => String.fromCharCode(b)).join('')), filename)
    }
    const url = URL.createObjectURL(new Blob([text], { type: 'text/csv;charset=utf-8' }))
    const a = document.createElement('a')
    a.href = url
    a.download = filename
    document.body.appendChild(a)
    a.click()
    a.remove()
    URL.revokeObjectURL(url)
}
