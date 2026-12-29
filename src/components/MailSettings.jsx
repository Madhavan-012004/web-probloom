import React, { useEffect, useState } from 'react';
import api from '../api/client.js';
import './MailSettings.css';

const EMPTY = { host: '', port: '587', security: 'STARTTLS', username: '', password: '', fromEmail: '', fromName: '' };
const PORTS = { STARTTLS: '587', SSL: '465', NONE: '25' };
const failureText = (err, fallback) => err.response?.data?.message || fallback;

/**
 * The shop's own mail server, and messages to its employees and customers.
 * Only the owner sees the server settings; a manager can send messages.
 */
export default function MailSettings({ isOwner, userEmail, shopName, showToast }) {
    const [form, setForm] = useState(EMPTY);
    const [saved, setSaved] = useState(null);
    const [audience, setAudience] = useState(null);
    const [testTo, setTestTo] = useState(userEmail || '');
    const [message, setMessage] = useState({ audience: 'employees', subject: '', message: '' });
    const [busy, setBusy] = useState('');
    const [loadError, setLoadError] = useState('');

    const loadAudience = async () => {
        const res = await api.get('/mail/audience');
        setAudience(res.data.data);
    };

    const applySaved = data => {
        setSaved(data);
        setForm(data.configured
            ? { host: data.host, port: String(data.port), security: data.security, username: data.username || '', password: '', fromEmail: data.fromEmail, fromName: data.fromName || '' }
            : { ...EMPTY, fromName: shopName || '' });
    };

    useEffect(() => {
        (async () => {
            try {
                if (isOwner) applySaved((await api.get('/mail/settings')).data.data);
                await loadAudience();
            } catch (err) {
                setLoadError(failureText(err, 'Could not load email settings. Check the connection and open this section again.'));
            }
        })();
    }, []);

    const change = e => {
        const { name, value } = e.target;
        setForm(f => ({ ...f, [name]: value, ...(name === 'security' ? { port: PORTS[value] } : {}) }));
    };

    const run = async (name, action, fallback) => {
        setBusy(name);
        try {
            await action();
        } catch (err) {
            showToast('error', failureText(err, fallback));
        } finally {
            setBusy('');
        }
    };

    const save = e => {
        e.preventDefault();
        run('save', async () => {
            applySaved((await api.put('/mail/settings', form)).data.data);
            await loadAudience();
            showToast('success', 'Email settings saved. Send a test email to check them.');
        }, 'Could not save email settings');
    };

    const sendTest = () => run('test', async () => {
        await api.post('/mail/test', { to: testTo }, { timeout: 60000 });
        showToast('success', `Test email sent to ${testTo}`);
    }, 'Could not send the test email');

    const remove = () => {
        if (!window.confirm('Remove these email settings? Messages and password reset links will stop.')) return;
        run('remove', async () => {
            await api.delete('/mail/settings');
            applySaved({ configured: false });
            await loadAudience();
            showToast('success', 'Email settings removed');
        }, 'Could not remove email settings');
    };

    const send = e => {
        e.preventDefault();
        const count = audience?.[message.audience] ?? 0;
        if (!window.confirm(`Send this message to ${count} email address${count === 1 ? '' : 'es'}?`)) return;
        run('send', async () => {
            const { sent, failed } = (await api.post('/mail/send', message, { timeout: 180000 })).data.data;
            setMessage(m => ({ ...m, subject: '', message: '' }));
            showToast(failed ? 'error' : 'success', failed ? `Sent ${sent}, could not send ${failed}` : `Message sent to ${sent}`);
        }, 'Could not send the message');
    };

    if (loadError) return <div className="profile-card mail-card"><p className="mail-note">{loadError}</p></div>;
    if (!audience || (isOwner && !saved)) return <div className="profile-card mail-card"><p className="mail-note">Loading…</p></div>;

    const count = audience[message.audience] ?? 0;
    const field = (label, name, props = {}) => (
        <label className="mail-field">
            <span>{label}</span>
            <input className="form-input" name={name} value={form[name]} onChange={change} {...props} />
        </label>
    );

    return (
        <>
            {isOwner && (
                <form className="profile-card mail-card" onSubmit={save}>
                    <div className="mail-head">
                        <h2 className="card-title">Mail server (SMTP)</h2>
                        <span className={`mail-badge ${saved.configured ? 'on' : ''}`}>{saved.configured ? 'Set up' : 'Not set up'}</span>
                    </div>
                    <p className="mail-note">
                        Messages and password reset links for your shop go out through this server.
                        For Gmail, use smtp.gmail.com with an App Password.
                    </p>
                    <div className="mail-grid">
                        {field('SMTP server', 'host', { placeholder: 'smtp.gmail.com', required: true, autoComplete: 'off' })}
                        <label className="mail-field">
                            <span>Security</span>
                            <select className="form-input" name="security" value={form.security} onChange={change}>
                                <option value="STARTTLS">STARTTLS</option>
                                <option value="SSL">SSL / TLS</option>
                                <option value="NONE">None (not encrypted)</option>
                            </select>
                        </label>
                        {field('Port', 'port', { inputMode: 'numeric', required: true })}
                        {field('SMTP ID (username)', 'username', { placeholder: 'you@yourshop.com', autoComplete: 'off' })}
                        {field('SMTP password', 'password', { type: 'password', autoComplete: 'new-password', placeholder: saved.passwordSet ? 'Saved. Leave empty to keep it' : '' })}
                        {field('Sender email', 'fromEmail', { type: 'email', placeholder: 'Same as SMTP ID if empty' })}
                        {field('Sender name', 'fromName', { placeholder: 'Your shop name' })}
                    </div>
                    <div className="mail-actions">
                        <button type="submit" className="btn-primary" disabled={!!busy}>{busy === 'save' ? 'Saving…' : 'Save email settings'}</button>
                        {saved.configured && (
                            <button type="button" className="btn-refresh" onClick={remove} disabled={!!busy}>Remove</button>
                        )}
                    </div>
                    {saved.configured && (
                        <div className="mail-test">
                            <label className="mail-field">
                                <span>Send a test email to</span>
                                <input className="form-input" type="email" value={testTo} onChange={e => setTestTo(e.target.value)} />
                            </label>
                            <button type="button" className="btn-refresh" onClick={sendTest} disabled={!!busy || !testTo}>
                                {busy === 'test' ? 'Sending…' : 'Send test'}
                            </button>
                        </div>
                    )}
                </form>
            )}

            <form className="profile-card mail-card" onSubmit={send}>
                <h2 className="card-title">Send a message</h2>
                {!audience.configured ? (
                    <p className="mail-note">{isOwner ? 'Save your mail server above to send messages.' : 'Ask the shop owner to set up email first.'}</p>
                ) : (
                    <>
                        <p className="mail-note">Each person gets their own email. One message reaches up to {audience.limit} addresses.</p>
                        <label className="mail-field">
                            <span>To</span>
                            <select className="form-input" value={message.audience} onChange={e => setMessage(m => ({ ...m, audience: e.target.value }))}>
                                <option value="employees">Employees ({audience.employees})</option>
                                <option value="customers">Customers ({audience.customers})</option>
                                <option value="all">Employees and customers ({audience.all})</option>
                            </select>
                        </label>
                        <label className="mail-field">
                            <span>Subject</span>
                            <input className="form-input" value={message.subject} maxLength={150} required onChange={e => setMessage(m => ({ ...m, subject: e.target.value }))} />
                        </label>
                        <label className="mail-field">
                            <span>Message</span>
                            <textarea className="form-input" rows={6} value={message.message} maxLength={5000} required onChange={e => setMessage(m => ({ ...m, message: e.target.value }))} />
                        </label>
                        <div className="mail-actions">
                            <button type="submit" className="btn-primary" disabled={!!busy || !count}>
                                {busy === 'send' ? 'Sending…' : `Send to ${count}`}
                            </button>
                        </div>
                    </>
                )}
            </form>
        </>
    );
}
