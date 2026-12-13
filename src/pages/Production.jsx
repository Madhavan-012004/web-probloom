import React, { useState } from 'react';
import './Production.css';

export default function Production() {
    const [batches, setBatches] = useState([
        {
            id: 'BATCH-2026-101',
            productName: 'Fresh Malai Paneer 200g',
            plannedQty: 50,
            unit: 'KG',
            rawMaterial: 'Raw Farm Milk (300 Litres)',
            machine: 'EQ-PAST-02 Pasteurizer',
            producedQty: 48,
            yieldPct: 96,
            status: 'COMPLETED',
            createdDate: '2026-10-09 08:30 AM',
        },
        {
            id: 'BATCH-2026-102',
            productName: 'Fresh Premium Curd Bucket 1KG',
            plannedQty: 100,
            unit: 'KG',
            rawMaterial: 'Raw Farm Milk (500 Litres)',
            machine: 'EQ-HOMO-05 Homogenizer',
            producedQty: 98,
            yieldPct: 98,
            status: 'IN_PROGRESS',
            createdDate: '2026-10-09 11:15 AM',
        },
        {
            id: 'BATCH-2026-103',
            productName: 'Desi Cow Ghee (Pouch)',
            plannedQty: 30,
            unit: 'KG',
            rawMaterial: 'Butter (35 KG)',
            machine: 'EQ-PAST-02 Pasteurizer',
            producedQty: 0,
            yieldPct: 0,
            status: 'DRAFT',
            createdDate: '2026-10-09 02:00 PM',
        },
    ]);

    const [showModal, setShowModal] = useState(false);
    const [newBatch, setNewBatch] = useState({
        productName: 'Fresh Malai Paneer 200g',
        plannedQty: '50',
        unit: 'KG',
        rawMaterial: 'Raw Farm Milk (300 Litres)',
        machine: 'EQ-PAST-02 Pasteurizer',
    });

    const handleCreateBatch = (e) => {
        e.preventDefault();
        const created = {
            id: `BATCH-2026-${Math.floor(100 + Math.random() * 900)}`,
            productName: newBatch.productName,
            plannedQty: parseFloat(newBatch.plannedQty) || 0,
            unit: newBatch.unit,
            rawMaterial: newBatch.rawMaterial,
            machine: newBatch.machine,
            producedQty: 0,
            yieldPct: 0,
            status: 'IN_PROGRESS',
            createdDate: new Date().toLocaleString('en-IN', { hour12: true }),
        };
        setBatches([created, ...batches]);
        setShowModal(false);
    };

    const handleCompleteBatch = (batchId) => {
        setBatches(prev => prev.map(b => {
            if (b.id === batchId) {
                const actualQty = b.plannedQty * 0.96; // 96% yield
                return {
                    ...b,
                    producedQty: Math.round(actualQty),
                    yieldPct: 96,
                    status: 'COMPLETED',
                };
            }
            return b;
        }));
        alert(`✅ Production Batch ${batchId} Marked Completed! Finished Goods Stock Incremented & Raw Materials Deducted.`);
    };

    return (
        <div className="prod-container">
            <div className="prod-header">
                <div className="prod-title">
                    🏭 Dairy Manufacturing & Production Workspace
                </div>
                <button className="prod-new-btn" onClick={() => setShowModal(true)}>
                    + Start New Production Batch
                </button>
            </div>

            {/* Production Batches List */}
            <div className="prod-card">
                <table className="prod-table">
                    <thead>
                        <tr>
                            <th>Batch ID</th>
                            <th>Target Product</th>
                            <th>Planned Qty</th>
                            <th>Raw Material Consumed</th>
                            <th>Machine / Line</th>
                            <th>Produced Qty</th>
                            <th>Yield %</th>
                            <th>Status</th>
                            <th>Actions</th>
                        </tr>
                    </thead>
                    <tbody>
                        {batches.map(batch => (
                            <tr key={batch.id}>
                                <td><strong><code>{batch.id}</code></strong></td>
                                <td>{batch.productName}</td>
                                <td>{batch.plannedQty} {batch.unit}</td>
                                <td>{batch.rawMaterial}</td>
                                <td>{batch.machine}</td>
                                <td><strong>{batch.producedQty} {batch.unit}</strong></td>
                                <td>{batch.yieldPct > 0 ? `${batch.yieldPct}%` : '-'}</td>
                                <td>
                                    <span className={`prod-badge ${batch.status}`}>
                                        {batch.status.replace('_', ' ')}
                                    </span>
                                </td>
                                <td>
                                    {batch.status === 'IN_PROGRESS' && (
                                        <button
                                            className="prod-action-btn"
                                            onClick={() => handleCompleteBatch(batch.id)}
                                        >
                                            Complete & Add Stock
                                        </button>
                                    )}
                                    {batch.status === 'COMPLETED' && (
                                        <span style={{ fontSize: '11px', color: '#10b981', fontWeight: 700 }}>
                                            ✓ Stock Added
                                        </span>
                                    )}
                                </td>
                            </tr>
                        ))}
                    </tbody>
                </table>
            </div>

            {/* Create New Batch Modal */}
            {showModal && (
                <div style={{
                    position: 'fixed', top: 0, left: 0, right: 0, bottom: 0,
                    background: 'rgba(0,0,0,0.5)', display: 'flex', alignItems: 'center', justifyContent: 'center', zIndex: 999
                }}>
                    <form onSubmit={handleCreateBatch} style={{
                        background: '#ffffff', padding: '24px', borderRadius: '12px', width: '420px',
                        display: 'flex', flexDirection: 'column', gap: '14px', boxShadow: '0 10px 25px rgba(0,0,0,0.2)'
                    }}>
                        <h3 style={{ margin: 0, fontSize: '18px', fontWeight: 800 }}>Start Production Batch</h3>

                        <div>
                            <label style={{ fontSize: '12px', fontWeight: 700, display: 'block', marginBottom: '4px' }}>Finished Dairy Product</label>
                            <select
                                style={{ width: '100%', padding: '8px', borderRadius: '6px', border: '1px solid #cbd5e1' }}
                                value={newBatch.productName}
                                onChange={e => setNewBatch({ ...newBatch, productName: e.target.value })}
                            >
                                <option value="Fresh Malai Paneer 200g">Fresh Malai Paneer 200g</option>
                                <option value="Fresh Full Cream Milk 1L">Fresh Full Cream Milk 1L</option>
                                <option value="Fresh Premium Curd Bucket 1KG">Fresh Premium Curd Bucket 1KG</option>
                                <option value="Desi Cow Ghee (Pouch)">Desi Cow Ghee (Pouch)</option>
                                <option value="Salted White Cooking Butter">Salted White Cooking Butter</option>
                            </select>
                        </div>

                        <div>
                            <label style={{ fontSize: '12px', fontWeight: 700, display: 'block', marginBottom: '4px' }}>Target Planned Quantity (KG / L)</label>
                            <input
                                type="number"
                                required
                                style={{ width: '100%', padding: '8px', borderRadius: '6px', border: '1px solid #cbd5e1' }}
                                value={newBatch.plannedQty}
                                onChange={e => setNewBatch({ ...newBatch, plannedQty: e.target.value })}
                            />
                        </div>

                        <div>
                            <label style={{ fontSize: '12px', fontWeight: 700, display: 'block', marginBottom: '4px' }}>Raw Material Batch</label>
                            <input
                                type="text"
                                required
                                style={{ width: '100%', padding: '8px', borderRadius: '6px', border: '1px solid #cbd5e1' }}
                                value={newBatch.rawMaterial}
                                onChange={e => setNewBatch({ ...newBatch, rawMaterial: e.target.value })}
                            />
                        </div>

                        <div>
                            <label style={{ fontSize: '12px', fontWeight: 700, display: 'block', marginBottom: '4px' }}>Machine / Processing Bay</label>
                            <input
                                type="text"
                                required
                                style={{ width: '100%', padding: '8px', borderRadius: '6px', border: '1px solid #cbd5e1' }}
                                value={newBatch.machine}
                                onChange={e => setNewBatch({ ...newBatch, machine: e.target.value })}
                            />
                        </div>

                        <div style={{ display: 'flex', gap: '10px', justifyContent: 'flex-end', marginTop: '10px' }}>
                            <button
                                type="button"
                                onClick={() => setShowModal(false)}
                                style={{ padding: '8px 16px', borderRadius: '6px', border: '1px solid #cbd5e1', background: 'none', cursor: 'pointer' }}
                            >
                                Cancel
                            </button>
                            <button
                                type="submit"
                                style={{ padding: '8px 16px', borderRadius: '6px', border: 'none', background: '0f172a', color: '#ffffff', fontWeight: 700, cursor: 'pointer' }}
                            >
                                Start Batch
                            </button>
                        </div>
                    </form>
                </div>
            )}
        </div>
    );
}
