import React from 'react'
import { getUpiPayment, upiQrHtml } from '../utils/upiQr.js'

function toggleIsOn() {
    try {
        const local = JSON.parse(localStorage.getItem('km_printer_settings') || '{}')
        const user = JSON.parse(localStorage.getItem('km_user') || '{}')
        return (local.billShowUpiQr ?? user.billShowUpiQr ?? true) !== false
    } catch { return true }
}

/** The scan-and-pay block inside an on-screen bill, or why it is missing. */
export default function UpiQrPreview({ total, billNo, paid }) {
    const payment = getUpiPayment(total, billNo, paid)
    // upiQrHtml escapes everything that comes from the shop's settings
    if (payment) return <div dangerouslySetInnerHTML={{ __html: upiQrHtml(payment) }} />
    if (!toggleIsOn() || !(Number(total) > 0)) return null
    return (
        <div style={{ marginTop: '10px', padding: '10px', borderRadius: '8px', background: '#fef3c7', color: '#92400e', fontSize: '12px', textAlign: 'center' }}>
            No UPI ID saved, so no payment QR will print.{' '}
            <a href="#/profile" style={{ color: '#92400e', fontWeight: 700 }}>Add it in Settings</a>
        </div>
    )
}
