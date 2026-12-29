import React, { useState, useEffect, useCallback } from 'react'
import emailjs from '@emailjs/browser'
import { Capacitor } from '@capacitor/core'
import api from '../api/client.js'
import { useNavigate, useSearchParams } from 'react-router-dom'
import AccountForm, { randomPassword } from '../console/AccountForm.jsx'
import { POS_TYPES } from '../utils/posTypes.js'
import { saveFileAndroid } from '../utils/capacitorDownload.js'
import { Shell, Modal, FieldGrid, ClientTable, formatDate, errorText } from './SalesShared.jsx'

const number = { type: 'number', min: 0, step: 'any' }
const limit = { type: 'number', min: 1, max: 100 }

const TERM_FIELDS = [
    ['preferredPosMode', 'Shop type (POS)', { options: POS_TYPES }],
    ['allPosLayouts', 'All POS layouts', { options: [['false', 'Off: only this shop type'], ['true', 'On: shop can switch layouts']] }],
    ['totalAmount', 'Closing amount (₹)', number],
    ['advanceAmount', 'Advance received (₹)', number],
    ['maxEmployees', 'Max staff / billers', limit],
    ['maxDevices', 'Max devices', limit],
]

const BUSINESS_FIELDS = [
    ['gstNumber', 'GSTIN', { maxLength: 15 }],
    ['address', 'Address', { maxLength: 255, wide: true }],
]

const DATE_FIELDS = [
    ['change', 'Change', { options: [['7', 'Add 7 days'], ['15', 'Add 15 days'], ['30', 'Add 30 days'], ['date', 'Pick an exact date']] }],
    ['expiresOn', 'Exact end date (if picking one)', { type: 'date' }],
]

const EDIT_FIELDS = [
    ['phone', 'Phone'],
    ...BUSINESS_FIELDS,
    ...TERM_FIELDS.slice(0, 4),
    ['amountPaid', 'Later payments received (₹)', number],
    ...TERM_FIELDS.slice(4),
]

const RENEW_FIELDS = [
    ['charge', 'Renewal closing amount (₹)', number],
    ['paid', 'Received now (₹)', number],
]

/** One modal for create, edit and renew: they differ only in fields and request. */
function FormModal({ title, note, fields, initial, submitLabel, onSubmit, onClose }) {
    const [values, setValues] = useState(initial)
    const [busy, setBusy] = useState(false)
    const [error, setError] = useState('')

    const submit = async (e) => {
        e.preventDefault()
        setBusy(true)
        setError('')
        try {
            await onSubmit(values)
        } catch (err) {
            setError(errorText(err))
            setBusy(false)
        }
    }

    return (
        <Modal title={title} note={note} onClose={onClose}>
            <form onSubmit={submit}>
                <FieldGrid fields={fields} values={values} onChange={(name, value) => setValues(v => ({ ...v, [name]: value }))} />
                {error && <div className="hq-error-banner" style={{ marginTop: '1rem' }}>{error}</div>}
                <div className="hq-modal-footer" style={{ marginTop: '1.5rem' }}>
                    <button type="submit" className="hq-btn hq-btn-prime" disabled={busy}>{busy ? 'Saving...' : submitLabel}</button>
                </div>
            </form>
        </Modal>
    )
}

async function saveLicenseFile(content, filename) {
    if (Capacitor.isNativePlatform()) return saveFileAndroid(btoa(content), filename)
    const url = URL.createObjectURL(new Blob([content], { type: 'text/plain' }))
    const a = document.createElement('a')
    a.href = url
    a.download = filename
    document.body.appendChild(a)
    a.click()
    a.remove()
    URL.revokeObjectURL(url)
}

