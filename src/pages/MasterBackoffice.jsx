import React, { useRef, useState, useEffect, useCallback } from 'react'
import { useNavigate, useLocation } from 'react-router-dom'
import api from '../api/client.js'
import { POS_TYPES } from '../utils/posTypes.js'
import { formatMoney } from './SalesShared.jsx'
import { balanceDue, splitCollected } from '../console/data.js'
import emailjs from '@emailjs/browser'
import { setTenantDeviceLimit } from '../utils/deviceHelper.js'
import './MasterBackoffice.css'
import jsPDF from 'jspdf';

// ─── SVG Icons ───────────────────────────────────────────────────────────────
const Icons = {
    HQ: <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d="M12 2L2 7l10 5 10-5-10-5z" /><path d="M2 17l10 5 10-5" /><path d="M2 12l10 5 10-5" /></svg>,
    Users: <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2"><path d="M17 21v-2a4 4 0 0 0-4-4H5a4 4 0 0 0-4 4v2" /><circle cx="9" cy="7" r="4" /><path d="M23 21v-2a4 4 0 0 0-3-3.87" /><path d="M16 3.13a4 4 0 0 1 0 7.75" /></svg>,
    CheckCircle: <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2"><path d="M22 11.08V12a10 10 0 1 1-5.93-9.14" /><polyline points="22 4 12 14.01 9 11.01" /></svg>,
    AlertTriangle: <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2"><path d="M10.29 3.86L1.82 18a2 2 0 0 0 1.71 3h16.94a2 2 0 0 0 1.71-3L13.71 3.86a2 2 0 0 0-3.42 0z" /><line x1="12" y1="9" x2="12" y2="13" /><line x1="12" y1="17" x2="12.01" y2="17" /></svg>,
    Lock: <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2"><rect x="3" y="11" width="18" height="11" rx="2" ry="2" /><path d="M7 11V7a5 5 0 0 1 10 0v4" /></svg>,
    Cloud: <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2"><path d="M17.5 19H9a7 7 0 1 1 6.71-9h1.79a4.5 4.5 0 1 1 0 9z" /></svg>,
    Key: <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2"><path d="M21 2l-2 2m-7.61 7.61a5.5 5.5 0 1 1-7.778 7.778 5.5 5.5 0 0 1 7.777-7.777zm0 0L15.5 7.5m0 0l3 3L22 7l-3-3m-3.5 3.5L19 4" /></svg>,
    Search: <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2"><circle cx="11" cy="11" r="8" /><line x1="21" y1="21" x2="16.65" y2="16.65" /></svg>,
    Refresh: <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2"><path d="M3 12a9 9 0 1 0 9-9 9.75 9.75 0 0 0-6.74 2.74L3 8" /><path d="M3 3v5h5" /></svg>,
    Trash: <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2"><polyline points="3 6 5 6 21 6" /><path d="M19 6v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6m3 0V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2" /></svg>,
    Ban: <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2"><circle cx="12" cy="12" r="10" /><line x1="4.93" y1="4.93" x2="19.07" y2="19.07" /></svg>,
    Download: <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2"><path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4" /><polyline points="7 10 12 15 17 10" /><line x1="12" y1="15" x2="12" y2="3" /></svg>,
    Copy: <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2"><rect x="9" y="9" width="13" height="13" rx="2" ry="2" /><path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1" /></svg>,
    LogOut: <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2"><path d="M9 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h4" /><polyline points="16 17 21 12 16 7" /><line x1="21" y1="12" x2="9" y2="12" /></svg>,
    Sun: <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2"><circle cx="12" cy="12" r="5" /><line x1="12" y1="1" x2="12" y2="3" /><line x1="12" y1="21" x2="12" y2="23" /><line x1="4.22" y1="4.22" x2="5.64" y2="5.64" /><line x1="18.36" y1="18.36" x2="19.78" y2="19.78" /><line x1="1" y1="12" x2="3" y2="12" /><line x1="21" y1="12" x2="23" y2="12" /><line x1="4.22" y1="19.78" x2="5.64" y2="18.36" /><line x1="18.36" y1="5.64" x2="19.78" y2="4.22" /></svg>,
    Moon: <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2"><path d="M21 12.79A9 9 0 1 1 11.21 3 7 7 0 0 0 21 12.79z" /></svg>,
    Eye: <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d="M1 12s4-8 11-8 11 8 11 8-4 8-11 8-11-8-11-8z" /><circle cx="12" cy="12" r="3" /></svg>
}

// ─── Helpers ──────────────────────────────────────────────────────────────────
const formatDate = (d) => d ? new Date(d).toLocaleDateString('en-IN', { day: '2-digit', month: 'short', year: 'numeric' }) : '—'
const daysLeft = (d) => {
    if (!d) return null
    return Math.ceil((new Date(d) - new Date()) / (1000 * 60 * 60 * 24))
}

