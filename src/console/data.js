import { useState, useEffect, useCallback } from 'react'
import api from '../api/client.js'
import { errorText } from '../pages/SalesShared.jsx'

const DAY = 24 * 60 * 60 * 1000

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
        closing: c.totalAmount || 0, received, balance: (c.totalAmount || 0) - received, wages: c.wages || 0,
        maxStaff: c.maxEmployees, staff: c.staffCount || 0, maxDevices: c.maxDevices, devices: c.deviceCount || 0,
        sales: c.salesPersonName || '',
    }
}

/** scope: 'hq' (every tenant and every sales person) or 'sales' (only your own). */
export function useConsoleData(scope) {
    const [data, setData] = useState(null)
    const [error, setError] = useState('')

    const reload = useCallback(async () => {
        try {
            if (scope === 'hq') {
                const [clients, people, activity] = await Promise.all([
                    api.get('/master/clients'), api.get('/master/sales'), api.get('/master/sales-activity'),
                ])
                setData({
                    accounts: clients.data.data.clients.map(toAccount),
                    people: people.data.data,
                    activity: activity.data.data,
                })
            } else {
                const res = await api.get('/sales/dashboard')
                setData({
                    accounts: res.data.data.clients.map(toAccount),
                    activity: res.data.data.activity,
                    totals: res.data.data.stats,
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
    if (data.totals) {
        const { totalAmount, received, wages } = data.totals
        return { closing: totalAmount, received, wages, balance: totalAmount - received }
    }
    const sum = key => data.accounts.reduce((n, a) => n + a[key], 0)
    return { closing: sum('closing'), received: sum('received'), wages: sum('wages'), balance: sum('balance') }
}
