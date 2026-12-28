import React, { useState, useEffect, useCallback } from 'react'
import emailjs from '@emailjs/browser'
import { Capacitor } from '@capacitor/core'
import api from '../api/client.js'
import { saveFileAndroid } from '../utils/capacitorDownload.js'
import { Shell, Modal, FieldGrid, ClientTable, formatDate, errorText } from './SalesShared.jsx'

const LAYOUTS = [['restaurant', 'Restaurant / QSR'], ['supermarket', 'Supermarket POS'], ['tailor', 'Tailor / Clothing'], ['poultry', 'Poultry POS']]
const number = { type: 'number', min: 0, step: 'any' }
const limit = { type: 'number', min: 1, max: 100 }

const TERM_FIELDS = [
    ['appLayout', 'App layout', { options: LAYOUTS }],
    ['totalAmount', 'Closing amount (₹)', number],
    ['advanceAmount', 'Advance received (₹)', number],
    ['wages', 'Wages (₹)', number],
    ['maxEmployees', 'Max staff / billers', limit],
    ['maxDevices', 'Max devices', limit],
]

const VALIDITY = [['year', '1 year (paid)'], ['trial7', '7-day trial'], ['trial15', '15-day trial'], ['trial30', '30-day trial']]

const DATE_FIELDS = [
    ['change', 'Change', { options: [['7', 'Add 7 days'], ['15', 'Add 15 days'], ['30', 'Add 30 days'], ['date', 'Pick an exact date']] }],
    ['expiresOn', 'Exact end date (if picking one)', { type: 'date' }],
]

const CREATE_FIELDS = [
    ['restaurantName', 'Shop name', { required: true }],
    ['validity', 'Validity', { options: VALIDITY }],
    ['name', 'Owner name', { required: true }],
    ['email', 'Login email', { type: 'email', required: true, autoComplete: 'off' }],
    ['password', 'Password (6+ characters)', { type: 'text', minLength: 6, required: true, autoComplete: 'off' }],
    ['phone', 'Phone'],
    ...TERM_FIELDS,
]

const EDIT_FIELDS = [
    ['phone', 'Phone'],
    ...TERM_FIELDS.slice(0, 3),
    ['amountPaid', 'Later payments received (₹)', number],
    ...TERM_FIELDS.slice(3),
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

export default function SalesBackoffice() {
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

    const newAccount = (type) => setModal({ kind: 'create', type })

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
                <button type="button" className="hq-act-btn hq-btn-delete" onClick={() => setModal({ kind: 'delete', client: c })}>Delete</button>
            </>} />

            {modal?.kind === 'create' && (
                <FormModal
                    title={modal.type === 'prime' ? 'New Onprime (offline) account' : 'New Cloud account'}
                    fields={CREATE_FIELDS}
                    initial={{ validity: 'year', appLayout: 'restaurant', totalAmount: '', advanceAmount: '', wages: '', maxEmployees: 3, maxDevices: 3 }}
                    submitLabel="Create account"
                    onClose={close}
                    onSubmit={values => saved(api.post('/sales/clients', { ...values, type: modal.type }))}
                />
            )}
            {modal?.kind === 'edit' && (
                <FormModal
                    title="Edit account"
                    note={modal.client.restaurantName}
                    fields={EDIT_FIELDS}
                    initial={{ ...modal.client, appLayout: modal.client.appLayout || 'restaurant' }}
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
            {modal?.kind === 'delete' && <DeleteModal client={modal.client} onClose={close} onConfirm={() => saved(api.delete(`/sales/clients/${modal.client._id}`))} />}
            {modal?.kind === 'license' && <LicenseModal client={modal.client} onDone={load} onClose={close} />}
        </Shell>
    )
}