function StatusBadge({ client }) {
    const s = client.licenseStatus
    if (!client.isActive) return <div className="hq-badge hq-badge-inactive"><div className="hq-dot" />Suspended</div>
    if (s === 'expired') return <div className="hq-badge hq-badge-expired"><div className="hq-dot" />Expired</div>
    if (s === 'expiring_soon') return <div className="hq-badge hq-badge-warning"><div className="hq-dot hq-dot-pulse" />Expiring</div>
    return <div className="hq-badge hq-badge-active"><div className="hq-dot" />Active</div>
}

function LicenseTypeBadge({ type }) {
    if (type === 'prime') return <div className="hq-type-badge hq-type-prime">{Icons.Key} Onprime</div>
    return <div className="hq-type-badge hq-type-digital">{Icons.Cloud} Cloud</div>
}

// AddClientModal removed entirely from this file. It is now its own page.

// ─── Offline License Generator ────────────────────────────────────────────────
export function OfflineLicenseGenerator({ clientOverride = null, refreshList = null }) {
    const [reqFile, setReqFile] = useState(null)
    const [reqData, setReqData] = useState(null)
    const [expiryDate, setExpiryDate] = useState(() => {
        const current = new Date(clientOverride?.subscription?.expiresAt || 0);
        if (current > new Date()) return current.toISOString().split('T')[0];
        const d = new Date(); d.setFullYear(d.getFullYear() + 1);
        return d.toISOString().split('T')[0];
    })
    const [generating, setGenerating] = useState(false)
    const [result, setResult] = useState(null) // { success, message }
    const [open, setOpen] = useState(false)

    const handleReqFile = (e) => {
        const file = e.target.files[0]
        if (!file) return
        setReqFile(file)
        setResult(null)
        const reader = new FileReader()
        reader.onload = (ev) => {
            try {
                const data = JSON.parse(ev.target.result)
                setReqData(data)
            } catch {
                setResult({ success: false, message: 'Invalid machine.req — could not parse JSON.' })
            }
        }
        reader.readAsText(file)
    }

    const pemToArrayBuffer = (pem) => {
        const b64 = pem.replace(/-----[^-]+-----/g, '').replace(/\s/g, '')
        const binary = atob(b64)
        const bytes = new Uint8Array(binary.length)
        for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i)
        return bytes.buffer
    }

    const arrayBufferToBase64 = (buffer) => {
        const bytes = new Uint8Array(buffer)
        let binary = ''
        bytes.forEach(b => binary += String.fromCharCode(b))
        return btoa(binary)
    }

    const handleGenerate = async () => {
        if (!reqFile) return setResult({ success: false, message: 'Please upload a machine.req file first.' })

        setGenerating(true)
        setResult(null)
        try {
            const formData = new FormData()
            formData.append('file', reqFile)
            formData.append('expiryDate', expiryDate)
            if (clientOverride) formData.append('clientId', clientOverride._id || clientOverride.id)

            const res = await api.post('/master/clients/generate-and-email-license', formData)

            const { licenseB64, email, generatedPassword, customerName } = res.data.data;

            // ─── Dispatch via EmailJS ─────────────────────────────────────────
            const SERVICE_ID = 'service_oblwsjg';
            const TEMPLATE_ID = 'template_aalh1yb';
            const PUBLIC_KEY = 'Vjm57tVlA_OAiZ1H8';

            console.log('Attempting EmailJS dispatch to:', email);
            try {
                await emailjs.send(
                    SERVICE_ID,
                    TEMPLATE_ID,
                    {
                        to_email: email,
                        customer_name: customerName,
                        generated_password: generatedPassword,
                        license_file: licenseB64,
                        expiry_date: expiryDate
                    },
                    PUBLIC_KEY
                );
                console.log('EmailJS dispatch successful.');
            } catch (mailErr) {
                console.error('EmailJS dispatch failed:', mailErr);
            }

            // ─── Local Download ───────────────────────────────────────────────
            // Save base64 string directly as the app expects encoded content
            const blob = new Blob([licenseB64], { type: 'text/plain' });
            const url = URL.createObjectURL(blob);
            const a = document.createElement('a');
            a.href = url;
            a.download = `license_${customerName.replace(/\s+/g, '_')}.lic`;
            document.body.appendChild(a);
            a.click();
            document.body.removeChild(a);
            URL.revokeObjectURL(url);

            // Stays on screen: this password is not shown again
            setResult({ success: true, message: `✓ License downloaded and emailed to ${email}. Sign-in on their machine: ${email} / ${generatedPassword}` })
            if (refreshList) refreshList()
        } catch (err) {
            console.error('License generation failed:', err);
            let errMsg = err.response?.data?.message || err.message || 'Unknown error. Check console for details.';
            if (typeof err === 'string') errMsg = err;
            setResult({ success: false, message: 'Process Failed: ' + errMsg })
        } finally {
            setGenerating(false)
        }
    }

    return (
        <div className={`hq-offline-generator ${clientOverride ? 'in-modal' : ''}`}>
            {!clientOverride && (
                <div className="hq-offline-header" onClick={() => setOpen(o => !o)} style={{ marginBottom: open ? '1.5rem' : 0 }}>
                    <div className="hq-offline-header-left">
                        <div className="hq-offline-icon">{Icons.Key}</div>
                        <div>
                            <div className="hq-offline-title">Offline License Generator</div>
                            <div className="hq-offline-subtitle">Generate a signed .lic file from a customer machine.req</div>
                        </div>
                    </div>
                    <span className="hq-offline-chevron">{open ? '▲' : '▼'}</span>
                </div>
            )}

            {(open || clientOverride) && (
                <div className="hq-offline-body">
                    {clientOverride && (
                        <div className="console-note">
                            <p style={{ margin: 0 }}>
                                This license will be issued for <strong>{clientOverride.restaurantName}</strong> and emailed to <strong>{clientOverride.email}</strong>.
                            </p>
                        </div>
                    )}
                    <div>
                        <label className="hq-offline-label">Step 1: upload machine.req</label>
                        <input id="offline-req-input" type="file" accept=".req,.json" onChange={handleReqFile} className="hq-offline-input" />
                        {reqData && (
                            <div className="hq-offline-success">
                                ✓ Hardware ID: <strong>{reqData.hardwareId}</strong>
                            </div>
                        )}
                    </div>

                    <div>
                        <label className="hq-offline-label">Step 2: license end date</label>
                        <input id="offline-expiry-input" type="date" value={expiryDate} onChange={e => setExpiryDate(e.target.value)} className="hq-offline-input" />
                    </div>

                    <div className="hq-offline-action-row">
                        {result && (
                            <div className={`hq-offline-result ${result.success ? 'success' : 'error'}`}>
                                {result.message}
                            </div>
                        )}
                        {!result && <div></div>}
                        <button
                            id="btn-generate-offline-license"
                            onClick={handleGenerate}
                            disabled={generating || !reqData}
                            className="hq-offline-btn"
                        >
                            {generating ? 'Generating...' : <>{Icons.Download} Generate and email license</>}
                        </button>
                    </div>
                </div>
            )}
        </div>
    )
}

