import React, { useState, useEffect } from 'react';
import api from '../api/client.js';
import socket from '../api/socket.js';
import { useAuth } from '../context/AuthContext.jsx';
import './ZomatoLiveOrdersBar.css';

export default function ZomatoLiveOrdersBar() {
    const { user } = useAuth();
    const [incomingOrder, setIncomingOrder] = useState(null);
    const [prepTime, setPrepTime] = useState(20);
    const [showRejectModal, setShowRejectModal] = useState(false);
    const [rejectReason, setRejectReason] = useState('1');
    const [customReason, setCustomReason] = useState('');
    const [loading, setLoading] = useState(false);

    // Missing Item Checklist State
    const [showChecklistModal, setShowChecklistModal] = useState(false);
    const [checkedItems, setCheckedItems] = useState({});

    // Merchant Agreed Cancellation (MAC) State
    const [macRequest, setMacRequest] = useState(null);

    // Customer Complaints State
    const [complaintRequest, setComplaintRequest] = useState(null);
    const [refundAmount, setRefundAmount] = useState(0);
    const [noRefundReasonId, setNoRefundReasonId] = useState(9);
    const [complaintRejectReason, setComplaintRejectReason] = useState('');
    const [showComplaintRejectInput, setShowComplaintRejectInput] = useState(false);

    // Zomato Chat Support State
    const [chatOpen, setChatOpen] = useState(false);
    const [chatUrl, setChatUrl] = useState('');
    const [unreadChatCount, setUnreadChatCount] = useState(0);

    const restaurantId = user?.role === 'owner' ? user?._id : user?.parentOwnerId;

    useEffect(() => {
        if (!restaurantId || !socket) return;

        const onNewOrder = (data) => {
            console.log('🛵 Zomato New Order received via socket:', data);
            setIncomingOrder(data);
            try {
                const audio = new Audio('https://assets.mixkit.co/active_storage/sfx/2869/2869-preview.mp3');
                audio.play().catch(() => {});
            } catch (_) {}
        };

        const onRiderUpdate = (data) => {
            console.log('🛵 Zomato Rider Update via socket:', data);
            setIncomingOrder(prev => {
                if (prev && prev.externalOrderId === data.externalOrderId) {
                    return {
                        ...prev,
                        deliveryStatus: data.deliveryStatus,
                        riderName: data.riderName || prev.riderName,
                        riderPhone: data.riderPhone || prev.riderPhone,
                        otp: data.otp || prev.otp
                    };
                }
                return prev;
            });
        };

        const onOrderUpdate = (data) => {
            console.log('🛵 Zomato Order Update via socket:', data);
            setIncomingOrder(prev => {
                if (prev && prev.externalOrderId === data.externalOrderId) {
                    return { ...prev, deliveryStatus: data.deliveryStatus || data.status, status: data.status };
                }
                return prev;
            });
        };

        const onMacRequest = (data) => {
            console.log('⚠️ Zomato MAC Cancellation Request received:', data);
            setMacRequest(data);
            try {
                const audio = new Audio('https://assets.mixkit.co/active_storage/sfx/2874/2874-preview.mp3');
                audio.play().catch(() => {});
            } catch (_) {}
        };

        const onComplaint = (data) => {
            console.log('⚠️ Zomato Customer Complaint received:', data);
            setComplaintRequest(data);
            setRefundAmount(data.suggestedRefundAmount || 0);
            setShowComplaintRejectInput(false);
            try {
                const audio = new Audio('https://assets.mixkit.co/active_storage/sfx/2874/2874-preview.mp3');
                audio.play().catch(() => {});
            } catch (_) {}
        };

        const onRatingUpdate = (data) => {
            console.log('⭐ Zomato Customer Rating received:', data);
        };

        socket.on('zomato:newOrder', onNewOrder);
        socket.on('zomato:riderUpdate', onRiderUpdate);
        socket.on('zomato:orderUpdate', onOrderUpdate);
        socket.on('zomato:macRequest', onMacRequest);
        socket.on('zomato:complaint', onComplaint);
        socket.on('zomato:ratingUpdate', onRatingUpdate);

        // Listen for Zomato Chat SDK postMessage events
        const handlePostMessage = (event) => {
            if (event.data && (event.data.type === 'newMessageReceived' || event.data.event === 'newMessageReceived')) {
                console.log('💬 Zomato Chat message received:', event.data);
                setUnreadChatCount(prev => prev + 1);
                try {
                    const audio = new Audio('https://assets.mixkit.co/active_storage/sfx/2870/2870-preview.mp3');
                    audio.play().catch(() => {});
                } catch (_) {}
            }
        };
        window.addEventListener('message', handlePostMessage);

        return () => {
            socket.off('zomato:newOrder', onNewOrder);
            socket.off('zomato:riderUpdate', onRiderUpdate);
            socket.off('zomato:orderUpdate', onOrderUpdate);
            socket.off('zomato:macRequest', onMacRequest);
            socket.off('zomato:complaint', onComplaint);
            socket.off('zomato:ratingUpdate', onRatingUpdate);
            window.removeEventListener('message', handlePostMessage);
        };
    }, [restaurantId]);

    const openChatSupport = async () => {
        setUnreadChatCount(0);
        try {
            const res = await api.get('/integrations/zomato/chat/help');
            if (res.data?.chatUrl) {
                setChatUrl(res.data.chatUrl);
                setChatOpen(true);
            }
        } catch (e) {
            alert('Failed to launch Zomato Support Chat: ' + (e.response?.data?.message || e.message));
        }
    };

    const handleRespondComplaint = async (decision) => {
        if (!complaintRequest) return;
        if (decision === 'REJECTED') {
            if (!showComplaintRejectInput) {
                setShowComplaintRejectInput(true);
                return;
            }
            if (noRefundReasonId === 4 && !complaintRejectReason.trim()) {
                alert('Please enter a specific explanation for rejecting the refund.');
                return;
            }
        }

        setLoading(true);
        try {
            const reasonText = noRefundReasonId === 2 
                ? 'Need clearer photos to understand the issue'
                : (noRefundReasonId === 9 ? 'Complaint is invalid' : (complaintRejectReason.trim() || 'Any Other Reason'));

            await api.post('/integrations/zomato/complaints/respond', {
                complaintId: complaintRequest.complaintId,
                orderId: complaintRequest.externalOrderId,
                decision: decision,
                refundAmount: decision === 'ACCEPTED' ? parseFloat(refundAmount) : 0.0,
                noRefundReasonId: decision === 'REJECTED' ? noRefundReasonId : null,
                noRefundReason: decision === 'REJECTED' ? reasonText : null,
                reason: decision === 'REJECTED' ? reasonText : 'Merchant approved refund'
            });
            alert(`Complaint decision (${decision}) sent to Zomato`);
            setComplaintRequest(null);
            setShowComplaintRejectInput(false);
            setComplaintRejectReason('');
        } catch (e) {
            alert('Failed to respond to complaint: ' + (e.response?.data?.message || e.message));
        } finally {
            setLoading(false);
        }
    };

    const handleConfirm = async () => {
        if (!incomingOrder?.externalOrderId) return;
        setLoading(true);
        try {
            await api.post('/integrations/zomato/order/confirm', {
                orderId: incomingOrder.externalOrderId,
                prepTime: prepTime
            });
            setIncomingOrder(prev => ({ ...prev, deliveryStatus: 'CONFIRMED', status: 'PREPARING' }));
        } catch (e) {
            alert('Failed to confirm order on Zomato: ' + (e.response?.data?.message || e.message));
        } finally {
            setLoading(false);
        }
    };

    // Trigger Ready button click
    const handleReadyClick = () => {
        const tags = incomingOrder?.orderTags || '';
        const hasChecklist = tags.includes('MANDATORY_ITEM_CHECKLIST') || tags.includes('SKIPPABLE_ITEM_CHECKLIST');

        if (hasChecklist) {
            setCheckedItems({});
            setShowChecklistModal(true);
        } else {
            submitMarkReady(null);
        }
    };

    const submitMarkReady = async (itemChecklist) => {
        if (!incomingOrder?.externalOrderId) return;
        setLoading(true);
        try {
            await api.post('/integrations/zomato/order/ready', {
                orderId: incomingOrder.externalOrderId,
                itemCheckList: itemChecklist
            });
            setIncomingOrder(prev => ({ ...prev, deliveryStatus: 'READY', status: 'READY' }));
            setShowChecklistModal(false);
        } catch (e) {
            alert('Failed to mark ready on Zomato: ' + (e.response?.data?.message || e.message));
        } finally {
            setLoading(false);
        }
    };

    const handleReject = async () => {
        if (!incomingOrder?.externalOrderId) return;
        setLoading(true);
        try {
            await api.post('/integrations/zomato/order/reject', {
                orderId: incomingOrder.externalOrderId,
                rejectionMessageId: rejectReason,
                reason: customReason || rejectReason
            });
            setIncomingOrder(null);
            setShowRejectModal(false);
        } catch (e) {
            alert('Failed to reject order on Zomato: ' + (e.response?.data?.message || e.message));
        } finally {
            setLoading(false);
        }
    };

    const handleRespondMac = async (action) => {
        if (!macRequest?.externalOrderId) return;
        setLoading(true);
        try {
            await api.post('/integrations/zomato/order/mac-respond', {
                orderId: macRequest.externalOrderId,
                action: action,
                reason: action === 'ACCEPTED' ? 'Merchant agreed to cancel' : 'Food already prepared and cooking'
            });
            setMacRequest(null);
            if (action === 'ACCEPTED' && incomingOrder?.externalOrderId === macRequest.externalOrderId) {
                setIncomingOrder(null);
            }
        } catch (e) {
            alert('Failed to send cancellation decision: ' + (e.response?.data?.message || e.message));
        } finally {
            setLoading(false);
        }
    };

    const items = incomingOrder?.items || [];
    const allItemsChecked = items.length > 0 && items.every((_, idx) => !!checkedItems[idx]);
    const tags = incomingOrder?.orderTags || '';
    const isPureVeg = tags.includes('PURE_VEG');
    const isSkippable = tags.includes('SKIPPABLE_ITEM_CHECKLIST');

    return (
        <>
            {/* Floating Support Chat Trigger Pill */}
            <div className="zomato-support-float-pill" onClick={openChatSupport} title="Open Zomato Partner Support Chat">
                <span className="zomato-chat-icon">💬</span>
                <span className="zomato-chat-text">Zomato Help</span>
                {unreadChatCount > 0 && (
                    <span className="zomato-chat-badge">{unreadChatCount}</span>
                )}
            </div>
            {/* 1. Main Live Order Card Popup */}
            {incomingOrder && (
                <div className="zomato-order-banner-fixed">
                    <div className="zomato-order-card-popup">
                        <div className="zomato-card-top">
                            <div className="zomato-brand-tag">
                                <span className="zomato-dot-pulse"></span>
                                <strong>ZOMATO ORDER</strong>
                                <span className="zomato-order-tag">#{incomingOrder.externalOrderId}</span>
                            </div>
                            <div className="zomato-top-actions">
                                <span className={`zomato-order-state-badge state-${(incomingOrder.deliveryStatus || 'placed').toLowerCase()}`}>
                                    {incomingOrder.deliveryStatus || 'NEW'}
                                </span>
                                <button className="zomato-dismiss-btn" onClick={() => setIncomingOrder(null)} title="Minimize banner">&times;</button>
                            </div>
                        </div>

                        <div className="zomato-card-content">
                            <div className="zomato-cust-info">
                                <span className="cust-name">👤 {incomingOrder.customerName || 'Customer'}</span>
                                {incomingOrder.customerPhone && <span className="cust-phone">📞 {incomingOrder.customerPhone}</span>}
                            </div>

                            {/* Tags Banner */}
                            {isPureVeg && (
                                <div className="zomato-pure-veg-tag">
                                    🌱 Order is for a pure veg customer
                                </div>
                            )}

                            <div className="zomato-items-list">
                                {items.map((it, idx) => (
                                    <div key={idx} className="zomato-item-line">
                                        <span className="qty">{it.quantity}x</span>
                                        <span className="name">{it.name}</span>
                                        <span className="price">₹{it.price}</span>
                                    </div>
                                ))}
                            </div>

                            <div className="zomato-totals-row">
                                <span>Total Bill:</span>
                                <strong>₹{incomingOrder.total}</strong>
                            </div>

                            {/* Scan Text / QR Badge */}
                            {incomingOrder.scanText && (
                                <div className="zomato-scan-text-badge">
                                    <span>📷 Scan QR/Barcode Text:</span>
                                    <strong>{incomingOrder.scanText}</strong>
                                </div>
                            )}

                            {/* Rider Tracking Info */}
                            {incomingOrder.riderName && (
                                <div className="zomato-rider-info-pill">
                                    🛵 <strong>Rider:</strong> {incomingOrder.riderName} {incomingOrder.riderPhone && `(${incomingOrder.riderPhone})`}
                                    {incomingOrder.otp && <span className="zomato-otp-badge">OTP: {incomingOrder.otp}</span>}
                                </div>
                            )}

                            {/* Action Flow */}
                            <div className="zomato-action-buttons">
                                {(!incomingOrder.deliveryStatus || incomingOrder.deliveryStatus === 'PLACED') && (
                                    <>
                                        <div className="prep-time-selector">
                                            <span>Prep Time:</span>
                                            {[15, 20, 30, 45].map(m => (
                                                <button
                                                    key={m}
                                                    type="button"
                                                    className={`prep-pill ${prepTime === m ? 'selected' : ''}`}
                                                    onClick={() => setPrepTime(m)}
                                                >
                                                    {m}m
                                                </button>
                                            ))}
                                        </div>
                                        <div className="btn-actions-split">
                                            <button className="zomato-accept-btn" onClick={handleConfirm} disabled={loading}>
                                                {loading ? 'Confirming...' : '✅ Accept Order'}
                                            </button>
                                            <button className="zomato-reject-trigger-btn" onClick={() => setShowRejectModal(true)} disabled={loading}>
                                                ❌ Reject
                                            </button>
                                        </div>
                                    </>
                                )}

                                {incomingOrder.deliveryStatus === 'CONFIRMED' && (
                                    <button className="zomato-ready-btn" onClick={handleReadyClick} disabled={loading}>
                                        {loading ? 'Updating...' : '🍲 Mark Food Ready'}
                                    </button>
                                )}

                                {incomingOrder.deliveryStatus === 'READY' && (
                                    <div className="zomato-waiting-rider-note">
                                        ⏳ Food is ready. Waiting for delivery partner to pick up...
                                    </div>
                                )}

                                {incomingOrder.deliveryStatus === 'PICKED_UP' && (
                                    <div className="zomato-picked-up-note">
                                        🛵 Order picked up by rider. On the way to customer!
                                    </div>
                                )}
                            </div>
                        </div>
                    </div>
                </div>
            )}

            {/* 2. Missing Item Checklist Modal (Matching Zomato UI) */}
            {showChecklistModal && incomingOrder && (
                <div className="zomato-checklist-modal-overlay">
                    <div className="zomato-checklist-card">
                        <div className="zomato-checklist-header">
                            <h3>Order ID: {incomingOrder.externalOrderId} marked ready</h3>
                            <p>Confirm the {items.length} items</p>
                        </div>

                        {isPureVeg && (
                            <div className="zomato-checklist-veg-banner">
                                <span className="veg-icon">🌿</span>
                                <div>
                                    <strong>Order is for a pure veg customer</strong>
                                    <p>Please handle with care</p>
                                </div>
                            </div>
                        )}

                        <div className="zomato-checklist-items-scroll">
                            {items.map((item, idx) => (
                                <label key={idx} className="zomato-checklist-item-row">
                                    <div className="item-details">
                                        <span className="veg-badge-square">🟢</span>
                                        <span className="item-text">{item.quantity} x {item.name}</span>
                                    </div>
                                    <input
                                        type="checkbox"
                                        checked={!!checkedItems[idx]}
                                        onChange={e => setCheckedItems({ ...checkedItems, [idx]: e.target.checked })}
                                    />
                                </label>
                            ))}
                        </div>

                        <div className="zomato-checklist-footer">
                            {isSkippable ? (
                                <button type="button" className="zomato-skip-btn" onClick={() => submitMarkReady(false)} disabled={loading}>
                                    Skip
                                </button>
                            ) : (
                                <button type="button" className="zomato-skip-btn disabled" disabled title="Mandatory checklist">
                                    Required
                                </button>
                            )}
                            <button
                                type="button"
                                className={`zomato-submit-btn ${allItemsChecked ? 'ready' : ''}`}
                                disabled={!allItemsChecked || loading}
                                onClick={() => submitMarkReady(true)}
                            >
                                {loading ? 'Submitting...' : 'Submit'}
                            </button>
                        </div>
                    </div>
                </div>
            )}

            {/* 3. Merchant Agreed Cancellation (MAC) Modal */}
            {macRequest && (
                <div className="zomato-mac-modal-overlay">
                    <div className="zomato-mac-card">
                        <div className="zomato-mac-top">
                            <span className="mac-warn-icon">⚠️</span>
                            <h3>Customer Requested Cancellation</h3>
                        </div>
                        <div className="zomato-mac-body">
                            <p>The customer has requested to cancel <strong>Zomato Order #{macRequest.externalOrderId}</strong>.</p>
                            <div className="zomato-mac-reason-box">
                                <strong>Reason:</strong> {macRequest.reason || 'Customer changed mind'}
                            </div>
                            <p className="mac-question">Do you agree to cancel this order? If accepted, a refund will be issued to the customer.</p>
                        </div>
                        <div className="zomato-mac-actions">
                            <button className="zomato-mac-reject-btn" onClick={() => handleRespondMac('REJECTED')} disabled={loading}>
                                🚫 Reject (Food is Cooking)
                            </button>
                            <button className="zomato-mac-accept-btn" onClick={() => handleRespondMac('ACCEPTED')} disabled={loading}>
                                ✅ Accept Cancellation
                            </button>
                        </div>
                    </div>
                </div>
            )}

            {/* 4. POS Order Rejection Modal */}
            {showRejectModal && incomingOrder && (
                <div className="zomato-reject-modal-overlay">
                    <div className="zomato-reject-dialog">
                        <h3>Reject Zomato Order #{incomingOrder.externalOrderId}</h3>
                        <p>Select a reason to inform Zomato and cancel the order:</p>
                        <select value={rejectReason} onChange={e => setRejectReason(e.target.value)}>
                            <option value="1">1 - Items out of stock</option>
                            <option value="5">5 - Kitchen is Full</option>
                            <option value="7">7 - Outlet Closed</option>
                            <option value="3">3 - Nearing closing time</option>
                            <option value="2">2 - No delivery boys available (Self-delivery)</option>
                            <option value="4">4 - Out of Subzone / Area (Self-delivery)</option>
                            <option value="6">6 - Merchant device issue</option>
                        </select>
                        <textarea
                            placeholder="Optional note / custom reason..."
                            value={customReason}
                            onChange={e => setCustomReason(e.target.value)}
                        />
                        <div className="zomato-reject-actions">
                            <button type="button" className="zomato-btn-cancel" onClick={() => setShowRejectModal(false)}>Cancel</button>
                            <button type="button" className="zomato-btn-confirm-reject" onClick={handleReject} disabled={loading}>
                                {loading ? 'Rejecting...' : 'Confirm Rejection'}
                            </button>
                        </div>
                    </div>
                </div>
            )}

            {/* 5. Customer Complaint & Refund Modal */}
            {complaintRequest && (
                <div className="zomato-complaint-modal-overlay">
                    <div className="zomato-complaint-card">
                        <div className="zomato-complaint-top">
                            <span className="complaint-icon">⚠️</span>
                            <div>
                                <h3>Customer Complaint - Order #{complaintRequest.externalOrderId}</h3>
                                <span className="complaint-type-pill">{complaintRequest.complaintType}</span>
                            </div>
                        </div>

                        <div className="zomato-complaint-body">
                            <div className="complaint-desc-box">
                                <strong>Customer Issue:</strong>
                                <p>{complaintRequest.description}</p>
                            </div>

                            {complaintRequest.items && complaintRequest.items.length > 0 && (
                                <div className="complaint-items-list">
                                    <strong>Reported Items:</strong>
                                    {complaintRequest.items.map((it, idx) => (
                                        <div key={idx} className="complaint-item-row">
                                            <span>{it.name || it.item_name || 'Item'} (x{it.quantity || 1})</span>
                                            {it.reason && <span className="item-issue">Reason: {it.reason}</span>}
                                        </div>
                                    ))}
                                </div>
                            )}

                            <div className="complaint-refund-input-group">
                                <label>Refund Amount (₹):</label>
                                <input
                                    type="number"
                                    min="0"
                                    step="0.5"
                                    value={refundAmount}
                                    onChange={e => setRefundAmount(e.target.value)}
                                    placeholder="Enter refund amount"
                                />
                                {complaintRequest.suggestedRefundAmount > 0 && (
                                    <small>Zomato Suggested Refund: ₹{complaintRequest.suggestedRefundAmount}</small>
                                )}
                            </div>

                            {showComplaintRejectInput && (
                                <div className="complaint-reject-reason-box">
                                    <label>Reason for Rejecting Refund:</label>
                                    <select
                                        value={noRefundReasonId}
                                        onChange={e => setNoRefundReasonId(Number(e.target.value))}
                                        className="complaint-reason-select"
                                    >
                                        <option value={9}>9 - Complaint is invalid</option>
                                        <option value={2}>2 - Need clearer photos to understand the issue</option>
                                        <option value={4}>4 - Any Other Reason (Custom explanation)</option>
                                    </select>
                                    {noRefundReasonId === 4 && (
                                        <textarea
                                            placeholder="Please describe why this refund is being rejected..."
                                            value={complaintRejectReason}
                                            onChange={e => setComplaintRejectReason(e.target.value)}
                                        />
                                    )}
                                </div>
                            )}
                        </div>

                        <div className="zomato-complaint-actions">
                            <button
                                className="zomato-complaint-reject-btn"
                                onClick={() => handleRespondComplaint('REJECTED')}
                                disabled={loading}
                            >
                                {showComplaintRejectInput ? 'Confirm Reject Refund' : 'Reject Refund'}
                            </button>
                            <button
                                className="zomato-complaint-accept-btn"
                                onClick={() => handleRespondComplaint('ACCEPTED')}
                                disabled={loading}
                            >
                                {loading ? 'Submitting...' : `Approve Refund (₹${refundAmount || 0})`}
                            </button>
                        </div>
                    </div>
                </div>
            )}

            {/* 6. Zomato Support Chat Drawer / Modal */}
            {chatOpen && (
                <div className="zomato-chat-drawer-overlay" onClick={() => setChatOpen(false)}>
                    <div className="zomato-chat-drawer" onClick={e => e.stopPropagation()}>
                        <div className="zomato-chat-header">
                            <div className="chat-brand">
                                <span className="zomato-dot-pulse"></span>
                                <h4>Zomato Partner Support</h4>
                            </div>
                            <button className="chat-close-btn" onClick={() => setChatOpen(false)}>&times;</button>
                        </div>
                        <div className="zomato-chat-body">
                            {chatUrl ? (
                                <iframe
                                    src={chatUrl}
                                    title="Zomato Helpdesk Chat"
                                    className="zomato-chat-iframe"
                                    allow="camera; microphone; clipboard-read; clipboard-write"
                                />
                            ) : (
                                <div className="zomato-chat-loading">Connecting to Zomato Support...</div>
                            )}
                        </div>
                    </div>
                </div>
            )}
        </>
    );
}
