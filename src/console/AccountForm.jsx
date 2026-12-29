// The full "New account" page, shared by the head office and the sales office
import React, { useState } from 'react'
import { AlertTriangle, Cloud, KeyRound } from 'lucide-react'
import { formatDate, formatMoney, errorText } from '../pages/SalesShared.jsx'
import { POS_TYPES, posTypeName } from '../utils/posTypes.js'

const TYPES = [
    ['digital', 'Cloud', 'Runs online. Data is stored on the ProBloom server.', Cloud],
    ['prime', 'Onprime (offline)', 'Runs on the shop’s own machine with a license file.', KeyRound],
]
const VALIDITY = [['year', '1 year', 'Paid', 0], ['trial7', '7 days', 'Trial', 7], ['trial15', '15 days', 'Trial', 15], ['trial30', '30 days', 'Trial', 30]]

const EMPTY = {
    restaurantName: '', preferredPosMode: 'restaurant', allPosLayouts: false, gstNumber: '', address: '',
    name: '', phone: '', email: '', password: '',
    validity: 'year', maxEmployees: '3', maxDevices: '3',
    totalAmount: '', advanceAmount: ''
}

const endDate = (validity) => {
    const days = VALIDITY.find(v => v[0] === validity)[3]
    const date = new Date()
    if (days) date.setDate(date.getDate() + days)
    else date.setFullYear(date.getFullYear() + 1)
    return date
}

export const randomPassword = () => {
    // No 0/O or 1/l/I, so it can be read out to the customer
    const chars = 'ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnpqrstuvwxyz23456789'
    return Array.from(crypto.getRandomValues(new Uint32Array(10)), n => chars[n % chars.length]).join('')
}

/** An older server ignores the newer details; name the ones it did not keep. */
const notSaved = (sent, saved = {}) => [
    sent.address && saved.address !== sent.address && 'address',
    sent.gstNumber && saved.gstNumber !== sent.gstNumber && 'GSTIN',
    sent.preferredPosMode !== 'restaurant' && saved.preferredPosMode !== sent.preferredPosMode && 'shop type',
    sent.allPosLayouts && !saved.allPosLayouts && 'all POS layouts',
    sent.validity !== 'year' && !saved.trial && 'trial period (it was created for 1 year)',
    saved.maxEmployees !== sent.maxEmployees && 'staff limit',
    saved.maxDevices !== sent.maxDevices && 'device limit',
].filter(Boolean)

function Section({ step, title, note, children }) {
    return (
        <section className="acct-card">
            <header>
                <span className="acct-step">{step}</span>
                <div><h3>{title}</h3><p>{note}</p></div>
            </header>
            {children}
        </section>
    )
}

/**
 * onCreate(type, body) sends the request and resolves to the saved account.
 * onDone(type, saved) runs once it has been created.
 */
