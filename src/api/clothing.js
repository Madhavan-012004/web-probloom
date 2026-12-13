import api from './client.js'

// ── Clothing Products ────────────────────────────────────────────────────────
export const getClothingProducts = () => api.get('/clothing/products')
export const createClothingProduct = (data) => api.post('/clothing/products', data)
export const updateClothingProduct = (id, data) => api.put(`/clothing/products/${id}`, data)
export const deleteClothingProduct = (id) => api.delete(`/clothing/products/${id}`)

// ── Clothing Variants ────────────────────────────────────────────────────────
export const getVariantsForProduct = (productId) => api.get(`/clothing/products/${productId}/variants`)
export const getAllVariants = (q) => api.get('/clothing/variants', { params: q ? { q } : {} })
export const createClothingVariant = (productId, data) => api.post(`/clothing/products/${productId}/variants`, data)
export const updateClothingVariant = (id, data) => api.put(`/clothing/variants/${id}`, data)
export const restockVariant = (id, data) => api.post(`/clothing/variants/${id}/restock`, data)
export const transferVariant = (id, data) => api.post(`/clothing/variants/${id}/transfer`, data)
export const getLowStockVariants = () => api.get('/clothing/variants/low-stock')
export const getClothingStats = () => api.get('/clothing/stats')

// ── Tailoring Cloud Sync & Cross-Device Engine (Pure JS) ──────────────────────

const extractTailoringJobFromOrder = (order) => {
    if (!order) return null;
    const notes = order.notes || '';
    if (notes.includes('||TAILORING_JOB:')) {
        try {
            const match = notes.match(/\|\|TAILORING_JOB:(.*?)\|\|/);
            if (match && match[1]) {
                const parsed = JSON.parse(match[1]);
                parsed._cloudOrderId = order.id || order._id;
                if (order.status === 'CANCELLED') parsed.status = 'cancelled';
                if (order.status === 'COMPLETED' && parsed.status !== 'delivered') parsed.status = 'delivered';
                return parsed;
            }
        } catch (e) {
            console.warn('[Tailoring] Failed to parse tailoring job notes:', e);
        }
    }
    if (order.tableNumber === 'Tailoring' || (order.orderNumber && order.orderNumber.startsWith('T-'))) {
        const total = parseFloat(order.totalAmount || order.grandTotal || 0);
        const paid = parseFloat(order.paidAmount || order.amountPaid || 0);
        const bal = Math.max(0, total - paid);
        let pType = (order.paymentMethod || order.payment || 'CASH').toUpperCase();
        return {
            id: order.id || order._id,
            _id: order._id || ('JOB-' + order.id),
            _cloudOrderId: order.id || order._id,
            tokenNumber: order.tokenNumber || order.orderNumber || ('T-' + order.id),
            customerName: order.customerName || '',
            customerPhone: order.customerPhone || '',
            totalAmount: total,
            advancePaid: paid,
            balanceAmount: bal,
            paymentType: pType,
            paymentMethod: pType,
            status: order.status === 'CANCELLED' ? 'cancelled' : (order.status === 'COMPLETED' ? 'delivered' : 'in_progress'),
            workType: order.items?.[0]?.name || 'Stitching Work',
            notes: order.notes || '',
            createdAt: order.createdAt || order.timestamp || new Date().toISOString()
        };
    }
    return null;
};

const fetchCloudOrdersTailoringJobs = async () => {
    const cloudJobs = [];
    try {
        const res = await api.get('/orders/history?limit=250');
        const orders = res.data?.data?.orders || res.data?.data || (Array.isArray(res.data) ? res.data : []);
        for (const order of orders) {
            const job = extractTailoringJobFromOrder(order);
            if (job) cloudJobs.push(job);
        }
    } catch (err) {
        console.warn('[Tailoring] Cloud orders sync fetch error:', err);
    }
    return cloudJobs;
};

const STITCHING_SEQ_KEY = 'km_stitching_bill_seq';

export const formatStitchingBillNumber = (seqNum) => {
    const n = Math.max(1, Number(seqNum) || 1);
    return `ST-${String(n).padStart(3, '0')}`;
};

export const assignSequentialStitchingNumbers = (jobs = []) => {
    if (!Array.isArray(jobs) || jobs.length === 0) return [];
    const sortedAsc = [...jobs].sort((a, b) => {
        const ta = new Date(a.createdAt || 0).getTime() || 0;
        const tb = new Date(b.createdAt || 0).getTime() || 0;
        if (ta !== tb) return ta - tb;
        const ia = Number(a._cloudOrderId || a.id || 0) || 0;
        const ib = Number(b._cloudOrderId || b.id || 0) || 0;
        return ia - ib;
    });

    const numbered = sortedAsc.map((job, idx) => ({
        ...job,
        _originalTokenNumber: job._originalTokenNumber || job.tokenNumber,
        tokenNumber: formatStitchingBillNumber(idx + 1),
        billNumber: formatStitchingBillNumber(idx + 1),
        sequenceNumber: idx + 1
    }));

    try {
        localStorage.setItem(STITCHING_SEQ_KEY, String(numbered.length));
    } catch (_) { }

    // Return newest-first for UI display while keeping 1..N sequential numbers
    return numbered.reverse();
};