function getStoredTenantPasswords() {
    try {
        return JSON.parse(localStorage.getItem('probloom_tenant_passwords') || '{}')
    } catch {
        return {}
    }
}

function setStoredTenantPassword(identifier, password) {
    const passwords = getStoredTenantPasswords()
    if (identifier) passwords[identifier] = password
    localStorage.setItem('probloom_tenant_passwords', JSON.stringify(passwords))
}

function getEffectiveTenantPassword(client) {
    if (!client) return '';
    const stored = getStoredTenantPasswords();
    if (client.email && stored[client.email]) return stored[client.email];
    if (client._id && stored[client._id]) return stored[client._id];
    if (client.id && stored[client.id]) return stored[client.id];
    if (client.tempPassword) return client.tempPassword;
    return '';
}

function getTenantStaffLimits() {
    try {
        return JSON.parse(localStorage.getItem('probloom_tenant_staff_limits') || '{}')
    } catch {
        return {}
    }
}

function setTenantStaffLimit(identifier, limit) {
    const limits = getTenantStaffLimits()
    limits[identifier] = Number(limit) || 3
    localStorage.setItem('probloom_tenant_staff_limits', JSON.stringify(limits))
}

function ClientDetailsModal({ client, onClose, onRefresh }) {
    // Only what the server holds: a tenant with no limit must not be given one just by saving
    const [initialData] = useState(() => ({
        collected: (client.advanceAmount || 0) + (client.amountPaid || 0),
        totalAmount: client.totalAmount || 0,
        preferredPosMode: client.preferredPosMode || 'restaurant',
        allPosLayouts: String(client.allPosLayouts) === 'true' ? 'true' : 'false',
        maxEmployees: client.maxEmployees || '',
        maxDevices: client.maxDevices || '',
        gstNumber: client.gstNumber || '',
        address: client.address || ''
    }))
    const savedData = useRef(initialData)
    const [formData, setFormData] = useState(initialData)
    const [loading, setLoading] = useState(false)
    const [msg, setMsg] = useState('')

    // Password View & Reset states
    const [showPassword, setShowPassword] = useState(false)
    const [copiedPassword, setCopiedPassword] = useState(false)
    const [newPassword, setNewPassword] = useState('')
    const [passwordResetSuccess, setPasswordResetSuccess] = useState('')

    if (!client) return null;

    const currentVaultPassword = getEffectiveTenantPassword(client);

    const handleResetPassword = async () => {
        if (!newPassword || newPassword.trim().length < 4) {
            setPasswordResetSuccess('Password must be at least 4 characters long.');
            return;
        }
        const pwd = newPassword.trim();
        try {
            await api.put(`/master/clients/${client._id || client.id}`, { tempPassword: pwd, password: pwd });
        } catch (err) {
            setPasswordResetSuccess(err.response?.data?.message || 'Could not reset the password. It is unchanged.');
            return;
        }
        if (client.email) setStoredTenantPassword(client.email, pwd);
        if (client._id) setStoredTenantPassword(client._id, pwd);
        if (client.id) setStoredTenantPassword(client.id, pwd);
        client.tempPassword = pwd;
        setNewPassword('');
        setShowPassword(true);
        setPasswordResetSuccess('✓ Password reset successfully! New Vault Password active.');
        setTimeout(() => setPasswordResetSuccess(''), 4000);
        if (onRefresh) onRefresh();
    };

    const generateRandomPassword = () => {
        const chars = 'ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnpqrstuvwxyz23456789!@#';
        let res = '';
        for (let i = 0; i < 8; i++) {
            res += chars.charAt(Math.floor(Math.random() * chars.length));
        }
        setNewPassword(res);
    };

    const copyCurrentPassword = () => {
        navigator.clipboard.writeText(currentVaultPassword);
        setCopiedPassword(true);
        setTimeout(() => setCopiedPassword(false), 2000);
    };

    const handleChange = (e) => {
        const { name, value } = e.target;
        setFormData(prev => ({
            ...prev,
            [name]: value === '' || ['preferredPosMode', 'allPosLayouts', 'gstNumber', 'address'].includes(name) ? value : Number(value)
        }))
    }

    const handleSave = async () => {
        setLoading(true)
        setMsg('')
        try {
            // Save local staff and device limits persistently, when one is set
            if (formData.maxEmployees) {
                [client.email, client._id, client.id].filter(Boolean).forEach(key => setTenantStaffLimit(key, formData.maxEmployees))
            }
            if (formData.maxDevices) {
                [client.email, client._id, client.id].filter(Boolean).forEach(key => setTenantDeviceLimit(key, formData.maxDevices))
            }

            const clientId = client._id || client.id
            // Send only what was edited, so saving never rewrites the rest of the account
            const { collected, ...body } = Object.fromEntries(Object.entries(formData).filter(([key, value]) => value !== savedData.current[key]));
            // A cleared amount means zero
            if (body.totalAmount === '') body.totalAmount = 0;
            if (collected !== undefined) Object.assign(body, splitCollected(Number(collected || 0), client.advanceAmount || 0));
            const res = await api.put(`/master/clients/${clientId}`, body);
            if (res.data?.success === false) throw new Error('Cannot reach the server.');
            savedData.current = formData;
            Object.assign(client, body);

            // Persist the saved fields into the local HQ cache
            try {
                const raw = localStorage.getItem('probloom_hq_clients_cache');
                const list = raw ? JSON.parse(raw) : [];
                if (Array.isArray(list)) {
                    const updatedList = list.map(c =>
                        String(c._id || c.id) === String(clientId)
                            ? { ...c, ...body }
                            : c
                    );
                    localStorage.setItem('probloom_hq_clients_cache', JSON.stringify(updatedList));
                }
            } catch (_) { }
            setMsg('✓ Saved on the server.')
            if (onRefresh) onRefresh()
        } catch (err) {
            setMsg('Error saving details: ' + (err.response?.data?.message || err.message))
        } finally {
            setLoading(false)
            setTimeout(() => setMsg(''), 3000)
        }
    }

    const handleGenerateInvoice = () => {
        try {
            const total = Number(formData.totalAmount || 0)
            const collected = Number(formData.collected || 0)
            const doc = new jsPDF()
            doc.setFontSize(22)
            doc.text("INVOICE", 105, 20, { align: "center" })

            doc.setFontSize(12)
            doc.text(`Tenant: ${client.restaurantName || client.name}`, 20, 40)
            doc.text(`Email: ${client.email}`, 20, 50)
            doc.text(`Phone: ${client.phone || '-'}`, 20, 60)
            doc.text(`Date: ${new Date().toLocaleDateString()}`, 20, 70)

            doc.setLineWidth(0.5)
            doc.line(20, 80, 190, 80)

            let y = 90
            doc.text("Description", 20, y)
            doc.text("Amount", 160, y)
            y += 10
            doc.line(20, y, 190, y)
            y += 10

            doc.text("ProBloom Software License (1 Year)", 20, y)
            doc.text(`Rs. ${total.toFixed(2)}`, 160, y)

            y += 20
            doc.line(20, y, 190, y)
            y += 10

            doc.text("Closing Amount:", 120, y)
            doc.text(`Rs. ${total.toFixed(2)}`, 160, y)
            y += 10
            doc.text("Amount Collected:", 120, y)
            doc.text(`Rs. ${collected.toFixed(2)}`, 160, y)
            y += 10

            doc.setFont(undefined, 'bold')
            doc.text("Balance Due:", 120, y)
            doc.text(`Rs. ${balanceDue(total, collected).toFixed(2)}`, 160, y)

            // Save PDF
            doc.save(`Invoice_${client.restaurantName?.replace(/\s+/g, '_') || 'Tenant'}.pdf`)
        } catch (err) {
            console.error("PDF generation err:", err)
            setMsg("PDF Generation failed.")
        }
    }

    return (
        <div className="hq-modal-overlay" onClick={onClose}>
            <div className="hq-modal hq-modal-xl" onClick={e => e.stopPropagation()}>
                <div className="hq-modal-header border-bottom">
                    <h3 className="hq-modal-title"><span>{Icons.Eye} Account details</span></h3>
                </div>
                <div className="hq-modal-body">
                    <div className="hq-details-grid">
                        <div className="hq-detail-item">
                            <label>Shop name</label>
                            <p>{client.restaurantName || '—'}</p>
                        </div>
                        <div className="hq-detail-item">
                            <label>Owner</label>
                            <p>{client.name || '—'}</p>
                        </div>
                        <div className="hq-detail-item">
                            <label>Email</label>
                            <p>{client.email || '—'}</p>
                        </div>
                        <div className="hq-detail-item">
                            <label>Phone</label>
                            <p>{client.phone || '—'}</p>
                        </div>
                        <div className="hq-detail-item">
                            <label>Type</label>
                            <p>{client.licenseType === 'prime' ? 'Onprime' : 'Cloud'}</p>
                        </div>
                        <div className="hq-detail-item">
                            <label>Status</label>
                            <p>{client.isActive ? 'Active' : 'Suspended'}</p>
                        </div>
                    </div>

                    <h4 className="console-section">Password</h4>

                    <div className="hq-details-grid">
                        <div className="hq-detail-item console-wide">
                            <label>Current password</label>
                            <div className="console-row">
                                <input
                                    type={showPassword ? "text" : "password"}
                                    readOnly
                                    value={currentVaultPassword || (showPassword ? "No password saved" : "••••••••")}
                                    className="console-mono"
                                />
                                <button type="button" className="hq-btn hq-btn-outline" onClick={() => setShowPassword(s => !s)}>
                                    {showPassword ? 'Hide' : 'View'}
                                </button>
                                <button type="button" className="hq-btn hq-btn-outline" onClick={copyCurrentPassword}>
                                    {copiedPassword ? 'Copied' : <>{Icons.Copy} Copy</>}
                                </button>
                            </div>
                            <p className="hq-text-muted">Last password set from this computer. It does not change when the owner resets it by email.</p>
                        </div>

                        <div className="hq-detail-item console-wide">
                            <label>Set a new password</label>
                            <div className="console-row">
                                <input
                                    type="text"
                                    placeholder="New password"
                                    value={newPassword}
                                    onChange={e => setNewPassword(e.target.value)}
                                    className="console-mono"
                                />
                                <button type="button" className="hq-btn hq-btn-outline" onClick={generateRandomPassword}>
                                    Random
                                </button>
                                <button type="button" className="hq-btn hq-btn-prime" onClick={handleResetPassword} disabled={!newPassword.trim()}>
                                    Reset password
                                </button>
                            </div>
                            {passwordResetSuccess && (
                                <p className={passwordResetSuccess.includes('✓') ? 'console-ok' : 'console-bad'}>{passwordResetSuccess}</p>
                            )}
                        </div>
                    </div>

                    <h4 className="console-section">Limits and billing</h4>

                    <div className="hq-details-grid">
                        <div className="hq-detail-item">
                            <label>Shop type (POS)</label>
                            <select name="preferredPosMode" value={formData.preferredPosMode} onChange={handleChange}>
                                {POS_TYPES.map(([value, text]) => <option key={value} value={value}>{text}</option>)}
                            </select>
                        </div>
                        <div className="hq-detail-item">
                            <label>All POS layouts</label>
                            <select name="allPosLayouts" value={formData.allPosLayouts} onChange={handleChange}>
                                <option value="false">Off: only this shop type</option>
                                <option value="true">On: shop can switch layouts</option>
                            </select>
                        </div>
                        <div className="hq-detail-item">
                            <label>Staff limit</label>
                            <input type="number" min="1" max="100" name="maxEmployees" placeholder="No limit" value={formData.maxEmployees} onChange={handleChange} />
                        </div>
                        <div className="hq-detail-item">
                            <label>Device limit</label>
                            <input type="number" min="1" max="100" name="maxDevices" placeholder="No limit" value={formData.maxDevices} onChange={handleChange} />
                        </div>
                        <div className="hq-detail-item">
                            <label>Closing amount</label>
                            <input type="number" min="0" name="totalAmount" value={formData.totalAmount} onChange={handleChange} />
                        </div>
                        <div className="hq-detail-item">
                            <label>Collected so far</label>
                            <input type="number" min="0" name="collected" value={formData.collected} onChange={handleChange} />
                        </div>
                        <div className="hq-detail-item">
                            <label>Balance due</label>
                            <input type="text" readOnly value={formatMoney(balanceDue(Number(formData.totalAmount || 0), Number(formData.collected || 0)))} />
                        </div>
                        <div className="hq-detail-item">
                            <label>GSTIN</label>
                            <input type="text" maxLength="15" name="gstNumber" value={formData.gstNumber} onChange={handleChange} />
                        </div>
                        <div className="hq-detail-item console-wide">
                            <label>Address</label>
                            <input type="text" maxLength="255" name="address" value={formData.address} onChange={handleChange} />
                        </div>
                    </div>
                    {msg && <p className={msg.includes('Error') ? 'console-bad' : 'console-ok'}>{msg}</p>}

                    <div className="hq-modal-footer spread">
                        <div>
                            <button className="hq-btn hq-btn-glow hq-btn-digital" onClick={handleGenerateInvoice}>
                                {Icons.Download} Invoice PDF
                            </button>
                        </div>
                        <div className="console-row">
                            <button className="hq-btn hq-btn-outline" onClick={onClose}>Close</button>
                            <button className="hq-btn hq-btn-prime" onClick={handleSave} disabled={loading}>
                                {loading ? 'Saving...' : 'Save changes'}
                            </button>
                        </div>
                    </div>
                </div>
            </div>
        </div>
    )
}


