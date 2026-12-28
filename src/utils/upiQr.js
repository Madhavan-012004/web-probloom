// UPI "scan and pay" QR code for printed bills (2 inch / 58mm and 3 inch / 80mm).
// The code carries the shop's UPI ID and the bill amount, so the customer's UPI
// app opens with both filled in; the customer picks a bank and enters the PIN.
import qrcode from 'qrcode-generator'

export const UPI_ID_PATTERN = /^[A-Za-z0-9._-]{2,256}@[A-Za-z][A-Za-z0-9.-]{1,63}$/
export const UPI_MOBILE_PATTERN = /^(\+91)?[6-9]\d{9}$/

const QUIET_ZONE = 4 // blank modules scanners need around the code

function readStored(key) {
    try { return JSON.parse(localStorage.getItem(key) || '{}') || {} } catch { return {} }
}

export function buildUpiUri({ upiId, payee, amount, billNo }) {
    const params = [
        // many UPI apps reject an encoded "@" in the payee address
        `pa=${encodeURIComponent(upiId).replace(/%40/g, '@')}`,
        `pn=${encodeURIComponent(payee)}`,
        `am=${amount.toFixed(2)}`,
        'cu=INR'
    ]
    if (billNo) params.push(`tn=${encodeURIComponent(`Bill ${billNo}`)}`)
    return `upi://pay?${params.join('&')}`
}

/**
 * What to print for a bill, or null when there is nothing to print: no valid
 * UPI ID, the toggle is off, or nothing is payable.
 * `paid` only matters for part payments: the code then asks for the balance.
 */
export function getUpiPayment(total, billNo, paid) {
    const user = readStored('km_user')
    const local = readStored('km_printer_settings')
    const enabled = local.billShowUpiQr ?? user.billShowUpiQr ?? true
    const upiId = String(user.upiId || '').trim()
    if (enabled === false || !UPI_ID_PATTERN.test(upiId)) return null

    const bill = Number(total) || 0
    const already = Number(paid) || 0
    const amount = Math.round((already > 0 && already < bill ? bill - already : bill) * 100) / 100
    if (!(amount > 0)) return null

    const payee = String(user.restaurantName || user.shopName || user.name || 'Shop').trim().slice(0, 40)
    const number = /^(OFF|OFFLINE)-/.test(String(billNo || '')) ? '' : String(billNo || '').slice(0, 30)
    return {
        upiId,
        mobile: String(user.upiMobile || '').trim(),
        amount,
        uri: buildUpiUri({ upiId, payee, amount, billNo: number })
    }
}

function qrModules(text) {
    const qr = qrcode(0, 'M') // smallest version that fits, medium error correction
    qr.addData(text)
    qr.make()
    const count = qr.getModuleCount()
    const size = count + QUIET_ZONE * 2
    const isDark = (row, col) => {
        const r = row - QUIET_ZONE, c = col - QUIET_ZONE
        return r >= 0 && c >= 0 && r < count && c < count && qr.isDark(r, c)
    }
    return { size, isDark }
}

/** ESC/POS raster image (GS v 0): works on printers without a built-in QR command. */
export function upiQrRaster(uri, paperDots) {
    const { size, isDark } = qrModules(uri)
    const target = paperDots >= 576 ? 340 : 270
    const scale = Math.max(3, Math.floor(target / size))
    const widthBytes = Math.ceil((size * scale) / 8)
    const height = size * scale
    const bytes = [0x1D, 0x76, 0x30, 0x00, widthBytes & 0xff, widthBytes >> 8, height & 0xff, height >> 8]
    for (let y = 0; y < height; y++) {
        const row = Math.floor(y / scale)
        for (let b = 0; b < widthBytes; b++) {
            let value = 0
            for (let bit = 0; bit < 8; bit++) {
                const col = Math.floor((b * 8 + bit) / scale)
                if (col < size && isDark(row, col)) value |= 0x80 >> bit
            }
            bytes.push(value)
        }
    }
    return bytes
}

/** Complete centred block for ESC/POS printers. Leaves alignment set to left. */
export function upiQrEscPos(payment, paperDots) {
    if (!payment) return []
    const text = (line) => Array.from(line.replace(/[^\x20-\x7e]/g, ''), (ch) => ch.charCodeAt(0)).concat(0x0A)
    const lines = [
        0x1B, 0x61, 0x01, // centre
        0x1B, 0x45, 0x01, ...text(`SCAN & PAY Rs. ${payment.amount.toFixed(2)}`), 0x1B, 0x45, 0x00,
        ...upiQrRaster(payment.uri, paperDots),
        ...text(`UPI ID: ${payment.upiId}`)
    ]
    if (payment.mobile) lines.push(...text(`UPI Mobile: ${payment.mobile}`))
    lines.push(...text('-'.repeat(paperDots >= 576 ? 48 : 32)))
    lines.push(0x1B, 0x61, 0x00) // left
    return lines
}

export function upiQrSvg(uri, widthMm) {
    const { size, isDark } = qrModules(uri)
    let path = ''
    for (let row = 0; row < size; row++) {
        for (let col = 0; col < size; col++) {
            if (isDark(row, col)) path += `M${col} ${row}h1v1h-1z`
        }
    }
    return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${size} ${size}" shape-rendering="crispEdges" style="width:${widthMm}mm;height:${widthMm}mm;background:#fff"><path fill="#000" d="${path}"/></svg>`
}

const escapeHtml = (value) => String(value).replace(/[&<>"']/g, (ch) => `&#${ch.charCodeAt(0)};`)

/** Block for HTML bills (browser and desktop printing). */
export function upiQrHtml(payment, widthMm = 34) {
    if (!payment) return ''
    return `<div style="text-align:center;margin:6px 0;page-break-inside:avoid;break-inside:avoid;font-size:11px;line-height:1.3;">
        <div style="font-weight:bold;font-size:13px;">SCAN &amp; PAY &#8377;${payment.amount.toFixed(2)}</div>
        ${upiQrSvg(payment.uri, widthMm)}
        <div style="word-break:break-all;">UPI ID: ${escapeHtml(payment.upiId)}</div>
        ${payment.mobile ? `<div>UPI Mobile: ${escapeHtml(payment.mobile)}</div>` : ''}
    </div>`
}

/** PNG data URL, for printer SDKs that only take bitmaps (iMin). */
export function upiQrDataUrl(uri, pixels = 320) {
    const { size, isDark } = qrModules(uri)
    const scale = Math.max(3, Math.floor(pixels / size))
    const canvas = document.createElement('canvas')
    canvas.width = canvas.height = size * scale
    const ctx = canvas.getContext('2d')
    ctx.fillStyle = '#fff'
    ctx.fillRect(0, 0, canvas.width, canvas.height)
    ctx.fillStyle = '#000'
    for (let row = 0; row < size; row++) {
        for (let col = 0; col < size; col++) {
            if (isDark(row, col)) ctx.fillRect(col * scale, row * scale, scale, scale)
        }
    }
    return canvas.toDataURL('image/png')
}
