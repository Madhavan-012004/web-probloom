import React, { useState, useEffect, useMemo } from 'react'
import api from '../api/client.js'
import { DAYS_OF_WEEK, DAY_SHORT_CODES, enrichCustomersWithDays, saveCustomerAssignedDays, getCustomerAssignedDays } from '../utils/customerDayUtils.js'
import { loadBrokerageSettings, loadBrokers, linkCustomerToBroker, loadCustomerBrokerMap } from '../utils/brokerageUtils.js'
import { useNavigate } from 'react-router-dom'
import './Customers.css'

const labelStyle = {
    fontSize: 11,
    fontWeight: 700,
    color: '#475569',
    textTransform: 'uppercase',
    letterSpacing: '0.4px',
    display: 'block',
    marginBottom: 6
};

const inputStyle = {
    width: '100%',
    padding: '12px 14px',
    borderRadius: '8px',
    border: '1.5px solid #cbd5e1',
    background: '#f8fafc',
    fontSize: '13px',
    fontWeight: 600,
    color: '#0f172a',
    transition: 'all 0.15s ease',
    outline: 'none',
    boxSizing: 'border-box'
};

export default function CustomersPage() {
    const navigate = useNavigate()
    const [customers, setCustomers] = useState([])
    const [loading, setLoading] = useState(true)
    const [searchQuery, setSearchQuery] = useState('')
    const [showAddModal, setShowAddModal] = useState(false)
    const [newCustomer, setNewCustomer] = useState({ name: '', phone: '', address: '', gstin: '', assignedDays: [], brokerId: '', brokerName: '' })
    const [adding, setAdding] = useState(false)
    const [editingCustomer, setEditingCustomer] = useState(null)
    const [savingEdit, setSavingEdit] = useState(false)

    // Brokerage integration
    const brokerageSettings = useMemo(() => loadBrokerageSettings(), [])
    const brokerageEnabled = brokerageSettings.allowBrokerageFee
    const allBrokers = useMemo(() => loadBrokers(), [brokerageEnabled])
    const customerBrokerMap = useMemo(() => loadCustomerBrokerMap(), [brokerageEnabled])

    // User Access Control (Owner / Manager vs Staff)
    const currentUser = useMemo(() => {
        try {
            return JSON.parse(localStorage.getItem('km_user') || '{}')
        } catch (e) {
            return {}
        }
    }, [])

    const isOwnerOrManager = useMemo(() => {
        if (!currentUser || !currentUser.role) return true // fallback default
        const role = String(currentUser.role).toLowerCase()
        return ['owner', 'manager', 'admin'].includes(role) || Boolean(currentUser.isProBloomAdmin)
    }, [currentUser])

    // Pagination
    const [currentPage, setCurrentPage] = useState(1)
    const ITEMS_PER_PAGE = 20

    // History Modal State
    const [historyCustomer, setHistoryCustomer] = useState(null)
    const [historyOrders, setHistoryOrders] = useState([])
    const [loadingHistory, setLoadingHistory] = useState(false)
    const [selectedOrder, setSelectedOrder] = useState(null)
    const [mobileHistoryTab, setMobileHistoryTab] = useState('list') // 'list' or 'detail'

    useEffect(() => {
        loadCustomers()
    }, [])

    const loadCustomers = async () => {
        setLoading(true)
        try {
            const res = await api.get('/customers')
            let rawList = []
            if (Array.isArray(res.data)) {
                rawList = res.data
            } else if (res.data?.data && Array.isArray(res.data.data)) {
                rawList = res.data.data
            }

            // Blend active brokers if not already present in customer list
            const brokers = loadBrokers().filter(b => b.status === 'active')
            const blended = [...rawList]
            brokers.forEach(b => {
                const bPhone = String(b.mobile || b.phone || '').trim()
                const bName = String(b.name || '').trim().toLowerCase()
                const exists = blended.some(c =>
                    (bPhone && String(c.phone || '').trim() === bPhone) ||
                    (bName && String(c.name || '').trim().toLowerCase() === bName)
                )
                if (!exists && (bPhone || bName)) {
                    blended.push({
                        id: b.id,
                        _id: b.id,
                        name: b.name,
                        phone: bPhone,
                        address: b.address || '',
                        category: b.category || 'Broker',
                        role: 'CUSTOMER',
                        isBroker: true,
                        loyaltyPoints: b.availablePoints || 0,
                    })
                }
            })

            setCustomers(enrichCustomersWithDays(blended))
        } catch (err) {
            console.error("Failed to load customers", err)
            // Fallback to brokers if API fails
            const brokers = loadBrokers().filter(b => b.status === 'active').map(b => ({
                id: b.id,
                _id: b.id,
                name: b.name,
                phone: b.mobile || b.phone || '',
                address: b.address || '',
                category: b.category || 'Broker',
                role: 'CUSTOMER',
                isBroker: true,
                loyaltyPoints: b.availablePoints || 0,
            }))
            setCustomers(enrichCustomersWithDays(brokers))
        } finally {
            setLoading(false)
        }
    }

    const handleAddCustomer = async (e) => {
        e.preventDefault()
        if (!newCustomer.name || !newCustomer.phone) return
        setAdding(true)
        try {
            const res = await api.post('/customers', {
                name: newCustomer.name,
                phone: newCustomer.phone,
                address: newCustomer.address,
                gstin: newCustomer.gstin,
                role: 'CUSTOMER'
            })
            const createdId = res.data?.id || res.data?._id || res.data?.data?.id || res.data?.data?._id || newCustomer.phone
            const daysToSave = Array.isArray(newCustomer.assignedDays) ? newCustomer.assignedDays : []
            if (createdId) saveCustomerAssignedDays(createdId, daysToSave)
            saveCustomerAssignedDays(newCustomer.phone, daysToSave)

            // Link broker if selected
            if (newCustomer.brokerId && createdId) {
                linkCustomerToBroker(String(createdId), newCustomer.brokerId)
            }

            setShowAddModal(false)
            setNewCustomer({ name: '', phone: '', address: '', gstin: '', assignedDays: [], brokerId: '', brokerName: '' })
            loadCustomers()
        } catch (err) {
            console.error("Failed to add customer", err)
            alert(err.response?.data?.message || 'Failed to add customer')
        } finally {
            setAdding(false)
        }
    }

    const handleSaveCustomerEdit = async (e) => {
        e.preventDefault()
        if (!editingCustomer || !editingCustomer.name) return
        setSavingEdit(true)
        try {
            const custId = editingCustomer.id || editingCustomer._id
            const daysToSave = Array.isArray(editingCustomer.assignedDays) ? editingCustomer.assignedDays : []
            saveCustomerAssignedDays(editingCustomer, daysToSave)

            const updatePayload = {
                id: custId,
                name: editingCustomer.name,
                phone: editingCustomer.phone,
                address: editingCustomer.address || '',
                gstin: editingCustomer.gstin || '',
                email: editingCustomer.email || '',
                bankAccountName: editingCustomer.bankAccountName || '',
                bankAccountNumber: editingCustomer.bankAccountNumber || '',
                bankIfsc: editingCustomer.bankIfsc || '',
                bankName: editingCustomer.bankName || '',
                bankBranch: editingCustomer.bankBranch || '',
            }

            try {
                // Primary: call POST /customers (supported by backend)
                await api.post('/customers', updatePayload)
            } catch (apiErr) {
                console.warn("[Customers] POST sync notice:", apiErr)
                try {
                    if (custId) await api.put(`/customers/${custId}`, updatePayload)
                } catch (_) { }
            }

            // Immediately update local UI state & cache so changes apply instantly without error alert
            setCustomers(prev => {
                const updated = prev.map(c => {
                    const isMatch = (c.id && custId && String(c.id) === String(custId)) ||
                        (c._id && custId && String(c._id) === String(custId)) ||
                        (c.phone && editingCustomer.phone && String(c.phone) === String(editingCustomer.phone))
                    return isMatch ? { ...c, ...editingCustomer, ...updatePayload, assignedDays: daysToSave } : c
                })
                try { localStorage.setItem('km_customers', JSON.stringify(updated)) } catch (_) { }
                return updated
            })

            // Link broker if changed
            if (custId !== undefined && editingCustomer.brokerId !== undefined) {
                linkCustomerToBroker(String(custId), editingCustomer.brokerId || null)
            }

            setEditingCustomer(null)
            loadCustomers()
        } catch (err) {
            console.error("Failed to save customer edit", err)
        } finally {
            setSavingEdit(false)
        }
    }

    const handleDeleteCustomer = async (id, name) => {
        if (!isOwnerOrManager) {
            alert("Only Owners or Admins are authorized to delete customers.")
            return
        }
        if (!window.confirm(`Are you sure you want to delete ${name}?`)) return
        try {
            await api.delete(`/customers/${id}`)
            loadCustomers()
        } catch (err) {
            console.error("Failed to delete customer", err)
            alert(err.response?.data?.message || 'Failed to delete customer')
        }
    }

    const handleViewHistory = async (customer) => {
        setHistoryCustomer(customer)
        setLoadingHistory(true)
        setHistoryOrders([])
        setSelectedOrder(null)
        setMobileHistoryTab('list')
        try {
            const res = await api.get(`/orders/history?search=${customer.phone}`)
            if (res.data?.data?.orders) {
                setHistoryOrders(res.data.data.orders)
            } else if (res.data?.orders) {
                setHistoryOrders(res.data.orders)
            } else if (Array.isArray(res.data)) {
                setHistoryOrders(res.data)
            }
        } catch (err) {
            console.error("Failed to load history", err)
            alert("Could not load purchase history.")
        } finally {
            setLoadingHistory(false)
        }
    }

    // --- Filtering & Sorting ---
    const displayedCustomers = useMemo(() => {
        let result = [...customers]

        // Apply text search
        if (searchQuery) {
            const q = searchQuery.toLowerCase()
            result = result.filter(c =>
                (c.name && c.name.toLowerCase().includes(q)) ||
                (c.phone && c.phone.includes(q))
            )
        }

        // default alphabetical
        result.sort((a, b) => (a.name || '').localeCompare(b.name || ''))

        return result
    }, [customers, searchQuery])

    // Reset pagination when search changes
    useEffect(() => {
        setCurrentPage(1)
    }, [searchQuery])

    const totalPages = Math.ceil(displayedCustomers.length / ITEMS_PER_PAGE)
    const paginatedCustomers = displayedCustomers.slice((currentPage - 1) * ITEMS_PER_PAGE, currentPage * ITEMS_PER_PAGE)

    // Utility for Avatar colors
    const getAvatarColor = (name) => {
        const colors = [
            'linear-gradient(135deg, #f6d365 0%, #fda085 100%)',
            'linear-gradient(135deg, #84fab0 0%, #8fd3f4 100%)',
            'linear-gradient(135deg, #a1c4fd 0%, #c2e9fb 100%)',
            'linear-gradient(135deg, #ff9a9e 0%, #fecfef 99%, #fecfef 100%)',
            'linear-gradient(135deg, #fbc2eb 0%, #a6c1ee 100%)',
            'linear-gradient(135deg, #4facfe 0%, #00f2fe 100%)'
        ]
        const charCode = (name || 'A').charCodeAt(0)
        return colors[charCode % colors.length]
    }

    const cleanPhone = (p) => (p || '').replace(/[^0-9]/g, '')

    return (
        <div className="customers-page animate-fade-in">
            {/* DIRECTORY SECTION */}
            <div className="directory-container glass-panel" style={{ marginTop: '10px' }}>
                <div className="directory-header">
                    <div className="directory-title-wrapper">
                        <h2 className="directory-title">Customer Directory</h2>
                        {brokerageEnabled && (
                            <button
                                onClick={() => navigate('/brokers')}
                                style={{ marginLeft: 10, padding: '4px 12px', background: 'linear-gradient(135deg,#6366f1,#8b5cf6)', color: '#fff', border: 'none', borderRadius: 20, fontSize: 12, fontWeight: 700, cursor: 'pointer', display: 'inline-flex', alignItems: 'center', gap: 4 }}
                            >
                                🤝 {brokerageSettings.brokerLabel || 'Brokers'}
                            </button>
                        )}
                        <span className="directory-count-badge">
                            {customers.length} Total
                        </span>
                    </div>

                    <div className="directory-actions">
                        <div className="search-bar">
                            <span className="search-icon">🔍</span>
                            <input
                                type="text"
                                placeholder="Search Name or Phone..."
                                value={searchQuery}
                                onChange={(e) => setSearchQuery(e.target.value)}
                            />
                            {searchQuery && (
                                <button className="clear-search" onClick={() => setSearchQuery('')}>✕</button>
                            )}
                        </div>
                        <button className="btn-premium-add" onClick={() => setShowAddModal(true)}>
                            <span className="icon">➕</span> Add New
                        </button>
                    </div>
                </div>

                <div className="directory-content">
                    {loading ? (
                        <div className="state-container">
                            <div className="premium-spinner"></div>
                            <p>Loading database...</p>
                        </div>
                    ) : displayedCustomers.length === 0 ? (
                        <div className="state-container empty-state">
                            <div className="empty-icon-3d">📭</div>
                            <h3>No Customers Found</h3>
                            <p>Your search returned no results. Try adjusting the filters or adding a new customer.</p>
                        </div>
                    ) : (
                        <>
                            {/* MOBILE CARD VIEW (VISIBLE ON SMALL SCREENS) */}
                            <div className="mobile-customer-cards">
                                {paginatedCustomers.map((customer) => {
                                    const initials = (customer.name || 'U').substring(0, 2).toUpperCase()
                                    const rawPhone = cleanPhone(customer.phone)

                                    return (
                                        <div key={customer.id || customer._id} className="customer-card-mobile">
                                            <div className="card-mobile-top">
                                                <div className="customer-avatar" style={{ background: getAvatarColor(customer.name) }}>
                                                    {initials}
                                                </div>
                                                <div className="card-mobile-info">
                                                    <div className="customer-name">{customer.name || 'Unknown'}</div>
                                                    <div className="contact-cell">
                                                        <span className="phone-number">{customer.phone}</span>
                                                    </div>
                                                    {/* Broker badge */}
                                                    {brokerageEnabled && customerBrokerMap[String(customer.id || customer._id || customer.phone)] && (() => {
                                                        const b = allBrokers.find(b => b.id === customerBrokerMap[String(customer.id || customer._id || customer.phone)])
                                                        return b ? <span style={{ fontSize: 10, fontWeight: 700, color: '#6366f1', background: '#eef2ff', borderRadius: 10, padding: '2px 7px', display: 'inline-block', marginTop: 2 }}>🤝 {b.name}</span> : null
                                                    })()}
                                                    <div style={{ display: 'flex', flexWrap: 'wrap', gap: '4px', marginTop: '5px' }}>
                                                        {(customer.assignedDays && customer.assignedDays.length > 0) ? (
                                                            customer.assignedDays.map(day => (
                                                                <span key={day} style={{
                                                                    fontSize: '10px',
                                                                    fontWeight: 700,
                                                                    padding: '2px 6px',
                                                                    borderRadius: '10px',
                                                                    background: '#e0f2fe',
                                                                    color: '#0369a1',
                                                                    border: '1px solid #bae6fd'
                                                                }}>
                                                                    🗓️ {DAY_SHORT_CODES[day] || day}
                                                                </span>
                                                            ))
                                                        ) : (
                                                            <span style={{ fontSize: '10px', color: '#94a3b8' }}>🗓️ All Days</span>
                                                        )}
                                                    </div>
                                                </div>
                                                <div className={`loyalty-pill ${customer.loyaltyPoints > 0 ? 'active' : 'inactive'}`}>
                                                    <span className="star-icon">⭐</span>
                                                    <span>{customer.loyaltyPoints ? customer.loyaltyPoints.toFixed(2) : '0.00'}</span>
                                                </div>
                                            </div>

                                            <div className="card-mobile-quick-actions">
                                                <div className="action-row-primary">
                                                    {rawPhone ? (
                                                        <>
                                                            <a href={`tel:${rawPhone}`} className="quick-chip-btn call-chip" title="Call Customer">
                                                                📞 Call
                                                            </a>
                                                            <a href={`https://wa.me/${rawPhone.length === 10 ? '91' + rawPhone : rawPhone}`} target="_blank" rel="noopener noreferrer" className="quick-chip-btn wa-chip" title="Chat on WhatsApp">
                                                                💬 WhatsApp
                                                            </a>
                                                        </>
                                                    ) : (
                                                        <span className="no-phone-tag">No Phone Number</span>
                                                    )}
                                                </div>
                                                <div className="action-row-secondary">
                                                    <button
                                                        className="quick-chip-btn edit-chip"
                                                        onClick={() => setEditingCustomer(customer)}
                                                        title="Edit Customer"
                                                    >
                                                        ✏️ Edit
                                                    </button>
                                                    <button
                                                        className="quick-chip-btn history-chip"
                                                        onClick={() => handleViewHistory(customer)}
                                                        title="Purchase History"
                                                    >
                                                        📄 History
                                                    </button>
                                                    {isOwnerOrManager && (
                                                        <button
                                                            className="quick-chip-btn delete-chip"
                                                            onClick={() => handleDeleteCustomer(customer.id || customer._id, customer.name)}
                                                            title="Delete Customer"
                                                        >
                                                            🗑️ Delete
                                                        </button>
                                                    )}
                                                </div>
                                            </div>
                                        </div>
                                    )
                                })}
                            </div>

                            {/* DESKTOP TABLE VIEW (HIDDEN ON SMALL SCREENS) */}
                            <div className="premium-table-wrapper desktop-customer-table">
                                <table className="premium-table">
                                    <thead>
                                        <tr>
                                            <th>Customer</th>
                                            <th>Contact &amp; Quick Connect</th>
                                            <th>Assigned Visit Days</th>
                                            <th>Loyalty Points</th>
                                            <th>Last Visit</th>
                                            <th style={{ textAlign: 'right' }}>Actions</th>
                                        </tr>
                                    </thead>
                                    <tbody>
                                        {paginatedCustomers.map((customer) => {
                                            const initials = (customer.name || 'U').substring(0, 2).toUpperCase()
                                            const rawPhone = cleanPhone(customer.phone)

                                            return (
                                                <tr key={customer.id || customer._id} className="table-row-animate">
                                                    <td>
                                                        <div className="customer-cell">
                                                            <div className="customer-avatar" style={{ background: getAvatarColor(customer.name) }}>
                                                                {initials}
                                                            </div>
                                                            <div className="customer-name-group">
                                                                <div style={{ display: 'flex', alignItems: 'center', gap: '6px' }}>
                                                                    <span className="customer-name">{customer.name || 'Unknown'}</span>
                                                                    {(customer.isBroker || (brokerageEnabled && customerBrokerMap[String(customer.id || customer._id || customer.phone)])) && (
                                                                        <span style={{ fontSize: '10px', fontWeight: 700, color: '#6366f1', background: '#eef2ff', border: '1px solid #c7d2fe', borderRadius: '12px', padding: '1px 7px', whiteSpace: 'nowrap' }}>
                                                                            🤝 Broker{customer.category ? ` (${customer.category})` : ''}
                                                                        </span>
                                                                    )}
                                                                </div>
                                                            </div>
                                                        </div>
                                                    </td>
                                                    <td>
                                                        <div className="contact-cell">
                                                            <span className="phone-number">{customer.phone}</span>
                                                            {rawPhone && (
                                                                <div style={{ display: 'inline-flex', gap: '6px', marginLeft: '8px' }}>
                                                                    <a href={`tel:${rawPhone}`} style={{ textDecoration: 'none', fontSize: '13px' }} title="Call Customer">📞</a>
                                                                    <a href={`https://wa.me/${rawPhone.length === 10 ? '91' + rawPhone : rawPhone}`} target="_blank" rel="noopener noreferrer" style={{ textDecoration: 'none', fontSize: '13px' }} title="WhatsApp">💬</a>
                                                                </div>
                                                            )}
                                                        </div>
                                                    </td>
                                                    <td>
                                                        <div style={{ display: 'flex', flexWrap: 'wrap', gap: '4px' }}>
                                                            {(customer.assignedDays && customer.assignedDays.length > 0) ? (
                                                                customer.assignedDays.map(day => (
                                                                    <span key={day} style={{
                                                                        fontSize: '10.5px',
                                                                        fontWeight: 700,
                                                                        padding: '2px 7px',
                                                                        borderRadius: '12px',
                                                                        background: '#e0f2fe',
                                                                        color: '#0369a1',
                                                                        border: '1px solid #bae6fd',
                                                                        whiteSpace: 'nowrap'
                                                                    }}>
                                                                        🗓️ {DAY_SHORT_CODES[day] || day}
                                                                    </span>
                                                                ))
                                                            ) : (
                                                                <span style={{ fontSize: '11px', color: '#94a3b8', fontStyle: 'italic' }}>All Days</span>
                                                            )}
                                                        </div>
                                                    </td>
                                                    <td>
                                                        <div className={`loyalty-pill ${customer.loyaltyPoints > 0 ? 'active' : 'inactive'}`}>
                                                            <span className="star-icon">⭐</span>
                                                            <span className="points-text">{customer.loyaltyPoints ? customer.loyaltyPoints.toFixed(2) : '0.00'} Pts</span>
                                                        </div>
                                                    </td>
                                                    <td>
                                                        <div style={{ display: 'flex', flexDirection: 'column', gap: '2px' }}>
                                                            <span className="date-cell" style={{ color: 'var(--text-secondary)' }}>
                                                                {customer.lastVisit ? new Date(customer.lastVisit).toLocaleDateString(undefined, { year: 'numeric', month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' }) : (customer.createdAt ? new Date(customer.createdAt).toLocaleDateString(undefined, { year: 'numeric', month: 'short', day: 'numeric' }) : 'N/A')}
                                                            </span>
                                                            {(() => {
                                                                const rawDate = customer.lastVisit || customer.lastPurchaseDate || customer.lastOrderDate || customer.createdAt;
                                                                if (!rawDate) return <span style={{ color: '#ef4444', fontWeight: 600, fontSize: '11px' }}>🔴 Inactive (No orders)</span>;
                                                                const d = new Date(rawDate);
                                                                if (isNaN(d.getTime())) return <span style={{ color: '#ef4444', fontWeight: 600, fontSize: '11px' }}>🔴 Inactive</span>;
                                                                const diffDays = Math.floor((new Date() - d) / (1000 * 60 * 60 * 24));
                                                                if (diffDays <= 7) return <span style={{ color: '#22c55e', fontWeight: 600, fontSize: '11px' }}>🟢 Active ({diffDays === 0 ? 'Today' : `${diffDays}d ago`})</span>;
                                                                if (diffDays <= 30) return <span style={{ color: '#eab308', fontWeight: 600, fontSize: '11px' }}>🟡 Moderate ({diffDays}d ago)</span>;
                                                                return <span style={{ color: '#ef4444', fontWeight: 600, fontSize: '11px' }}>🔴 Inactive ({diffDays}d ago)</span>;
                                                            })()}
                                                        </div>
                                                    </td>
                                                    <td style={{ textAlign: 'right' }}>
                                                        <div className="hq-actions-wrapper">
                                                            <button
                                                                className="hq-act-btn hq-btn-edit"
                                                                onClick={() => setEditingCustomer(customer)}
                                                                title="Edit Customer / Party Details"
                                                            >
                                                                ✏️ Edit
                                                            </button>
                                                            <button
                                                                className="hq-act-btn hq-btn-history"
                                                                onClick={() => handleViewHistory(customer)}
                                                                title="Purchase History"
                                                            >
                                                                📄 History
                                                            </button>
                                                            {isOwnerOrManager && (
                                                                <button
                                                                    className="hq-act-btn hq-btn-delete"
                                                                    onClick={() => handleDeleteCustomer(customer.id || customer._id, customer.name)}
                                                                    title="Delete Customer"
                                                                >
                                                                    🗑️ Delete
                                                                </button>
                                                            )}
                                                        </div>
                                                    </td>
                                                </tr>
                                            )
                                        })}
                                    </tbody>
                                </table>
                            </div>

                            {/* PAGINATION */}
                            {totalPages > 1 && (
                                <div style={{ display: 'flex', justifyContent: 'center', alignItems: 'center', gap: '15px', padding: '15px', borderTop: '1px solid var(--border)' }}>
                                    <button
                                        className="tj-btn tj-btn--ghost"
                                        onClick={() => setCurrentPage(prev => Math.max(prev - 1, 1))}
                                        disabled={currentPage === 1}
                                    >
                                        Prev
                                    </button>
                                    <span style={{ fontSize: '0.9rem', color: 'var(--text-secondary)' }}>Page {currentPage} of {totalPages}</span>
                                    <button
                                        className="tj-btn tj-btn--ghost"
                                        onClick={() => setCurrentPage(prev => Math.min(prev + 1, totalPages))}
                                        disabled={currentPage === totalPages}
                                    >
                                        Next
                                    </button>
                                </div>
                            )}
                        </>
                    )}
                </div>
            </div>

            {/* SLEEK ADD CUSTOMER MODAL */}
            {showAddModal && (
                <div className="premium-modal-overlay">
                    <div className="premium-modal modal-slide-up">
                        <div className="modal-header-gradient">
                            <div className="modal-title-group">
                                <h3>✨ New Customer</h3>
                                <p>Add a member to your directory</p>
                            </div>
                            <button className="modal-close-glass" onClick={() => setShowAddModal(false)}>✕</button>
                        </div>
                        <div className="modal-body-elegant">
                            <form onSubmit={handleAddCustomer} className="elegant-form">
                                <div className="floating-input-group">
                                    <input
                                        type="text"
                                        id="customerName"
                                        className="floating-input"
                                        placeholder=" "
                                        value={newCustomer.name}
                                        onChange={e => setNewCustomer({ ...newCustomer, name: e.target.value })}
                                        required
                                        autoComplete="off"
                                    />
                                    <label htmlFor="customerName" className="floating-label">Full Name</label>
                                </div>
                                <div className="floating-input-group">
                                    <input
                                        type="tel"
                                        id="customerPhone"
                                        className="floating-input"
                                        placeholder=" "
                                        value={newCustomer.phone}
                                        onChange={e => setNewCustomer({ ...newCustomer, phone: e.target.value })}
                                        required
                                        autoComplete="off"
                                    />
                                    <label htmlFor="customerPhone" className="floating-label">Phone Number</label>
                                </div>

                                <div style={{ marginBottom: 18, marginTop: 10 }}>
                                    <label style={{ fontSize: 11, fontWeight: 700, color: '#475569', textTransform: 'uppercase', letterSpacing: '0.4px', display: 'block', marginBottom: 8 }}>
                                        🗓️ Assign Visit / Service Days
                                    </label>
                                    <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6 }}>
                                        {DAYS_OF_WEEK.map(day => {
                                            const isSelected = (newCustomer.assignedDays || []).includes(day);
                                            return (
                                                <button
                                                    type="button"
                                                    key={day}
                                                    onClick={() => {
                                                        const cur = newCustomer.assignedDays || [];
                                                        const next = isSelected ? cur.filter(d => d !== day) : [...cur, day];
                                                        setNewCustomer({ ...newCustomer, assignedDays: next });
                                                    }}
                                                    style={{
                                                        padding: '6px 12px',
                                                        borderRadius: '20px',
                                                        fontSize: '12px',
                                                        fontWeight: 700,
                                                        border: isSelected ? '1.5px solid #2563eb' : '1.5px solid #cbd5e1',
                                                        background: isSelected ? '#2563eb' : '#f8fafc',
                                                        color: isSelected ? '#ffffff' : '#475569',
                                                        cursor: 'pointer',
                                                        transition: 'all 0.15s'
                                                    }}
                                                >
                                                    {isSelected ? '✓ ' : ''}{day}
                                                </button>
                                            );
                                        })}
                                    </div>
                                    <span style={{ fontSize: 11, color: '#94a3b8', marginTop: 4, display: 'block' }}>
                                        Select days this customer is visited/serviced (Leave empty for all days)
                                    </span>
                                </div>

                                {/* Referred By / Broker dropdown — shown when brokerage is enabled */}
                                {brokerageEnabled && allBrokers.length > 0 && (
                                    <div style={{ marginBottom: 14 }}>
                                        <label style={{ fontSize: 11, fontWeight: 700, color: '#475569', textTransform: 'uppercase', letterSpacing: '0.4px', display: 'block', marginBottom: 6 }}>
                                            🤝 Referred By / {brokerageSettings.brokerLabel || 'Broker'}
                                        </label>
                                        <select
                                            style={{ width: '100%', padding: '11px 14px', borderRadius: '10px', border: '1.5px solid #cbd5e1', background: '#f8fafc', fontSize: 13, fontWeight: 600, color: '#0f172a', outline: 'none' }}
                                            value={newCustomer.brokerId || ''}
                                            onChange={e => {
                                                const b = allBrokers.find(x => x.id === e.target.value)
                                                setNewCustomer({ ...newCustomer, brokerId: e.target.value, brokerName: b?.name || '' })
                                            }}
                                        >
                                            <option value="">— No Broker —</option>
                                            {allBrokers.filter(b => b.status === 'active').map(b => (
                                                <option key={b.id} value={b.id}>{b.name}{b.category ? ` (${b.category})` : ''}</option>
                                            ))}
                                        </select>
                                    </div>
                                )}

                                <div className="modal-actions-glass">
                                    <button type="button" className="btn-glass-cancel" onClick={() => setShowAddModal(false)}>Cancel</button>
                                    <button type="submit" className="btn-glass-submit" disabled={adding}>
                                        {adding ? <span className="spinner-small"></span> : 'Create Profile'}
                                    </button>
                                </div>
                            </form>
                        </div>
                    </div>
                </div>
            )}

            {/* PURCHASE HISTORY MODAL */}
            {historyCustomer && (
                <div className="premium-modal-overlay">
                    <div className="premium-modal modal-slide-up customer-history-modal">
                        <div className="modal-header-gradient" style={{ flexShrink: 0 }}>
                            <div className="modal-title-group">
                                <h3>📄 Purchase History</h3>
                                <p>{historyCustomer.name} ({historyCustomer.phone})</p>
                            </div>
                            <button className="modal-close-glass" onClick={() => { setHistoryCustomer(null); setSelectedOrder(null); }}>✕</button>
                        </div>
                        <div className="history-modal-body">
                            {loadingHistory ? (
                                <div style={{ flex: 1, display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center' }}>
                                    <div className="premium-spinner" style={{ marginBottom: '10px' }}></div>
                                    <p style={{ color: 'var(--text-muted)' }}>Loading history...</p>
                                </div>
                            ) : historyOrders.length === 0 ? (
                                <div style={{ flex: 1, display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center', color: 'var(--text-muted)' }}>
                                    <div style={{ fontSize: '50px', marginBottom: '15px' }}>🛍️</div>
                                    <p>No purchase history found for this customer.</p>
                                </div>
                            ) : (
                                <div className="history-modal-panes">
                                    {/* Left Pane: Orders List */}
                                    <div className={`history-orders-list ${mobileHistoryTab === 'detail' ? 'hide-on-mobile' : ''}`}>
                                        {historyOrders.map((order, i) => (
                                            <div
                                                key={order.id || i}
                                                onClick={() => {
                                                    setSelectedOrder(order)
                                                    setMobileHistoryTab('detail')
                                                }}
                                                className={`history-order-item ${selectedOrder?.id === order.id ? 'active' : ''}`}
                                            >
                                                <div style={{ display: 'flex', justifyContent: 'space-between', marginBottom: '8px' }}>
                                                    <strong style={{ color: 'var(--text-primary)' }}>#{order.orderNumber || order.id}</strong>
                                                    <span style={{ color: 'var(--text-secondary)', fontSize: '0.85rem' }}>
                                                        {new Date(order.createdAt).toLocaleDateString()}
                                                    </span>
                                                </div>
                                                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                                                    <span style={{ fontWeight: 'bold', color: '#22c55e' }}>₹{(order.total || 0).toFixed(2)}</span>
                                                    <span style={{
                                                        padding: '2px 8px', borderRadius: '12px', fontSize: '0.7rem', fontWeight: 'bold',
                                                        background: order.paymentStatus === 'PAID' ? 'rgba(34,197,94,0.1)' : 'rgba(239,68,68,0.1)',
                                                        color: order.paymentStatus === 'PAID' ? '#22c55e' : '#ef4444'
                                                    }}>
                                                        {order.paymentStatus || 'UNKNOWN'}
                                                    </span>
                                                </div>
                                            </div>
                                        ))}
                                    </div>

                                    {/* Right Pane: Order Details */}
                                    <div className={`history-order-detail ${mobileHistoryTab === 'list' ? 'hide-on-mobile' : ''}`}>
                                        {selectedOrder ? (
                                            <div>
                                                <div className="mobile-history-back-btn" onClick={() => setMobileHistoryTab('list')}>
                                                    ← Back to Orders
                                                </div>
                                                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', marginBottom: '24px', paddingBottom: '16px', borderBottom: '1px solid var(--border)' }}>
                                                    <div>
                                                        <h2 style={{ margin: '0 0 8px', fontSize: '20px', color: 'var(--text-primary)' }}>Order #{selectedOrder.orderNumber || selectedOrder.id}</h2>
                                                        <p style={{ margin: 0, color: 'var(--text-secondary)' }}>Placed on {new Date(selectedOrder.createdAt).toLocaleString()}</p>
                                                    </div>
                                                    <div style={{ textAlign: 'right' }}>
                                                        <h2 style={{ margin: '0 0 8px', fontSize: '24px', color: '#22c55e' }}>₹{(selectedOrder.total || 0).toFixed(2)}</h2>
                                                        <p style={{ margin: 0, color: 'var(--text-muted)', fontSize: '0.9rem' }}>Type: {selectedOrder.orderType}</p>
                                                    </div>
                                                </div>

                                                <h4 style={{ marginBottom: '12px', color: 'var(--text-primary)' }}>Items Purchased</h4>
                                                <div className="premium-table-wrapper" style={{ border: '1px solid var(--border)', borderRadius: '8px', overflow: 'hidden' }}>
                                                    <table className="premium-table" style={{ margin: 0 }}>
                                                        <thead>
                                                            <tr>
                                                                <th>Item Name</th>
                                                                <th>Price</th>
                                                                <th>Qty</th>
                                                                <th style={{ textAlign: 'right' }}>Total</th>
                                                            </tr>
                                                        </thead>
                                                        <tbody>
                                                            {selectedOrder.items && selectedOrder.items.length > 0 ? (
                                                                selectedOrder.items.map((item, idx) => (
                                                                    <tr key={idx}>
                                                                        <td>
                                                                            <span style={{ fontWeight: '600', color: 'var(--text-primary)', display: 'block' }}>{item.name}</span>
                                                                            {item.notes && <span style={{ fontSize: '0.8rem', color: 'var(--text-muted)' }}>Note: {item.notes}</span>}
                                                                        </td>
                                                                        <td>₹{(item.price || 0).toFixed(2)}</td>
                                                                        <td><span style={{ background: 'var(--bg-secondary)', padding: '2px 8px', borderRadius: '4px', fontWeight: 'bold' }}>x{item.quantity}</span></td>
                                                                        <td style={{ textAlign: 'right', fontWeight: 'bold', color: 'var(--text-primary)' }}>₹{((item.price || 0) * (item.quantity || 1)).toFixed(2)}</td>
                                                                    </tr>
                                                                ))
                                                            ) : (
                                                                <tr>
                                                                    <td colSpan="4" style={{ textAlign: 'center', padding: '20px', color: 'var(--text-muted)' }}>No items found for this order.</td>
                                                                </tr>
                                                            )}
                                                        </tbody>
                                                    </table>
                                                </div>

                                                <div style={{ marginTop: '20px', background: 'var(--bg-secondary)', padding: '16px', borderRadius: '8px', border: '1px solid var(--border)' }}>
                                                    <div style={{ display: 'flex', justifyContent: 'space-between', marginBottom: '8px', color: 'var(--text-secondary)' }}>
                                                        <span>Subtotal</span>
                                                        <span>₹{(selectedOrder.subtotal || 0).toFixed(2)}</span>
                                                    </div>
                                                    <div style={{ display: 'flex', justifyContent: 'space-between', marginBottom: '8px', color: 'var(--text-secondary)' }}>
                                                        <span>Tax Amount</span>
                                                        <span>₹{(selectedOrder.taxAmount || 0).toFixed(2)}</span>
                                                    </div>
                                                    {(selectedOrder.discountAmount > 0) && (
                                                        <div style={{ display: 'flex', justifyContent: 'space-between', marginBottom: '8px', color: '#ef4444' }}>
                                                            <span>Discount</span>
                                                            <span>-₹{selectedOrder.discountAmount.toFixed(2)}</span>
                                                        </div>
                                                    )}
                                                    {(selectedOrder.pointsRedeemed > 0) && (
                                                        <div style={{ display: 'flex', justifyContent: 'space-between', marginBottom: '8px', color: '#3b82f6' }}>
                                                            <span>Points Redeemed</span>
                                                            <span>-₹{selectedOrder.pointsRedeemed.toFixed(2)}</span>
                                                        </div>
                                                    )}
                                                    <div style={{ display: 'flex', justifyContent: 'space-between', paddingTop: '8px', borderTop: '1px dashed var(--border)', fontWeight: 'bold', color: 'var(--text-primary)', fontSize: '1.1rem' }}>
                                                        <span>Grand Total</span>
                                                        <span>₹{(selectedOrder.total || 0).toFixed(2)}</span>
                                                    </div>
                                                </div>
                                            </div>
                                        ) : (
                                            <div style={{ height: '100%', display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center', color: 'var(--text-muted)' }}>
                                                <div style={{ fontSize: '48px', marginBottom: '16px', opacity: 0.5 }}>🧾</div>
                                                <h3>Select an Order</h3>
                                                <p>Click on an order from the left pane to view its detailed receipt and products.</p>
                                            </div>
                                        )}
                                    </div>
                                </div>
                            )}
                        </div>
                    </div>
                </div>
            )}

            {/* EDIT CUSTOMER MODAL */}
            {editingCustomer && (
                <div
                    style={{
                        position: 'fixed', inset: 0,
                        background: 'rgba(15, 23, 42, 0.60)',
                        backdropFilter: 'blur(6px)',
                        zIndex: 99999,
                        display: 'flex',
                        alignItems: 'center',
                        justifyContent: 'center',
                        padding: '24px',
                    }}
                    onClick={e => e.target === e.currentTarget && setEditingCustomer(null)}
                >
                    <div style={{
                        width: '100%',
                        maxWidth: '820px',
                        maxHeight: '90vh',
                        background: '#fff',
                        borderRadius: '16px',
                        boxShadow: '0 32px 80px rgba(0,0,0,0.25)',
                        display: 'flex',
                        flexDirection: 'column',
                        overflow: 'hidden',
                    }}>

                        {/* ── Header ───────────────────────────────────────── */}
                        <div style={{
                            background: 'linear-gradient(135deg, #0f172a 0%, #1e293b 100%)',
                            padding: '22px 32px',
                            display: 'flex',
                            alignItems: 'center',
                            justifyContent: 'space-between',
                            flexShrink: 0,
                        }}>
                            <div>
                                <h3 style={{ margin: 0, color: '#fff', fontSize: 18, fontWeight: 800 }}>✏️ Edit Customer / Party</h3>
                                <p style={{ margin: '3px 0 0', color: '#94a3b8', fontSize: 12 }}>Update party info, GSTIN and bank details for PDF invoices</p>
                            </div>
                            <button
                                onClick={() => setEditingCustomer(null)}
                                style={{
                                    background: 'rgba(255,255,255,0.1)', border: 'none',
                                    color: '#fff', fontWeight: 700, fontSize: 18,
                                    width: 36, height: 36, borderRadius: '50%',
                                    cursor: 'pointer', lineHeight: 1, display: 'flex',
                                    alignItems: 'center', justifyContent: 'center',
                                    transition: 'background 0.15s',
                                }}
                                onMouseEnter={e => e.currentTarget.style.background = '#ef4444'}
                                onMouseLeave={e => e.currentTarget.style.background = 'rgba(255,255,255,0.1)'}
                            >✕</button>
                        </div>

                        {/* ── Body ─────────────────────────────────────────── */}
                        <div style={{ flex: 1, overflowY: 'auto', padding: '28px 32px' }}>
                            <form onSubmit={handleSaveCustomerEdit}>

                                {/* Section 1: Basic Info */}
                                <div style={{ marginBottom: 24 }}>
                                    <div style={{
                                        fontSize: 11, fontWeight: 800, color: '#3b82f6',
                                        textTransform: 'uppercase', letterSpacing: '0.8px',
                                        marginBottom: 14, display: 'flex', alignItems: 'center', gap: 8,
                                    }}>
                                        <span style={{ display: 'inline-block', width: 18, height: 2, background: '#3b82f6', borderRadius: 2 }} />
                                        1. Party Information
                                    </div>
                                    <div className="premium-modal-grid">
                                        {/* Party Name */}
                                        <div style={{ gridColumn: '1 / -1' }}>
                                            <label style={{ fontSize: 11, fontWeight: 700, color: '#475569', textTransform: 'uppercase', letterSpacing: '0.4px', display: 'block', marginBottom: 6 }}>Party / Customer Name *</label>
                                            <input
                                                type="text"
                                                value={editingCustomer.name || ''}
                                                onChange={e => setEditingCustomer({ ...editingCustomer, name: e.target.value })}
                                                required
                                                style={inputStyle}
                                            />
                                        </div>
                                        {/* Phone */}
                                        <div>
                                            <label style={labelStyle}>Phone Number *</label>
                                            <input
                                                type="tel"
                                                value={editingCustomer.phone || ''}
                                                onChange={e => setEditingCustomer({ ...editingCustomer, phone: e.target.value })}
                                                required
                                                style={inputStyle}
                                            />
                                        </div>
                                        {/* GSTIN */}
                                        <div>
                                            <label style={labelStyle}>GSTIN / Tax ID</label>
                                            <input
                                                type="text"
                                                value={editingCustomer.gstin || ''}
                                                onChange={e => setEditingCustomer({ ...editingCustomer, gstin: e.target.value })}
                                                style={inputStyle}
                                            />
                                        </div>
                                        {/* Address – full width */}
                                        <div style={{ gridColumn: '1 / -1' }}>
                                            <label style={labelStyle}>Full Address</label>
                                            <textarea
                                                value={editingCustomer.address || ''}
                                                onChange={e => setEditingCustomer({ ...editingCustomer, address: e.target.value })}
                                                rows={2}
                                                style={{ ...inputStyle, resize: 'vertical', minHeight: 56 }}
                                            />
                                        </div>

                                        {/* Visit / Service Days */}
                                        <div style={{ gridColumn: '1 / -1', marginTop: 4 }}>
                                            <label style={labelStyle}>🗓️ Assign Visit / Service Days</label>
                                            <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6, marginTop: 4 }}>
                                                {DAYS_OF_WEEK.map(day => {
                                                    const isSelected = (editingCustomer.assignedDays || []).includes(day);
                                                    return (
                                                        <button
                                                            type="button"
                                                            key={day}
                                                            onClick={() => {
                                                                const cur = editingCustomer.assignedDays || [];
                                                                const next = isSelected ? cur.filter(d => d !== day) : [...cur, day];
                                                                setEditingCustomer({ ...editingCustomer, assignedDays: next });
                                                            }}
                                                            style={{
                                                                padding: '6px 12px',
                                                                borderRadius: '20px',
                                                                fontSize: '12px',
                                                                fontWeight: 700,
                                                                border: isSelected ? '1.5px solid #2563eb' : '1.5px solid #cbd5e1',
                                                                background: isSelected ? '#2563eb' : '#f8fafc',
                                                                color: isSelected ? '#ffffff' : '#475569',
                                                                cursor: 'pointer',
                                                                transition: 'all 0.15s'
                                                            }}
                                                        >
                                                            {isSelected ? '✓ ' : ''}{day}
                                                        </button>
                                                    );
                                                })}
                                            </div>
                                            <span style={{ fontSize: 11, color: '#94a3b8', marginTop: 4, display: 'block' }}>
                                                Select days this customer is visited/serviced (Leave empty for all days)
                                            </span>
                                        </div>
                                    </div>
                                </div>

                                {/* Section 2: Bank Details */}
                                <div>
                                    <div style={{
                                        fontSize: 11, fontWeight: 800, color: '#10b981',
                                        textTransform: 'uppercase', letterSpacing: '0.8px',
                                        marginBottom: 14, display: 'flex', alignItems: 'center', gap: 8,
                                    }}>
                                        <span style={{ display: 'inline-block', width: 18, height: 2, background: '#10b981', borderRadius: 2 }} />
                                        2. Bank Details (for PDF Invoice)
                                    </div>
                                    <div className="premium-modal-grid">
                                        {/* A/C Holder Name */}
                                        <div>
                                            <label style={labelStyle}>A/C Holder Name</label>
                                            <input
                                                type="text"
                                                value={editingCustomer.bankAccountName || ''}
                                                onChange={e => setEditingCustomer({ ...editingCustomer, bankAccountName: e.target.value })}
                                                style={inputStyle}
                                            />
                                        </div>
                                        {/* A/C Number */}
                                        <div>
                                            <label style={labelStyle}>Account Number</label>
                                            <input
                                                type="text"
                                                value={editingCustomer.bankAccountNumber || ''}
                                                onChange={e => setEditingCustomer({ ...editingCustomer, bankAccountNumber: e.target.value })}
                                                style={inputStyle}
                                            />
                                        </div>
                                        {/* IFSC */}
                                        <div>
                                            <label style={labelStyle}>IFSC Code</label>
                                            <input
                                                type="text"
                                                value={editingCustomer.bankIfsc || ''}
                                                onChange={e => setEditingCustomer({ ...editingCustomer, bankIfsc: e.target.value })}
                                                style={{ ...inputStyle, textTransform: 'uppercase' }}
                                            />
                                        </div>
                                        {/* Bank Name */}
                                        <div>
                                            <label style={labelStyle}>Bank Name</label>
                                            <input
                                                type="text"
                                                value={editingCustomer.bankName || ''}
                                                onChange={e => setEditingCustomer({ ...editingCustomer, bankName: e.target.value })}
                                                style={inputStyle}
                                            />
                                        </div>
                                        {/* Branch – full width */}
                                        <div style={{ gridColumn: '1 / -1' }}>
                                            <label style={labelStyle}>Bank Branch</label>
                                            <input
                                                type="text"
                                                value={editingCustomer.bankBranch || ''}
                                                onChange={e => setEditingCustomer({ ...editingCustomer, bankBranch: e.target.value })}
                                                style={inputStyle}
                                            />
                                        </div>
                                    </div>
                                </div>

                                {/* Broker linking — shown when brokerage is enabled */}
                                {brokerageEnabled && allBrokers.length > 0 && (
                                    <div style={{ marginTop: 16 }}>
                                        <label style={labelStyle}>🤝 Referred By / {brokerageSettings.brokerLabel || 'Broker'}</label>
                                        <select
                                            style={{ ...inputStyle }}
                                            value={editingCustomer.brokerId || customerBrokerMap[String(editingCustomer.id || editingCustomer._id || '')] || ''}
                                            onChange={e => {
                                                const b = allBrokers.find(x => x.id === e.target.value)
                                                setEditingCustomer({ ...editingCustomer, brokerId: e.target.value, brokerName: b?.name || '' })
                                            }}
                                        >
                                            <option value="">— No Broker —</option>
                                            {allBrokers.filter(b => b.status === 'active').map(b => (
                                                <option key={b.id} value={b.id}>{b.name}{b.category ? ` (${b.category})` : ''}</option>
                                            ))}
                                        </select>
                                    </div>
                                )}

                                {/* Footer Actions */}

                                <div style={{
                                    marginTop: 28, paddingTop: 20,
                                    borderTop: '1px solid #e2e8f0',
                                    display: 'flex', justifyContent: 'flex-end', gap: 12,
                                }}>
                                    <button
                                        type="button"
                                        onClick={() => setEditingCustomer(null)}
                                        style={{
                                            padding: '10px 24px', borderRadius: 8,
                                            border: '1.5px solid #cbd5e1',
                                            background: '#fff', color: '#475569',
                                            fontSize: 13, fontWeight: 700, cursor: 'pointer',
                                            transition: 'all 0.15s',
                                        }}
                                    >Cancel</button>
                                    <button
                                        type="submit"
                                        disabled={savingEdit}
                                        style={{
                                            padding: '10px 28px', borderRadius: 8,
                                            border: 'none',
                                            background: 'linear-gradient(135deg, #2563eb, #1d4ed8)',
                                            color: '#fff', fontSize: 13, fontWeight: 800,
                                            cursor: savingEdit ? 'not-allowed' : 'pointer',
                                            opacity: savingEdit ? 0.7 : 1,
                                            boxShadow: '0 4px 12px rgba(37,99,235,0.3)',
                                            transition: 'all 0.15s',
                                        }}
                                    >{savingEdit ? 'Saving…' : '💾 Save Changes'}</button>
                                </div>
                            </form>
                        </div>
                    </div>
                </div>
            )}
        </div>
    )

}
