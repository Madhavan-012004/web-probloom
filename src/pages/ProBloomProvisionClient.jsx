import React from 'react'
import { useNavigate, useSearchParams } from 'react-router-dom'
import api from '../api/client.js'
import AccountForm from '../console/AccountForm.jsx'
import './MasterBackoffice.css'

export default function ProBloomProvisionClient() {
    const navigate = useNavigate()
    const [searchParams] = useSearchParams()

    const create = async (type, body) => {
        const res = await api.post(type === 'prime' ? '/master/clients/prime' : '/master/clients/digital', body)
        return res.data.data?.user
    }

    // Onprime clients go straight to the license step, which needs their machine.req
    const done = (type, user) => navigate('/probloom-hq/accounts', {
        state: { newClientSuccess: true, offlineClient: type === 'prime' ? user : null }
    })

    return (
        <div className="hq-layout">
            <main className="hq-main">
                <AccountForm initialType={searchParams.get('type')} onCreate={create} onDone={done} onCancel={() => navigate('/probloom-hq/accounts')} />
            </main>
        </div>
    )
}