export default function MasterBackoffice() {
    const navigate = useNavigate()
    const location = useLocation()

    const [clients, setClients] = useState([])
    const [stats, setStats] = useState({})
    const [loading, setLoading] = useState(true)
    const [search, setSearch] = useState('')
    const [statusFilter, setStatusFilter] = useState('all')
    const [typeFilter, setTypeFilter] = useState('all')
    const [modal, setModal] = useState(null)
    const [detailsModal, setDetailsModal] = useState(null)
    const [toast, setToast] = useState('')
    const [actionLoading, setActionLoading] = useState(null)

    useEffect(() => {
        if (location.state?.newClientSuccess) {
            setToast('Account created.')
            if (location.state.offlineClient) {
                setModal({ type: 'offline-gen', client: location.state.offlineClient })
            }
            // Clear router state to prevent loop on refresh
            window.history.replaceState({}, '')
        }
    }, [location])

    const notify = (msg) => {
        setToast(msg)
        setTimeout(() => setToast(''), 3000)
    }

    const HQ_CACHE_KEY = 'probloom_hq_clients_cache';

    const readCachedClients = () => {
        try {
            const raw = localStorage.getItem(HQ_CACHE_KEY);
            const parsed = raw ? JSON.parse(raw) : [];
            return Array.isArray(parsed) ? parsed : [];
        } catch {
            return [];
        }
    };

    const writeCachedClients = (list) => {
        try {
            if (Array.isArray(list)) {
                localStorage.setItem(HQ_CACHE_KEY, JSON.stringify(list));
            }
        } catch (_) { }
    };

    const computeLocalStats = (list) => {
        const now = new Date();
        let active = 0, expired = 0, expiringSoon = 0, digital = 0, prime = 0, pending = 0;
        list.forEach(c => {
            if (c.isApproved === false) pending++;
            else if (c.subscription?.expiresAt) {
                const exp = new Date(c.subscription.expiresAt);
                const diffDays = Math.ceil((exp - now) / (1000 * 60 * 60 * 24));
                if (diffDays < 0) expired++;
                else if (diffDays <= 30) expiringSoon++;
                else active++;
            } else active++;
            if ((c.licenseType || '').toLowerCase() === 'prime') prime++;
            else digital++;
        });
        return { total: list.length, active, expired, expiringSoon, digital, prime, pending };
    };

    const fetchClients = useCallback(async () => {
        setLoading(true)
        try {
            const params = new URLSearchParams({ search, status: statusFilter, licenseType: typeFilter, limit: 100 })
            const res = await api.get(`/master/clients?${params}`)
            const fetched = res.data.data?.clients || [];
            setClients(fetched)
            setStats(res.data.data?.stats || computeLocalStats(fetched))
            if (!search && statusFilter === 'all' && typeFilter === 'all') {
                writeCachedClients(fetched);
            } else if (fetched.length > 0) {
                // Merge any updated records into cache
                const existing = readCachedClients();
                const map = new Map(existing.map(c => [String(c._id || c.id || c.email), c]));
                fetched.forEach(c => map.set(String(c._id || c.id || c.email), c));
                writeCachedClients(Array.from(map.values()));
            }
        } catch (err) {
            const cached = readCachedClients();
            const q = (search || '').toLowerCase().trim();
            const filtered = cached.filter(c => {
                if (q) {
                    const hit = (c.restaurantName || '').toLowerCase().includes(q)
                        || (c.email || '').toLowerCase().includes(q)
                        || (c.name || '').toLowerCase().includes(q);
                    if (!hit) return false;
                }
                if (typeFilter !== 'all' && (c.licenseType || 'digital').toLowerCase() !== typeFilter.toLowerCase()) {
                    return false;
                }
                if (statusFilter !== 'all') {
                    const ls = (c.licenseStatus || 'active').toLowerCase();
                    if (statusFilter === 'pending' && c.isApproved !== false) return false;
                    if (statusFilter === 'active' && (c.isActive === false || ls === 'expired')) return false;
                    if (statusFilter === 'expired' && ls !== 'expired') return false;
                }
                return true;
            });
            setClients(filtered);
            setStats(computeLocalStats(cached));
            if (cached.length > 0) {
                notify('Server not reachable. Showing the last saved list.')
            } else {
                notify('Could not load accounts.')
            }
        } finally {
            setLoading(false)
        }
    }, [search, statusFilter, typeFilter])

    useEffect(() => {
        const t = setTimeout(fetchClients, 300)
        return () => clearTimeout(t)
    }, [fetchClients])

    const handleRenew = async (client) => {
        setActionLoading(client._id + '_renew')
        try {
            const res = await api.put(`/master/clients/${client._id}/renew`)
            notify(`Renewed until ${formatDate(res.data.data?.newExpiry)}`)
            fetchClients()
            if (client.licenseType === 'prime') {
                // The installed license still carries the old expiry
                setModal({ type: 'offline-gen', client })
            }
        } catch (err) {
            notify(err.response?.data?.message || 'Renew failed.')
        } finally {
            setActionLoading(null)
        }
    }

    const handleToggleStatus = async (client) => {
        if (!window.confirm(`${client.isActive ? 'Suspend' : 'Reactivate'} sign-in for ${client.restaurantName}?`)) return
        setActionLoading(client._id + '_status')
        try {
            const res = await api.put(`/master/clients/${client._id}/toggle-status`)
            notify(res.data.message)
            fetchClients()
        } catch (err) {
            notify('Toggle failed.')
        } finally {
            setActionLoading(null)
        }
    }

    const handleDelete = async (client) => {
        if (!window.confirm(`Permanently delete ${client.restaurantName}? All of this account's data will be erased. This cannot be undone.`)) return
        // Asked twice: the erase takes the shop's bills, menu, stock and staff with it
        if (!window.confirm(`Are you sure? ${client.restaurantName} and all its bills, menu, stock and staff will be gone for good.`)) return
        try {
            const res = await api.delete(`/master/clients/${client._id}`)
            if (res.data?.success === false) throw new Error('Cannot reach the server.')
            notify('Account deleted.')
            fetchClients()
        } catch (err) {
            notify(err.response?.data?.message ? `Delete failed. ${err.response.data.message}` : 'Delete failed.')
        }
    }

    // handleAddSuccess removed (moved to route transition)

    return (
        <div className="hq-layout">
            <main className="hq-main">
                {/* ── Control Bar ── */}
                <div className="hq-control-bar">
                    <div className="hq-search-wrapper">
                        {Icons.Search}
                        <input className="hq-search-input" placeholder="Search by shop, owner or email" aria-label="Search accounts" value={search} onChange={e => setSearch(e.target.value)} />
                    </div>
                    <div className="hq-filters">
                        <select className="hq-select" value={statusFilter} onChange={e => setStatusFilter(e.target.value)}>
                            <option value="all">All states</option>
                            <option value="active">Active</option>
                            <option value="expiring_soon">Expiring soon</option>
                            <option value="expired">Expired</option>
                        </select>
                        <select className="hq-select" value={typeFilter} onChange={e => setTypeFilter(e.target.value)}>
                            <option value="all">All types</option>
                            <option value="digital">Cloud</option>
                            <option value="prime">Onprime</option>
                        </select>
                        <button className="hq-btn hq-btn-glow hq-btn-digital" onClick={() => navigate('/probloom-hq/provision?type=digital')}>
                            {Icons.Cloud} New Cloud account
                        </button>
                        <button className="hq-btn hq-btn-glow hq-btn-prime" onClick={() => navigate('/probloom-hq/provision?type=prime')}>
                            {Icons.Key} New Onprime account
                        </button>
                    </div>
                </div>

                {/* ── Node Table ── */}
                <div className="hq-table-container">
                    {loading ? (
                        <div className="hq-empty-state">
                            <div className="hq-spinner"></div>
                            <p>Loading accounts...</p>
                        </div>
                    ) : clients.length === 0 ? (
                        <div className="hq-empty-state">
                            <div className="hq-empty-icon">{Icons.Search}</div>
                            <p>No accounts match.</p>
                        </div>
                    ) : (
                        <table className="hq-data-table">
                            <thead>
                                <tr>
                                    <th>Account</th>
                                    <th>Type</th>
                                    <th>State</th>
                                    <th>Valid till</th>
                                    <th>Phone</th>
                                    <th className="text-right">Actions</th>
                                </tr>
                            </thead>
                            <tbody>
                                {clients.map(c => {
                                    const days = daysLeft(c.subscription?.expiresAt)
                                    let daysCls = "hq-days-left"
                                    if (days !== null && days <= 7) daysCls += " text-red font-bold"
                                    else if (days !== null && days <= 30) daysCls += " text-orange font-bold"

                                    return (
                                        <tr key={c._id} className={!c.isActive ? 'hq-row-suspended' : ''}>
                                            <td>
                                                <div className="hq-tenant-cell">
                                                    <div className="hq-tenant-name">{c.restaurantName}</div>
                                                    <div className="hq-tenant-sub">{c.email}</div>
                                                    {c.salesPersonName && <div className="hq-tenant-sub">Sales: {c.salesPersonName}{c.trial ? ' · trial' : ''}{c.deletedAt ? ' · deleted by sales' : ''}</div>}
                                                    <div className="hq-tenant-sub">
                                                        {c.maxEmployees ? `${c.maxEmployees} staff` : 'No staff limit'} · {c.maxDevices ? `${c.maxDevices} devices` : 'No device limit'}
                                                    </div>
                                                </div>
                                            </td>
                                            <td><LicenseTypeBadge type={c.licenseType} /></td>
                                            <td><StatusBadge client={c} /></td>
                                            <td>
                                                <div className="hq-expiry-cell">
                                                    <div className="hq-expiry-date">{formatDate(c.subscription?.expiresAt)}</div>
                                                    {days !== null && (
                                                        <div className={daysCls}>
                                                            {days < 0 ? `Expired ${Math.abs(days)} days ago` : `${days} days left`}
                                                        </div>
                                                    )}
                                                </div>
                                            </td>
                                            <td><span className="hq-text-muted">{c.phone || '—'}</span></td>
                                            <td>
                                                <div className="hq-action-stack">
                                                    <button className="hq-act-btn hq-btn-renew" onClick={() => handleRenew(c)} disabled={actionLoading === c._id + '_renew'} title="Add one year">
                                                        {actionLoading === c._id + '_renew' ? <span className="hq-spinner hq-spinner-sm" /> : Icons.Refresh} Renew
                                                    </button>
                                                    {c.licenseType === 'prime' && (
                                                        <button className="hq-act-btn hq-btn-prime" onClick={() => setModal({ type: 'offline-gen', client: c })} title="Generate offline license">
                                                            {Icons.Key} License
                                                        </button>
                                                    )}
                                                    <button className="hq-act-btn hq-btn-suspend" onClick={() => handleToggleStatus(c)} disabled={actionLoading === c._id + '_status'} title={c.isActive ? 'Stop sign-in' : 'Allow sign-in'}>
                                                        {actionLoading === c._id + '_status' ? <span className="hq-spinner hq-spinner-sm" /> : c.isActive ? Icons.Ban : Icons.CheckCircle}
                                                        {c.isActive ? 'Suspend' : 'Restore'}
                                                    </button>
                                                    <button className="hq-act-btn hq-btn-outline" onClick={() => setDetailsModal(c)} title="Details and billing">
                                                        {Icons.Eye} Details
                                                    </button>
                                                    <button className="hq-act-btn hq-btn-delete" onClick={() => handleDelete(c)} title="Delete permanently" aria-label="Delete permanently">
                                                        {Icons.Trash}
                                                    </button>
                                                </div>
                                            </td>
                                        </tr>
                                    )
                                })}
                            </tbody>
                        </table>
                    )}
                </div>
            </main>

            {/* ── Modals & Toasts ── */}
            {modal?.type === 'offline-gen' && (
                <div className="hq-modal-overlay" onClick={() => setModal(null)}>
                    <div className="hq-modal hq-modal-lg" onClick={e => e.stopPropagation()}>
                        <div className="hq-modal-header border-bottom">
                            <h3 className="hq-modal-title"><span>{Icons.Key} Offline license</span></h3>
                            <p className="hq-text-muted">Account: <strong>{modal.client.restaurantName}</strong></p>
                        </div>
                        <div className="hq-modal-body">
                            <OfflineLicenseGenerator clientOverride={modal.client} refreshList={fetchClients} />
                        </div>
                    </div>
                </div>
            )}
            {detailsModal && <ClientDetailsModal client={detailsModal} onClose={() => setDetailsModal(null)} />}

            {toast && (
                <div className="hq-notification-toast">
                    <div className="hq-toast-icon">{Icons.CheckCircle}</div>
                    <div className="hq-toast-msg">{toast}</div>
                </div>
            )}
        </div>
    )
}