export const getNextStitchingBillNumber = () => {
    let currentCount = 0;
    try {
        const local = JSON.parse(localStorage.getItem('km_tailoring_jobs') || '[]');
        if (Array.isArray(local)) currentCount = local.length;
    } catch (_) { }
    let savedSeq = 0;
    try {
        savedSeq = Number(localStorage.getItem(STITCHING_SEQ_KEY) || 0) || 0;
    } catch (_) { }
    const nextNum = Math.max(currentCount, savedSeq) + 1;
    try {
        localStorage.setItem(STITCHING_SEQ_KEY, String(nextNum));
    } catch (_) { }
    return formatStitchingBillNumber(nextNum);
};

export const getTailoringJobs = async (status) => {
    try {
        const res = await api.get('/tailoring/jobs', { params: status ? { status } : {} });
        if (res.data?.data && Array.isArray(res.data.data) && res.data.data.length > 0) {
            const sequenced = assignSequentialStitchingNumbers(res.data.data);
            try { localStorage.setItem('km_tailoring_jobs', JSON.stringify(sequenced)); } catch (_) {}
            return { ...res, data: { ...res.data, data: sequenced } };
        }
    } catch (e) {}

    // Cloud Orders Synchronization Fallback (Cross-device shared cloud storage)
    const cloudJobs = await fetchCloudOrdersTailoringJobs();
    const local = JSON.parse(localStorage.getItem('km_tailoring_jobs') || '[]');
    const mergedMap = new Map();

    cloudJobs.forEach(j => {
        const key = j.tokenNumber || String(j._cloudOrderId) || String(j.id) || String(j._id);
        mergedMap.set(key, j);
    });

    // Auto-sync any local-only jobs created earlier on this device to cloud orders
    for (const lj of local) {
        const key = lj.tokenNumber || String(lj.id) || String(lj._id);
        if (!mergedMap.has(key) && !lj._cloudOrderId) {
            try {
                const tokenNumber = lj.tokenNumber || getNextStitchingBillNumber();
                const totalAmt = parseFloat(lj.totalAmount) || 0;
                const advPaid = parseFloat(lj.advancePaid) || 0;
                const dueAmt = Math.max(0, totalAmt - advPaid);
                const pType = (lj.paymentType || lj.paymentMethod || 'CASH').toUpperCase();

                const cloudPayload = {
                    tableNumber: 'Tailoring',
                    orderType: 'TAKEAWAY',
                    type: 'TAKEAWAY',
                    orderNumber: tokenNumber,
                    billNo: tokenNumber,
                    customerName: lj.customerName || '',
                    customerPhone: lj.customerPhone || '',
                    items: [{
                        name: lj.workType || (lj.garmentType ? `${lj.garmentType} (Stitch)` : 'Custom Stitching Work'),
                        price: totalAmt,
                        quantity: 1,
                        taxRate: 0
                    }],
                    totalAmount: totalAmt,
                    amountPaid: advPaid,
                    paidAmount: advPaid,
                    balanceAmount: dueAmt,
                    payment: pType,
                    paymentMethod: pType,
                    paymentStatus: dueAmt === 0 ? 'PAID' : 'PARTIAL',
                    status: lj.status === 'cancelled' ? 'CANCELLED' : (lj.status === 'delivered' ? 'COMPLETED' : 'ACTIVE'),
                    notes: `||TAILORING_JOB:${JSON.stringify(lj)}||`
                };

                const orderRes = await api.post('/orders', cloudPayload);
                const orderId = orderRes.data?.data?.id || orderRes.data?.id;
                if (orderId) {
                    lj._cloudOrderId = orderId;
                }
            } catch (errSync) {
                console.warn('[Tailoring] Auto-upload local job notice:', errSync);
            }
            mergedMap.set(key, lj);
        } else if (!mergedMap.has(key)) {
            mergedMap.set(key, lj);
        }
    }

    const allJobs = assignSequentialStitchingNumbers(Array.from(mergedMap.values()));
    try { localStorage.setItem('km_tailoring_jobs', JSON.stringify(allJobs)); } catch (_) {}

    const filtered = status ? allJobs.filter(j => j.status?.toLowerCase() === status.toLowerCase()) : allJobs;
    return { data: { success: true, data: filtered } };
};

