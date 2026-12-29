// Pieces used by both the sales back office and the main back office's "Sales Team" page
import React from 'react'
import './MasterBackoffice.css'

export const formatDate = (d) => d ? new Date(d).toLocaleDateString('en-IN', { day: '2-digit', month: 'short', year: 'numeric' }) : '—'
export const formatMoney = (n) => `₹${Number(n || 0).toLocaleString('en-IN', { maximumFractionDigits: 2 })}`
export const errorText = (err) => err.response?.data?.message
    || (err.response ? `Request failed (HTTP ${err.response.status})` : 'Cannot reach the server.')

export function Shell({ children }) {
    return (
        <div className="hq-layout">
            <main className="hq-main">{children}</main>
        </div>
    )
}

export function Modal({ title, note, wide, onClose, children }) {
    return (
        <div className="hq-modal-overlay">
            <div className={`hq-modal ${wide ? 'hq-modal-xl' : 'hq-modal-lg'}`}>
                <div className="hq-modal-header border-bottom" style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', gap: '1rem' }}>
                    <div>
                        <h3 className="hq-modal-title">{title}</h3>
                        {note && <p className="hq-text-muted">{note}</p>}
                    </div>
                    <button type="button" className="hq-btn hq-btn-outline" onClick={onClose}>Close</button>
                </div>
                <div className="hq-modal-body" style={{ maxHeight: '70vh', overflowY: 'auto' }}>{children}</div>
            </div>
        </div>
    )
}

/** fields: [name, label, inputProps]. `options` in inputProps renders a select. */
export function FieldGrid({ fields, values, onChange }) {
    return (
        <div className="hq-input-grid">
            {fields.map(([name, label, props = {}]) => {
                const { options, wide, ...input } = props
                const id = `sales-field-${name}`
                return (
                    <div className={`hq-input-group ${wide ? 'console-wide' : ''}`} key={name}>
                        <label htmlFor={id}>{label}</label>
                        {options ? (
                            <select id={id} value={values[name] ?? ''} onChange={e => onChange(name, e.target.value)}>
                                {options.map(([value, text]) => <option key={value} value={value}>{text}</option>)}
                            </select>
                        ) : (
                            <input id={id} value={values[name] ?? ''} onChange={e => onChange(name, e.target.value)} {...input} />
                        )}
                    </div>
                )
            })}
        </div>
    )
}

function AccessBadge({ client }) {
    if (client.deletedAt) return <div className="hq-badge hq-badge-expired"><div className="hq-dot" />Deleted</div>
    if (!client.isActive) return <div className="hq-badge hq-badge-inactive"><div className="hq-dot" />Suspended</div>
    if (client.expiresAt && new Date(client.expiresAt) < new Date()) return <div className="hq-badge hq-badge-expired"><div className="hq-dot" />Expired</div>
    if (client.trial) return <div className="hq-badge hq-badge-warning"><div className="hq-dot" />Trial</div>
    return <div className="hq-badge hq-badge-active"><div className="hq-dot" />Active</div>
}

export function ClientTable({ clients, actions }) {
    if (!clients.length) return <div className="hq-table-container"><div className="hq-empty-state"><p>No accounts yet.</p></div></div>
    return (
        <div className="hq-table-container">
            <table className="hq-data-table">
                <thead>
                    <tr>
                        <th>Account</th><th>Type</th><th>State</th><th>Valid till</th><th>Money</th><th>Limits</th>
                        {actions && <th>Actions</th>}
                    </tr>
                </thead>
                <tbody>
                    {clients.map(c => (
                        <tr key={c._id}>
                            <td>
                                <div className="hq-tenant-name">{c.restaurantName}</div>
                                <div className="hq-tenant-sub">{c.email}</div>
                                <div className="hq-tenant-sub">{c.name}{c.phone ? ` · ${c.phone}` : ''}</div>
                            </td>
                            <td>
                                {c.licenseType === 'prime' ? 'Onprime' : 'Cloud'}
                                {c.licenseType === 'prime' && <div className="hq-tenant-sub">{c.hasLicense ? 'License issued' : 'No license yet'}</div>}
                            </td>
                            <td><AccessBadge client={c} /></td>
                            <td>{formatDate(c.expiresAt)}</td>
                            <td className="console-nowrap">
                                <div>Closing {formatMoney(c.totalAmount)}</div>
                                <div className="hq-tenant-sub">Received {formatMoney((c.advanceAmount || 0) + (c.amountPaid || 0))}</div>
                                <div className="hq-tenant-sub">Balance due {formatMoney(Math.max(0, (c.totalAmount || 0) - (c.advanceAmount || 0) - (c.amountPaid || 0)))}</div>
                            </td>
                            <td className="console-nowrap">
                                <div className="hq-tenant-sub">{c.staffCount} / {c.maxEmployees ?? '∞'} staff</div>
                                <div className="hq-tenant-sub">{c.deviceCount} / {c.maxDevices ?? '∞'} devices</div>
                            </td>
                            {actions && <td><div className="hq-action-stack">{actions(c)}</div></td>}
                        </tr>
                    ))}
                </tbody>
            </table>
        </div>
    )
}

export const ACTION_LABELS = {
    CLIENT_CREATED: 'Account created',
    CLIENT_UPDATED: 'Details updated',
    RENEWED: 'Renewed',
    LICENSE_GENERATED: 'License generated',
    CLIENT_DELETED: 'Account deleted',
    VALIDITY_CHANGED: 'Date changed',
}

export function ActivityTable({ activity }) {
    if (!activity.length) return <div className="hq-table-container"><div className="hq-empty-state"><p>No transactions yet.</p></div></div>
    return (
        <div className="hq-table-container">
            <table className="hq-data-table">
                <thead><tr><th>When</th><th>What</th><th>Account</th><th>Money received</th><th>Details</th></tr></thead>
                <tbody>
                    {activity.map(a => (
                        <tr key={a._id}>
                            <td>{new Date(a.createdAt).toLocaleString('en-IN', { dateStyle: 'medium', timeStyle: 'short' })}</td>
                            <td>{ACTION_LABELS[a.action] || a.action}</td>
                            <td>
                                <div className="hq-tenant-name">{a.clientName}</div>
                                <div className="hq-tenant-sub">{a.clientEmail}</div>
                            </td>
                            <td>{a.amount ? formatMoney(a.amount) : '—'}</td>
                            <td><span className="hq-tenant-sub">{a.detail}</span></td>
                        </tr>
                    ))}
                </tbody>
            </table>
        </div>
    )
}