function LicenseModal({ client, onDone, onClose }) {
    const [file, setFile] = useState(null)
    const [busy, setBusy] = useState(false)
    const [result, setResult] = useState(null)

    const generate = async () => {
        setBusy(true)
        setResult(null)
        try {
            const form = new FormData()
            form.append('file', file)
            const res = await api.post(`/sales/clients/${client._id}/license`, form)
            const { licenseB64, email, generatedPassword, customerName, expiryDate } = res.data.data

            // Same mail template as the main back office
            let mail = `Also emailed to ${email}.`
            try {
                await emailjs.send('service_oblwsjg', 'template_aalh1yb', {
                    to_email: email,
                    customer_name: customerName,
                    generated_password: generatedPassword,
                    license_file: licenseB64,
                    expiry_date: expiryDate
                }, 'Vjm57tVlA_OAiZ1H8')
            } catch {
                mail = 'The email could not be sent, so give the file to the customer yourself.'
            }
            await saveLicenseFile(licenseB64, `license_${customerName.replace(/\s+/g, '_')}.lic`)
            // Stays on screen: this password is not shown again
            setResult({ ok: true, text: `License saved. ${mail} Sign-in on their machine: ${email} / ${generatedPassword}` })
            onDone()
        } catch (err) {
            setResult({ ok: false, text: errorText(err) })
        } finally {
            setBusy(false)
        }
    }

    return (
        <Modal title="Offline license" note={`${client.restaurantName} · valid till ${formatDate(client.expiresAt)}`} onClose={onClose}>
            <label className="hq-offline-label" htmlFor="sales-machine-req">Upload the customer's machine.req</label>
            <input id="sales-machine-req" className="hq-offline-input" type="file" accept=".req,.json" onChange={e => { setFile(e.target.files[0] || null); setResult(null) }} />
            {result && <div className={`hq-offline-result ${result.ok ? 'success' : 'error'}`} style={{ marginTop: '1rem' }}>{result.text}</div>}
            <div className="hq-modal-footer" style={{ marginTop: '1.5rem' }}>
                <button type="button" className="hq-btn hq-btn-prime" onClick={generate} disabled={!file || busy}>{busy ? 'Generating...' : 'Generate license'}</button>
            </div>
        </Modal>
    )
}

/** Deleting takes two separate confirmations. */
function DeleteModal({ client, onConfirm, onClose }) {
    const [sure, setSure] = useState(false)
    const [busy, setBusy] = useState(false)
    const [error, setError] = useState('')

    const remove = async () => {
        setBusy(true)
        setError('')
        try {
            await onConfirm()
        } catch (err) {
            setError(errorText(err))
            setBusy(false)
        }
    }

    return (
        <Modal title={sure ? 'Confirm again (2 of 2)' : 'Delete account (1 of 2)'} note={`${client.restaurantName} · ${client.email}`} onClose={onClose}>
            <p>{sure
                ? `Last check: delete ${client.restaurantName} now? You cannot undo this yourself.`
                : `Do you want to delete ${client.restaurantName}? The shop and its staff will no longer be able to sign in.`}</p>
            {error && <div className="hq-error-banner">{error}</div>}
            <div className="hq-modal-footer" style={{ marginTop: '1.5rem' }}>
                <button type="button" className="hq-btn hq-btn-outline" onClick={onClose}>Cancel</button>
                {sure
                    ? <button key="delete" type="button" className="hq-btn console-danger" onClick={remove} disabled={busy}>{busy ? 'Deleting...' : 'Yes, delete'}</button>
                    : <button key="continue" type="button" className="hq-btn hq-btn-prime" onClick={() => setSure(true)}>Continue</button>}
            </div>
        </Modal>
    )
}

/** For an owner who cannot use "Forgot password": set a new one and read it out to them. */
function PasswordModal({ client, onClose }) {
    const [password, setPassword] = useState(randomPassword)
    const [busy, setBusy] = useState(false)
    const [done, setDone] = useState(false)
    const [error, setError] = useState('')

    const submit = async (e) => {
        e.preventDefault()
        setBusy(true)
        setError('')
        try {
            await api.put(`/sales/clients/${client._id}/password`, { password })
            setDone(true)
        } catch (err) {
            setError(errorText(err))
        }
        setBusy(false)
    }

    return (
        <Modal title="Reset owner password" note={`${client.restaurantName} · ${client.email}`} onClose={onClose}>
            {done ? (
                <p>Password changed. Give it to the shop owner now, it is not shown again: <strong className="console-mono">{password}</strong></p>
            ) : (
                <form onSubmit={submit}>
                    <FieldGrid fields={[['password', 'New password', { minLength: 6, required: true, wide: true }]]} values={{ password }} onChange={(_, value) => setPassword(value)} />
                    {error && <div className="hq-error-banner" style={{ marginTop: '1rem' }}>{error}</div>}
                    <div className="hq-modal-footer" style={{ marginTop: '1.5rem' }}>
                        <button type="submit" className="hq-btn hq-btn-prime" disabled={busy}>{busy ? 'Saving...' : 'Reset password'}</button>
                    </div>
                </form>
            )}
        </Modal>
    )
}

export function SalesNewAccount() {
    const navigate = useNavigate()
    const [searchParams] = useSearchParams()
    const back = () => navigate('/sales-hq/accounts')

    return (
        <Shell>
            <AccountForm
                emailOnly
                initialType={searchParams.get('type')}
                onCreate={async (type, body) => (await api.post('/sales/clients', { ...body, type })).data.data}
                onDone={back}
                onCancel={back}
            />
        </Shell>
    )
}