export const createTailoringJob = async (data) => {
    const nextToken = data.tokenNumber || getNextStitchingBillNumber();
    try {
        const res = await api.post('/tailoring/jobs', { ...data, tokenNumber: nextToken });
        if (res.data?.data && res.data.data.id) {
            const jobData = { ...res.data.data, tokenNumber: nextToken };
            return { ...res, data: { ...res.data, data: jobData } };
        }
    } catch (e) {}

    // Persist to Cloud Orders API so every device sees this job immediately
    const tokenNumber = nextToken;
    const totalAmt = parseFloat(data.totalAmount) || 0;
    const advPaid = parseFloat(data.advancePaid) || 0;
    const dueAmt = Math.max(0, totalAmt - advPaid);
    const pType = (data.paymentType || data.paymentMethod || 'CASH').toUpperCase();

    const newJob = {
        ...data,
        id: Date.now(),
        _id: 'JOB-' + Date.now(),
        tokenNumber,
        status: data.status || 'received',
        createdAt: data.createdAt || new Date().toISOString(),
        totalAmount: totalAmt,
        advancePaid: advPaid,
        balanceAmount: dueAmt,
        paymentType: pType,
        paymentMethod: pType
    };

    let cloudOrderId = null;
    try {
        const cloudPayload = {
            tableNumber: 'Tailoring',
            orderType: 'TAKEAWAY',
            type: 'TAKEAWAY',
            orderNumber: tokenNumber,
            billNo: tokenNumber,
            customerName: data.customerName || '',
            customerPhone: data.customerPhone || '',
            items: [{
                name: data.workType || (data.garmentType ? `${data.garmentType} (Stitch)` : 'Custom Stitching Work'),
                price: totalAmt,
                quantity: 1,
                taxRate: 0
            }],
            totalAmount: totalAmt,
            amountPaid: advPaid,
            paidAmount: advPaid,
            balanceAmount: dueAmt,
            payment: pType,
            paymentMethod: pType,
            paymentStatus: dueAmt === 0 ? 'PAID' : 'PARTIAL',
            status: 'ACTIVE',
            notes: `||TAILORING_JOB:${JSON.stringify(newJob)}||`
        };
        const orderRes = await api.post('/orders', cloudPayload);
        cloudOrderId = orderRes.data?.data?.id || orderRes.data?.id || null;
        if (cloudOrderId) {
            newJob._cloudOrderId = cloudOrderId;
        }
    } catch (errPost) {
        console.warn('[Tailoring] Cloud orders broadcast notice:', errPost);
    }

    const current = JSON.parse(localStorage.getItem('km_tailoring_jobs') || '[]');
    current.unshift(newJob);
    try { localStorage.setItem('km_tailoring_jobs', JSON.stringify(current)); } catch (_) {}

    return { data: { success: true, data: newJob } };
};

export const getTailoringJob = async (id) => {
    try {
        const res = await api.get(`/tailoring/jobs/${id}`);
        if (res.data?.data) return res;
    } catch (e) {}
    const jobsRes = await getTailoringJobs();
    const jobs = jobsRes.data?.data || [];
    const found = jobs.find(j => String(j.id) === String(id) || String(j._id) === String(id) || String(j._cloudOrderId) === String(id));
    return { data: { success: true, data: found || null } };
};

export const getJobByToken = async (token) => {
    try {
        const res = await api.get(`/tailoring/jobs/token/${token}`);
        if (res.data?.data) return res;
    } catch (e) {}
    const jobsRes = await getTailoringJobs();
    const jobs = jobsRes.data?.data || [];
    const found = jobs.find(j => j.tokenNumber === token);
    return { data: { success: true, data: found || null } };
};

export const getJobsByPhone = async (phone) => {
    try {
        const res = await api.get(`/tailoring/jobs/phone/${phone}`);
        if (res.data?.data) return res;
    } catch (e) {}
    const jobsRes = await getTailoringJobs();
    const jobs = jobsRes.data?.data || [];
    const found = jobs.filter(j => j.customerPhone === phone);
    return { data: { success: true, data: found } };
};

export const updateTailoringStatus = async (id, status) => {
    try {
        const res = await api.patch(`/tailoring/jobs/${id}/status`, { status });
        if (res.data?.data) return res;
    } catch (e) {}

    const current = JSON.parse(localStorage.getItem('km_tailoring_jobs') || '[]');
    const job = current.find(j => String(j.id) === String(id) || String(j._id) === String(id) || String(j._cloudOrderId) === String(id));
    if (job) {
        job.status = status;
        localStorage.setItem('km_tailoring_jobs', JSON.stringify(current));
        const cloudId = job._cloudOrderId;
        if (cloudId) {
            try {
                if (status === 'cancelled') {
                    await api.patch(`/orders/${cloudId}/status`, { status: 'CANCELLED' });
                } else if (status === 'delivered') {
                    await api.patch(`/orders/${cloudId}/status`, { status: 'COMPLETED', paymentStatus: 'PAID' });
                }
                await api.patch(`/orders/${cloudId}/notes`, { notes: `||TAILORING_JOB:${JSON.stringify(job)}||` });
            } catch (_) {}
        }
    }
    return { data: { success: true, data: job } };
};

