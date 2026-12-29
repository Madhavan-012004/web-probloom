import React, { useState, useEffect } from 'react'
import api from '../api/client.js'
import './MasterBackoffice.css'

export default function MaintenanceBanners() {
    const [banners, setBanners] = useState([])
    const [loading, setLoading] = useState(true)
    const [formData, setFormData] = useState({
        title: 'System Under Maintenance',
        message: 'We are currently upgrading the ProBloom cluster for better performance.',
        fromTime: '',
        toTime: '',
        isActive: true
    })

    const fetchBanners = async () => {
        setLoading(true)
        try {
            const res = await api.get('/master/banners')
            if (res.data?.data && Array.isArray(res.data.data)) {
                setBanners(res.data.data)
                localStorage.setItem('master_maintenance_banners', JSON.stringify(res.data.data))
            } else {
                const local = JSON.parse(localStorage.getItem('master_maintenance_banners') || '[]')
                setBanners(local)
            }
        } catch (err) {
            console.warn('Failed to load banners from server, using local cache', err)
            const local = JSON.parse(localStorage.getItem('master_maintenance_banners') || '[]')
            setBanners(local)
        } finally {
            setLoading(false)
        }
    }

    useEffect(() => {
        fetchBanners()
    }, [])

    const handleChange = (e) => {
        const value = e.target.type === 'checkbox' ? e.target.checked : e.target.value
        setFormData(prev => ({ ...prev, [e.target.name]: value }))
    }

    const fillSample = () => {
        const today = new Date().toLocaleDateString('en-GB', { day: '2-digit', month: 'short', year: 'numeric' }).toUpperCase()
        const now = new Date()
        // datetime-local shows local time; toISOString alone would give UTC
        const local = ms => new Date(ms - now.getTimezoneOffset() * 60000).toISOString().slice(0, 16)
        const from = local(now.getTime() + 30 * 60000)
        const to = local(now.getTime() + 4.5 * 3600000)
        setFormData({
            title: `System Upgrade Today ${today} (04:00 PM – 08:00 PM)`,
            message: `Please save progress and log out before 3:45 PM to avoid disruption`,
            fromTime: from,
            toTime: to,
            isActive: true
        })
    }

    const handleSubmit = async (e) => {
        e.preventDefault()
        const newBanner = {
            id: Date.now(),
            title: formData.title,
            message: formData.message,
            fromTime: formData.fromTime,
            toTime: formData.toTime,
            isActive: formData.isActive,
            createdAt: new Date().toISOString()
        }

        // Always save locally first so it immediately works in JS
        const currentLocal = JSON.parse(localStorage.getItem('master_maintenance_banners') || '[]')
        const updatedLocal = [newBanner, ...currentLocal]
        localStorage.setItem('master_maintenance_banners', JSON.stringify(updatedLocal))
        window.dispatchEvent(new Event('maintenance-updated'))

        try {
            await api.post('/master/banners', formData)
        } catch (err) {
            console.warn('Backend banner sync failed, saved locally in JS:', err)
        }

        setFormData({ ...formData, fromTime: '', toTime: '' })
        alert('Banner published.')
    }

    const handleDelete = async (id) => {
        if (!window.confirm('Delete this banner schedule?')) return
        const currentLocal = JSON.parse(localStorage.getItem('master_maintenance_banners') || '[]')
        const updatedLocal = currentLocal.filter(b => b.id !== id)
        localStorage.setItem('master_maintenance_banners', JSON.stringify(updatedLocal))
        setBanners(updatedLocal)

        window.dispatchEvent(new Event('maintenance-updated'))

        try {
            await api.delete(`/master/banners/${id}`)
        } catch (err) {
            console.warn('Backend banner delete failed, updated locally in JS:', err)
        }
    }

    return (
        <div className="hq-layout">
            <main className="hq-main">
                <form onSubmit={handleSubmit} className="console-card">
                    <div className="console-card-head">
                        <h3>New banner</h3>
                        <button type="button" className="hq-btn hq-btn-outline" onClick={fillSample}>Use sample text</button>
                    </div>
                    <div className="console-form-body">
                        <div className="hq-input-grid">
                            <div className="hq-input-group">
                                <label htmlFor="banner-title">Title</label>
                                <input id="banner-title" type="text" name="title" required value={formData.title} onChange={handleChange} />
                            </div>
                            <div className="hq-input-group">
                                <label htmlFor="banner-message">Message</label>
                                <input id="banner-message" type="text" name="message" required value={formData.message} onChange={handleChange} />
                            </div>
                            <div className="hq-input-group">
                                <label htmlFor="banner-from">Starts</label>
                                <input id="banner-from" type="datetime-local" name="fromTime" required value={formData.fromTime} onChange={handleChange} />
                                <span className="console-hint">Accounts cannot sign in during this time.</span>
                            </div>
                            <div className="hq-input-group">
                                <label htmlFor="banner-to">Ends</label>
                                <input id="banner-to" type="datetime-local" name="toTime" required value={formData.toTime} onChange={handleChange} />
                            </div>
                        </div>
                        <label className="console-check">
                            <input type="checkbox" name="isActive" checked={formData.isActive} onChange={handleChange} />
                            Banner is on
                        </label>
                        <div className="hq-modal-footer">
                            <button type="submit" className="hq-btn hq-btn-prime">Publish banner</button>
                        </div>
                    </div>
                </form>

                <h3 className="console-section">Scheduled banners</h3>
                <div className="hq-table-container">
                    {loading ? (
                        <div className="hq-empty-state"><div className="hq-spinner"></div><p>Loading banners...</p></div>
                    ) : banners.length === 0 ? (
                        <div className="hq-empty-state"><p>No banners scheduled.</p></div>
                    ) : (
                        <table className="hq-data-table">
                            <thead>
                                <tr>
                                    <th>State</th>
                                    <th>Banner</th>
                                    <th>Starts</th>
                                    <th>Ends</th>
                                    <th className="text-right">Actions</th>
                                </tr>
                            </thead>
                            <tbody>
                                {banners.map(b => (
                                    <tr key={b.id} className={!b.isActive ? 'hq-row-suspended' : ''}>
                                        <td>{b.isActive ? <span className="hq-badge hq-badge-active">On</span> : <span className="hq-badge">Off</span>}</td>
                                        <td>
                                            <div className="hq-tenant-name">{b.title}</div>
                                            <div className="hq-tenant-sub">{b.message}</div>
                                        </td>
                                        <td>{new Date(b.fromTime).toLocaleString()}</td>
                                        <td>{new Date(b.toTime).toLocaleString()}</td>
                                        <td className="text-right">
                                            <button className="hq-act-btn hq-btn-delete" onClick={() => handleDelete(b.id)}>Delete</button>
                                        </td>
                                    </tr>
                                ))}
                            </tbody>
                        </table>
                    )}
                </div>
            </main>
        </div>
    )
}