export default function SalesBackoffice() {
    const navigate = useNavigate()
    const [data, setData] = useState(null)
    const [error, setError] = useState('')
    const [modal, setModal] = useState(null)

    const load = useCallback(async () => {
        try {
            const res = await api.get('/sales/dashboard')
            setData(res.data.data)
            setError('')
        } catch (err) {
            setError(err.response?.status === 403
                ? 'This sales account is not active. Contact the main back office.'
                : errorText(err))
        }
    }, [])

    useEffect(() => { load() }, [load])

    const stats = data?.stats || {}
    const full = data && stats.clients >= stats.clientLimit
    const close = () => setModal(null)
    const saved = async (request) => {
        await request
        close()
        load()
    }

    const newAccount = (type) => navigate(`/sales-hq/new?type=${type}`)

    return (
        <Shell>
            {error && <div className="hq-error-banner">{error}</div>}

            <div className="hq-control-bar">
                <span className="hq-text-muted">{data && `${stats.clients} of ${stats.clientLimit} accounts used. `}{full ? 'Ask the main back office to raise the limit.' : ''}</span>
                <div className="hq-filters">
                    <button type="button" className="hq-btn hq-btn-glow hq-btn-digital" disabled={!data || full} onClick={() => newAccount('digital')}>New Cloud account</button>
                    <button type="button" className="hq-btn hq-btn-glow hq-btn-prime" disabled={!data || full} onClick={() => newAccount('prime')}>New Onprime (offline) account</button>
                </div>
            </div>

            <ClientTable clients={data?.clients || []} actions={c => <>
                <button type="button" className="hq-act-btn hq-btn-outline" onClick={() => setModal({ kind: 'edit', client: c })}>Edit</button>
                <button type="button" className="hq-act-btn hq-btn-renew" onClick={() => setModal({ kind: 'renew', client: c })}>Renew</button>
                <button type="button" className="hq-act-btn hq-btn-outline" onClick={() => setModal({ kind: 'date', client: c })}>Change date</button>
                {c.licenseType === 'prime' && <button type="button" className="hq-act-btn hq-btn-prime" onClick={() => setModal({ kind: 'license', client: c })}>Offline license</button>}
                <button type="button" className="hq-act-btn hq-btn-outline" onClick={() => setModal({ kind: 'password', client: c })}>Reset password</button>
                <button type="button" className="hq-act-btn hq-btn-delete" onClick={() => setModal({ kind: 'delete', client: c })}>Delete</button>
            </>} />

            {modal?.kind === 'edit' && (
                <FormModal
                    title="Edit account"
                    note={modal.client.restaurantName}
                    fields={EDIT_FIELDS}
                    initial={{ ...modal.client, preferredPosMode: modal.client.preferredPosMode || 'restaurant', allPosLayouts: String(!!modal.client.allPosLayouts) }}
                    submitLabel="Save"
                    onClose={close}
                    onSubmit={values => saved(api.put(`/sales/clients/${modal.client._id}`, values))}
                />
            )}
            {modal?.kind === 'renew' && (
                <FormModal
                    title="Renew for 1 year"
                    note={`${modal.client.restaurantName} · valid till ${formatDate(modal.client.expiresAt)}`}
                    fields={RENEW_FIELDS}
                    initial={{ charge: '', paid: '' }}
                    submitLabel="Renew"
                    onClose={close}
                    onSubmit={values => saved(api.put(`/sales/clients/${modal.client._id}/renew`, values))}
                />
            )}
            {modal?.kind === 'date' && (
                <FormModal
                    title="Change end date"
                    note={`${modal.client.restaurantName} · valid till ${formatDate(modal.client.expiresAt)}${modal.client.hasLicense ? ' · an installed offline license keeps its old date until you generate a new one' : ''}`}
                    fields={DATE_FIELDS}
                    initial={{ change: '7', expiresOn: '' }}
                    submitLabel="Change date"
                    onClose={close}
                    onSubmit={({ change, expiresOn }) => saved(api.put(`/sales/clients/${modal.client._id}/validity`,
                        change === 'date' ? { expiresOn } : { addDays: change }))}
                />
            )}
            {modal?.kind === 'password' && <PasswordModal client={modal.client} onClose={close} />}
            {modal?.kind === 'delete' && <DeleteModal client={modal.client} onClose={close} onConfirm={() => saved(api.delete(`/sales/clients/${modal.client._id}`))} />}
            {modal?.kind === 'license' && <LicenseModal client={modal.client} onDone={load} onClose={close} />}
        </Shell>
    )
}