export const deliverTailoringJob = async (id, data) => {
    try {
        const res = await api.patch(`/tailoring/jobs/${id}/deliver`, data);
        if (res.data?.data) return res;
    } catch (e) {}

    const current = JSON.parse(localStorage.getItem('km_tailoring_jobs') || '[]');
    const job = current.find(j => String(j.id) === String(id) || String(j._id) === String(id) || String(j._cloudOrderId) === String(id));
    if (job) {
        job.status = 'delivered';
        job.deliveredAt = new Date().toISOString();
        if (data?.amountCollected) {
            job.advancePaid = (parseFloat(job.advancePaid) || 0) + (parseFloat(data.amountCollected) || 0);
            job.balanceAmount = Math.max(0, (parseFloat(job.totalAmount) || 0) - (parseFloat(job.advancePaid) || 0));
        }
        localStorage.setItem('km_tailoring_jobs', JSON.stringify(current));
        const cloudId = job._cloudOrderId;
        if (cloudId) {
            try {
                await api.patch(`/orders/${cloudId}/status`, { status: 'COMPLETED', paymentStatus: 'PAID' });
                await api.patch(`/orders/${cloudId}/notes`, { notes: `||TAILORING_JOB:${JSON.stringify(job)}||` });
            } catch (_) {}
        }
    }
    return { data: { success: true, data: job } };
};

export const updateTailoringJob = async (id, data) => {
    try {
        const res = await api.put(`/tailoring/jobs/${id}`, data);
        if (res.data?.data) return res;
    } catch (e) {}

    const current = JSON.parse(localStorage.getItem('km_tailoring_jobs') || '[]');
    const idx = current.findIndex(j => String(j.id) === String(id) || String(j._id) === String(id) || String(j._cloudOrderId) === String(id));
    if (idx !== -1) {
        current[idx] = { ...current[idx], ...data };
        localStorage.setItem('km_tailoring_jobs', JSON.stringify(current));
        const cloudId = current[idx]._cloudOrderId;
        if (cloudId) {
            try {
                await api.patch(`/orders/${cloudId}/notes`, { notes: `||TAILORING_JOB:${JSON.stringify(current[idx])}||` });
            } catch (_) {}
        }
        return { data: { success: true, data: current[idx] } };
    }
    return { data: { success: true, data } };
};

export const deleteTailoringJob = async (id) => {
    try {
        const res = await api.delete(`/tailoring/jobs/${id}`);
        if (res.data?.success) return res;
    } catch (e) {}

    let current = JSON.parse(localStorage.getItem('km_tailoring_jobs') || '[]');
    const job = current.find(j => String(j.id) === String(id) || String(j._id) === String(id) || String(j._cloudOrderId) === String(id));
    current = current.filter(j => String(j.id) !== String(id) && String(j._id) !== String(id) && String(j._cloudOrderId) !== String(id));
    localStorage.setItem('km_tailoring_jobs', JSON.stringify(current));

    const cloudId = job?._cloudOrderId;
    if (cloudId) {
        try {
            await api.delete(`/orders/${cloudId}`);
        } catch (_) {}
    }
    return { data: { success: true } };
};

export const deleteAllTailoringJobs = async () => {
    try {
        return await api.delete('/tailoring/jobs');
    } catch (e) {
        localStorage.removeItem('km_tailoring_jobs');
        return { data: { success: true } };
    }
};

export const getTailoringStats = async () => {
    try {
        const res = await api.get('/tailoring/stats');
        if (res.data?.data) return res;
    } catch (e) {}

    const jobsRes = await getTailoringJobs();
    const jobs = jobsRes.data?.data || [];
    const active = jobs.filter(j => j.status !== 'cancelled' && j.status !== 'CANCELLED');
    return {
        data: {
            success: true,
            data: {
                totalJobs: active.length,
                pendingJobs: active.filter(j => j.status === 'received' || j.status === 'pending').length,
                cuttingJobs: active.filter(j => j.status === 'in_progress').length,
                stitchingJobs: active.filter(j => j.status === 'ready').length,
                completedJobs: active.filter(j => j.status === 'delivered').length,
                deliveredJobs: active.filter(j => j.status === 'delivered').length,
                todayJobs: active.length,
                revenue: active.reduce((sum, j) => sum + (parseFloat(j.advancePaid) || 0), 0)
            }
        }
    };
};
