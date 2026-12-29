import { useState, useEffect, useCallback } from 'react'
import api from '../api/client.js'
import { errorText } from '../pages/SalesShared.jsx'

const DAY = 24 * 60 * 60 * 1000

/** What is still to be collected. Money collected beyond the price is not a negative due. */
export const balanceDue = (closing, received) => Math.max(0, (closing || 0) - (received || 0))

/** The server keeps the advance and later payments apart; a new collected total changes the later part first. */
export const splitCollected = (collected, advance) => collected >= advance
    ? { advanceAmount: advance, amountPaid: collected - advance }
    : { advanceAmount: collected, amountPaid: 0 }

/** One shape for tenants, whether they come from the main back office or the sales one. */
function toAccount(c) {
    const expiresAt = c.expiresAt || c.subscription?.expiresAt || null
    const received = (c.advanceAmount || 0) + (c.amountPaid || 0)
    const daysLeft = expiresAt ? Math.ceil((new Date(expiresAt) - Date.now()) / DAY) : null
    let status = 'Active'
    if (c.deletedAt) status = 'Deleted'
    else if (c.isActive === false) status = 'Suspended'
    else if (expiresAt && new Date(expiresAt) < new Date()) status = 'Expired'
    else if (daysLeft !== null && daysLeft <= 7) status = 'Expiring'
    else if (c.trial) status = 'Trial'
    return {
        id: c._id, shop: c.restaurantName, owner: c.name, email: c.email, phone: c.phone,
        type: c.licenseType === 'prime' ? 'Onprime' : 'Cloud',
        expiresAt, daysLeft, status, trial: !!c.trial, deleted: !!c.deletedAt, hasLicense: !!c.hasLicense,
        closing: c.totalAmount || 0, received, advance: c.advanceAmount || 0, balance: balanceDue(c.totalAmount, received),
        maxStaff: c.maxEmployees, staff: c.staffCount || 0, maxDevices: c.maxDevices, devices: c.deviceCount || 0,
        sales: c.salesPersonName || '',
    }
}

/** A failed request can still arrive as a 200 (the dev proxy does that); never treat it as data. */
function checked(res) {
    if (res.data?.success === false || !res.data?.data) throw Object.assign(new Error('Request failed'), { response: res })
    return res.data.data
}

/** scope: 'hq' (every tenant and every sales person) or 'sales' (only your own). */
export function useConsoleData(scope) {
    const [data, setData] = useState(null)
    const [error, setError] = useState('')

    const reload = useCallback(async () => {
        try {
            if (scope === 'hq') {
                const [clients, people, activity] = (await Promise.all([
                    api.get('/master/clients'), api.get('/master/sales'), api.get('/master/sales-activity'),
                ])).map(checked)
                setData({ accounts: clients.clients.map(toAccount), people, activity })
            } else {
                const dashboard = checked(await api.get('/sales/dashboard'))
                setData({
                    accounts: dashboard.clients.map(toAccount),
                    activity: dashboard.activity,
                    totals: dashboard.stats,
                })
            }
            setError('')
        } catch (err) {
            setError(errorText(err))
        }
    }, [scope])

    useEffect(() => { reload() }, [reload])

    return { data, error, reload }
}

/** Money totals. The sales totals come from the server so that deleted accounts still count. */
export function moneyTotals(data) {
    const sum = key => data.accounts.reduce((n, a) => n + a[key], 0)
    if (data.totals) {
        const { totalAmount, received } = data.totals
        // An older server does not send balanceDue; the listed accounts give it
        return { closing: totalAmount, received, balance: data.totals.balanceDue ?? sum('balance') }
    }
    return { closing: sum('closing'), received: sum('received'), balance: sum('balance') }
}