export default function AccountForm({ initialType, emailOnly, onCreate, onDone, onCancel }) {
    const [type, setType] = useState(initialType === 'prime' ? 'prime' : 'digital')
    const [form, setForm] = useState(EMPTY)
    const [showPassword, setShowPassword] = useState(false)
    const [loading, setLoading] = useState(false)
    const [error, setError] = useState('')

    const set = (name, value) => setForm(f => ({ ...f, [name]: value }))
    const handle = (e) => set(e.target.name, e.target.value)

    const total = Number(form.totalAmount || 0)
    const advance = Number(form.advanceAmount || 0)
    const balance = total - advance
    const trial = form.validity !== 'year'

    const submit = async (e) => {
        e.preventDefault()
        setLoading(true)
        setError('')
        try {
            const body = {
                ...form,
                restaurantName: form.restaurantName.trim(),
                name: form.name.trim(),
                email: form.email.trim().toLowerCase(),
                phone: form.phone.trim(),
                address: form.address.trim(),
                gstNumber: form.gstNumber.trim().toUpperCase(),
                maxEmployees: Number(form.maxEmployees),
                maxDevices: Number(form.maxDevices),
                totalAmount: total,
                advanceAmount: advance,
            }
            const saved = await onCreate(type, body)

            const missing = notSaved(body, saved)
            if (missing.length) {
                window.alert(`The account was created, but the server did not save: ${missing.join(', ')}.\n\nThe server is running an older API. Deploy the new one, then set these on the account.`)
            }
            onDone(type, saved)
        } catch (err) {
            setError(!err.response?.data?.message && [401, 403].includes(err.response?.status)
                ? 'Your sign-in was rejected. Sign out, sign in again, then retry.'
                : errorText(err))
            setLoading(false)
        }
    }

    const field = (name, label, props = {}, { wide, hint } = {}) => (
        <div className={`acct-field ${wide ? 'acct-wide' : ''}`}>
            <label htmlFor={`new-${name}`}>{label}{props.required && <i> *</i>}</label>
            <input id={`new-${name}`} name={name} value={form[name]} onChange={handle} {...props} />
            {hint && <small>{hint}</small>}
        </div>
    )

    const count = { type: 'number', min: 1, max: 100, required: true }
    const money = { type: 'number', min: 0, step: 'any', placeholder: '0' }

    const summary = [
        ['Shop', form.restaurantName || '—'],
        ['Account type', TYPES.find(t => t[0] === type)[1]],
        ['Shop type', form.allPosLayouts ? `All layouts (starts in ${posTypeName(form.preferredPosMode)})` : posTypeName(form.preferredPosMode)],
        ['Plan', trial ? `${VALIDITY.find(v => v[0] === form.validity)[1]} trial` : '1 year (paid)'],
        ['Valid till', formatDate(endDate(form.validity))],
        ['Staff / devices', `${form.maxEmployees || '—'} / ${form.maxDevices || '—'}`],
        ['Closing amount', formatMoney(total)],
        ['Advance received', formatMoney(advance)],
    ]

    return (
        <form className="acct-form" onSubmit={submit}>
            <div className="acct-main">
                <Section step="1" title="Account type" note="How the shop will run ProBloom">
                    <div className="acct-choices">
                        {TYPES.map(([value, name, about, Icon]) => (
                            <button key={value} type="button" className={`acct-choice ${type === value ? 'on' : ''}`} aria-pressed={type === value} onClick={() => setType(value)}>
                                <Icon size={22} />
                                <span><b>{name}</b><small>{about}</small></span>
                            </button>
                        ))}
                    </div>
                </Section>

                <Section step="2" title="Business details" note="Shown on the shop’s bills and in your reports">
                    <div className="acct-grid">
                        {field('restaurantName', 'Shop name', { required: true, autoFocus: true, placeholder: 'e.g. Spice Garden' })}
                        <div className="acct-field">
                            <label htmlFor="new-preferredPosMode">{form.allPosLayouts ? 'Starting layout' : 'Shop type (POS)'}</label>
                            <select id="new-preferredPosMode" name="preferredPosMode" value={form.preferredPosMode} onChange={handle}>
                                {POS_TYPES.map(([value, text]) => <option key={value} value={value}>{text}</option>)}
                            </select>
                            <label className="acct-check">
                                <input type="checkbox" checked={form.allPosLayouts} onChange={e => set('allPosLayouts', e.target.checked)} />
                                All POS layouts
                            </label>
                            <small>{form.allPosLayouts ? 'The shop can switch between every layout' : 'The shop cannot change this; only the back office can'}</small>
                        </div>
                        {field('gstNumber', 'GSTIN', { maxLength: 15, pattern: '[0-9A-Za-z]{15}', title: '15 letters and numbers', placeholder: '15 characters' }, { hint: 'Leave empty if the shop is not GST registered' })}
                        <div className="acct-field acct-wide">
                            <label htmlFor="new-address">Address</label>
                            <textarea id="new-address" name="address" rows="3" maxLength="255" placeholder="Door no, street, city, PIN code" value={form.address} onChange={handle} />
                        </div>
                    </div>
                </Section>

                <Section step="3" title="Owner and login" note="The owner signs in to ProBloom with these">
                    <div className="acct-grid">
                        {field('name', 'Owner name', { required: true, placeholder: 'e.g. Rahul Kumar' })}
                        {field('phone', 'Mobile number', { type: 'tel', required: true, pattern: '\\+?[0-9 \\-]{10,15}', title: '10 to 15 digits', placeholder: '98765 43210' })}
                        {field('email', emailOnly ? 'Login email' : 'Login email or username', { type: emailOnly ? 'email' : 'text', required: true, autoComplete: 'off', placeholder: 'e.g. owner@restaurant.com' }, { wide: true })}
                        <div className="acct-field acct-wide">
                            <label htmlFor="new-password">Password<i> *</i></label>
                            <div className="acct-password">
                                <input id="new-password" name="password" type={showPassword ? 'text' : 'password'} required minLength="6" autoComplete="new-password" placeholder="6 or more characters" value={form.password} onChange={handle} />
                                <button type="button" className="hq-btn hq-btn-outline" onClick={() => setShowPassword(s => !s)}>{showPassword ? 'Hide' : 'Show'}</button>
                                <button type="button" className="hq-btn hq-btn-outline" onClick={() => { set('password', randomPassword()); setShowPassword(true) }}>Generate</button>
                            </div>
                        </div>
                    </div>
                </Section>

                <Section step="4" title="Plan and limits" note="How long the account stays active and how many can use it">
                    <div className="acct-field">
                        <label>Validity</label>
                        <div className="acct-plans">
                            {VALIDITY.map(([value, length, kind]) => (
                                <button key={value} type="button" className={`acct-choice ${form.validity === value ? 'on' : ''}`} aria-pressed={form.validity === value} onClick={() => set('validity', value)}>
                                    <span><b>{length}</b><small>{kind}</small></span>
                                </button>
                            ))}
                        </div>
                        <small>Valid till {formatDate(endDate(form.validity))}</small>
                    </div>
                    <div className="acct-grid">
                        {field('maxEmployees', 'Max staff / billers', count)}
                        {field('maxDevices', 'Max devices', count)}
                    </div>
                </Section>

                <Section step="5" title="Billing" note="What the customer is charged and what has been collected">
                    <div className="acct-grid">
                        {field('totalAmount', 'Closing amount (₹)', money, { hint: 'The price agreed with the customer' })}
                        {field('advanceAmount', 'Advance received (₹)', money)}
                    </div>
                </Section>
            </div>

            <aside className="acct-summary">
                <h3>Summary</h3>
                <dl>
                    {summary.map(([label, value]) => <div key={label}><dt>{label}</dt><dd>{value}</dd></div>)}
                </dl>
                <div className="acct-balance">
                    <span>{balance < 0 ? 'Paid more than the amount' : 'Balance due'}</span>
                    <b>{formatMoney(Math.abs(balance))}</b>
                </div>
                {error && <div className="hq-error-banner"><AlertTriangle size={16} />{error}</div>}
                <button type="submit" className="hq-btn hq-btn-prime" disabled={loading}>{loading ? 'Creating...' : 'Create account'}</button>
                <button type="button" className="hq-btn hq-btn-outline" onClick={onCancel}>Cancel</button>
            </aside>
        </form>
    )
}
