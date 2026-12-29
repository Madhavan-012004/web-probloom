// Main back office: sales logins, and everything done with them
import React, { useState, useEffect, useCallback } from 'react'
import api from '../api/client.js'
import { Shell, Modal, FieldGrid, ClientTable, ActivityTable, formatMoney, errorText } from './SalesShared.jsx'

const limitField = ['clientLimit', 'How many accounts they may create', { type: 'number', min: 0, required: true }]

function PersonForm({ person, onSaved, onClose }) {
    const [values, setValues] = useState(person
        ? { name: person.name, phone: person.phone || '', clientLimit: person.stats.clientLimit, password: '' }
        : { name: '', email: '', password: '', phone: '', clientLimit: 10 })
    const [busy, setBusy] = useState(false)
    const [error, setError] = useState('')

    const fields = [
        ['name', 'Name', { required: true }],
        ...(person ? [] : [['email', 'Login email', { type: 'email', required: true, autoComplete: 'off' }]]),
        ['password', person ? 'New password (leave empty to keep)' : 'Password (6+ characters)', { minLength: 6, required: !person, autoComplete: 'off' }],
        ['phone', 'Phone'],
        limitField,
    ]

    const submit = async (e) => {
        e.preventDefault()
        setBusy(true)
        setError('')
        try {
            if (person) await api.put(`/master/sales/${person._id}`, values)
            else await api.post('/master/sales', values)
            onSaved()
        } catch (err) {
            setError(errorText(err))
            setBusy(false)
        }
    }

    return (
        <Modal title={person ? 'Edit sales login' : 'New sales login'} note={person?.email} onClose={onClose}>
            <form onSubmit={submit}>
                <FieldGrid fields={fields} values={values} onChange={(name, value) => setValues(v => ({ ...v, [name]: value }))} />
                {error && <div className="hq-error-banner" style={{ marginTop: '1rem' }}>{error}</div>}
                <div className="hq-modal-footer" style={{ marginTop: '1.5rem' }}>
                    <button type="submit" className="hq-btn hq-btn-prime" disabled={busy}>{busy ? 'Saving...' : person ? 'Save' : 'Create login'}</button>
                </div>
            </form>
        </Modal>
    )
}

export default function SalesTeam() {
    const [people, setPeople] = useState([])
    const [loading, setLoading] = useState(true)
    const [error, setError] = useState('')
    const [form, setForm] = useState(null) // { person } — person is null for a new login
    const [detail, setDetail] = useState(null)

    const load = useCallback(async () => {
        try {
            const res = await api.get('/master/sales')
            setPeople(res.data.data)
            setError('')
        } catch (err) {
            setError(errorText(err))
        } finally {
            setLoading(false)
        }
    }, [])

    useEffect(() => { load() }, [load])

    const view = async (person) => {
        try {
            const res = await api.get(`/master/sales/${person._id}`)
            setDetail(res.data.data)
        } catch (err) {
            setError(errorText(err))
        }
    }

    const toggle = async (person) => {
        if (!window.confirm(`${person.isActive ? 'Suspend' : 'Reactivate'} the sales login of ${person.name}?`)) return
        try {
            await api.put(`/master/sales/${person._id}`, { isActive: !person.isActive })
            load()
        } catch (err) {
            setError(errorText(err))
        }
    }

    return (
        <Shell>
            {error && <div className="hq-error-banner">{error}</div>}

            <div className="hq-control-bar">
                <span className="hq-text-muted">Each sales person sees only the accounts they created.</span>
                <div className="hq-filters">
                    <button type="button" className="hq-btn hq-btn-outline" onClick={load}>Refresh</button>
                    <button type="button" className="hq-btn hq-btn-glow hq-btn-prime" onClick={() => setForm({ person: null })}>New sales login</button>
                </div>
            </div>

            <div className="hq-table-container">
                {!people.length ? (
                    <div className="hq-empty-state"><p>{loading ? 'Loading...' : 'No sales logins yet.'}</p></div>
                ) : (
                    <table className="hq-data-table">
                        <thead><tr><th>Sales person</th><th>State</th><th>Accounts / limit</th><th>Activity</th><th>Money</th><th>Actions</th></tr></thead>
                        <tbody>
                            {people.map(p => (
                                <tr key={p._id} className={p.isActive ? '' : 'hq-row-suspended'}>
                                    <td>
                                        <div className="hq-tenant-name">{p.name}</div>
                                        <div className="hq-tenant-sub">{p.email}</div>
                                        {p.phone && <div className="hq-tenant-sub">{p.phone}</div>}
                                    </td>
                                    <td><span className={`hq-badge ${p.isActive ? 'hq-badge-active' : ''}`}>{p.isActive ? 'Active' : 'Suspended'}</span></td>
                                    <td>
                                        <div>{p.stats.clients} / {p.stats.clientLimit}</div>
                                        <div className="hq-tenant-sub">{p.stats.cloud} cloud · {p.stats.onprime} onprime</div>
                                    </td>
                                    <td>
                                        <div>{p.stats.licenses} license(s)</div>
                                        <div className="hq-tenant-sub">{p.stats.transactions} transaction(s)</div>
                                    </td>
                                    <td className="console-nowrap">
                                        <div>Closing {formatMoney(p.stats.totalAmount)}</div>
                                        <div className="hq-tenant-sub">Received {formatMoney(p.stats.received)}</div>
                                        <div className="hq-tenant-sub">Balance due {formatMoney(p.stats.balanceDue ?? Math.max(0, p.stats.totalAmount - p.stats.received))}</div>
                                    </td>
                                    <td>
                                        <div className="hq-action-stack">
                                            <button type="button" className="hq-act-btn hq-btn-outline" onClick={() => view(p)}>View</button>
                                            <button type="button" className="hq-act-btn hq-btn-renew" onClick={() => setForm({ person: p })}>Edit</button>
                                            <button type="button" className="hq-act-btn hq-btn-suspend" onClick={() => toggle(p)}>{p.isActive ? 'Suspend' : 'Reactivate'}</button>
                                        </div>
                                    </td>
                                </tr>
                            ))}
                        </tbody>
                    </table>
                )}
            </div>

            {form && <PersonForm person={form.person} onClose={() => setForm(null)} onSaved={() => { setForm(null); load() }} />}

            {detail && (
                <Modal wide title={detail.person.name} note={`${detail.person.email} · ${detail.person.stats.clients} of ${detail.person.stats.clientLimit} accounts used`} onClose={() => setDetail(null)}>
                    <h4>Accounts they created</h4>
                    <ClientTable clients={detail.clients} />
                    <h4 style={{ marginTop: '1.5rem' }}>Transactions</h4>
                    <ActivityTable activity={detail.activity} />
                </Modal>
            )}
        </Shell>
    )
}
