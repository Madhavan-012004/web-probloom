import React, { useState, useEffect } from 'react';
import api from '../api/client.js';
import './DairyInventory.css';

export default function DairyInventory() {
    const [activeTab, setActiveTab] = useState('movable'); // 'movable' | 'assets' | 'raw'
    const [movableStock, setMovableStock] = useState([
        { id: 'M1', name: 'Fresh Full Cream Milk 1L', category: 'Milk', batchNo: 'B-8802', expDate: '2026-10-12', stock: 120, unit: 'LITRE', price: 64, lowLimit: 20 },
        { id: 'M2', name: 'Toned Milk 1L', category: 'Milk', batchNo: 'B-8803', expDate: '2026-10-12', stock: 85, unit: 'LITRE', price: 54, lowLimit: 15 },
        { id: 'M3', name: 'Premium Curd Bucket 1KG', category: 'Curd', batchNo: 'B-8790', expDate: '2026-10-15', stock: 40, unit: 'KG', price: 110, lowLimit: 10 },
        { id: 'M4', name: 'Desi Cow Ghee 500ml', category: 'Ghee', batchNo: 'B-8500', expDate: '2027-03-30', stock: 25, unit: 'KG', price: 620, lowLimit: 5 },
        { id: 'M5', name: 'Fresh Malai Paneer 200g', category: 'Paneer', batchNo: 'B-8810', expDate: '2026-10-14', stock: 15, unit: 'KG', price: 340, lowLimit: 8 },
        { id: 'M6', name: 'Milk Packaging Film (Roll)', category: 'Packaging', batchNo: 'P-102', expDate: 'N/A', stock: 50, unit: 'ROLL', price: 0, lowLimit: 5 },
    ]);

    const [fixedAssets, setFixedAssets] = useState([
        { id: 'A1', code: 'EQ-COLD-01', name: 'Walk-in Cold Storage Room (1000L)', location: 'Dispatch Area', cost: 350000, status: 'Active', vendor: 'ThermoCool Industries', installDate: '2024-01-15' },
        { id: 'A2', code: 'EQ-PAST-02', name: 'Continuous Milk Pasteurizer (500L/hr)', location: 'Processing Bay 1', cost: 480000, status: 'Active', vendor: 'DairyTech Systems', installDate: '2023-11-20' },
        { id: 'A3', code: 'EQ-CHILL-03', name: 'Bulk Milk Chiller (1000L Tank)', location: 'Reception Yard', cost: 290000, status: 'Active', vendor: 'Alfa Laval', installDate: '2024-03-10' },
        { id: 'A4', code: 'EQ-PACK-04', name: 'Automatic Liquid Pouch Packaging Machine', location: 'Packaging Bay', cost: 185000, status: 'Under Maintenance', vendor: 'PackMatic Solutions', installDate: '2024-05-02' },
        { id: 'A5', code: 'EQ-HOMO-05', name: 'High Pressure Milk Homogenizer', location: 'Processing Bay 2', cost: 310000, status: 'Active', vendor: 'DairyTech Systems', installDate: '2024-02-18' },
    ]);

    const [rawMaterials, setRawMaterials] = useState([
        { id: 'R1', code: 'RAW-MILK-01', name: 'Raw Farm Milk (Fat 4.5%, SNF 8.5%)', supplier: 'Green Valley Dairy Farm', lotNo: 'LOT-9920', receivedQty: 1000, consumedQty: 750, unit: 'LITRE', unitCost: 38 },
        { id: 'R2', code: 'CULTURE-02', name: 'Freeze-Dried Curd Starter Culture', supplier: 'BioDairy Labs', lotNo: 'LOT-302', receivedQty: 20, consumedQty: 5, unit: 'PACK', unitCost: 450 },
        { id: 'R3', code: 'POUCH-FILM-03', name: 'LDPE Printed Milk Pouches 1L', supplier: 'PolyFlex Packaging', lotNo: 'LOT-881', receivedQty: 10000, consumedQty: 3400, unit: 'PIECE', unitCost: 0.85 },
        { id: 'R4', code: 'CARD-BOX-04', name: 'Corrugated Outer Dispatch Boxes', supplier: 'SafeCarton Printers', lotNo: 'LOT-440', receivedQty: 500, consumedQty: 120, unit: 'PIECE', unitCost: 18 },
    ]);

    return (
        <div className="dairy-inv-container">
            <div className="dairy-inv-header">
                <div className="dairy-inv-title">
                    🥛 Dairy Production & Inventory Workspace
                </div>
                <button className="dairy-add-btn">
                    + Add New Stock / Asset Item
                </button>
            </div>

            {/* Navigation Tabs */}
            <div className="dairy-inv-tabs">
                <button
                    className={`dairy-inv-tab ${activeTab === 'movable' ? 'active' : ''}`}
                    onClick={() => setActiveTab('movable')}
                >
                    📦 Movable Saleable Stock ({movableStock.length})
                </button>
                <button
                    className={`dairy-inv-tab ${activeTab === 'raw' ? 'active' : ''}`}
                    onClick={() => setActiveTab('raw')}
                >
                    🌾 Raw Materials & Inputs ({rawMaterials.length})
                </button>
                <button
                    className={`dairy-inv-tab ${activeTab === 'assets' ? 'active' : ''}`}
                    onClick={() => setActiveTab('assets')}
                >
                    🛠️ Fixed Assets & Machines ({fixedAssets.length})
                </button>
            </div>

            {/* ── TAB 1: MOVABLE SALEABLE STOCK ────────────────────────── */}
            {activeTab === 'movable' && (
                <div className="dairy-inv-card">
                    <table className="dairy-inv-table">
                        <thead>
                            <tr>
                                <th>Item Code</th>
                                <th>Product Name</th>
                                <th>Category</th>
                                <th>Batch No.</th>
                                <th>Expiry Date</th>
                                <th>Available Stock</th>
                                <th>Selling Price</th>
                                <th>Stock Status</th>
                            </tr>
                        </thead>
                        <tbody>
                            {movableStock.map(item => (
                                <tr key={item.id}>
                                    <td><strong>{item.id}</strong></td>
                                    <td>{item.name}</td>
                                    <td>{item.category}</td>
                                    <td><code>{item.batchNo}</code></td>
                                    <td>{item.expDate}</td>
                                    <td><strong>{item.stock} {item.unit}</strong></td>
                                    <td>₹{item.price.toFixed(2)}</td>
                                    <td>
                                        <span className={`dairy-status-pill ${item.stock <= item.lowLimit ? 'low' : 'active'}`}>
                                            {item.stock <= item.lowLimit ? 'LOW STOCK' : 'AVAILABLE'}
                                        </span>
                                    </td>
                                </tr>
                            ))}
                        </tbody>
                    </table>
                </div>
            )}

            {/* ── TAB 2: RAW MATERIALS ──────────────────────────────────── */}
            {activeTab === 'raw' && (
                <div className="dairy-inv-card">
                    <table className="dairy-inv-table">
                        <thead>
                            <tr>
                                <th>Material ID</th>
                                <th>Material Name</th>
                                <th>Supplier</th>
                                <th>Lot No.</th>
                                <th>Received Qty</th>
                                <th>Consumed Qty</th>
                                <th>Remaining Stock</th>
                                <th>Unit Cost</th>
                            </tr>
                        </thead>
                        <tbody>
                            {rawMaterials.map(mat => {
                                const remaining = mat.receivedQty - mat.consumedQty;
                                return (
                                    <tr key={mat.id}>
                                        <td><strong>{mat.code}</strong></td>
                                        <td>{mat.name}</td>
                                        <td>{mat.supplier}</td>
                                        <td><code>{mat.lotNo}</code></td>
                                        <td>{mat.receivedQty} {mat.unit}</td>
                                        <td>{mat.consumedQty} {mat.unit}</td>
                                        <td><strong style={{ color: remaining <= 100 ? '#ef4444' : '#0d9488' }}>{remaining} {mat.unit}</strong></td>
                                        <td>₹{mat.unitCost}</td>
                                    </tr>
                                );
                            })}
                        </tbody>
                    </table>
                </div>
            )}

            {/* ── TAB 3: FIXED ASSETS (NON-SALEABLE) ────────────────────── */}
            {activeTab === 'assets' && (
                <div className="dairy-inv-card">
                    <table className="dairy-inv-table">
                        <thead>
                            <tr>
                                <th>Asset Code</th>
                                <th>Machine / Equipment Name</th>
                                <th>Location</th>
                                <th>Purchase Cost</th>
                                <th>Supplier / Manufacturer</th>
                                <th>Installation Date</th>
                                <th>Operational Status</th>
                            </tr>
                        </thead>
                        <tbody>
                            {fixedAssets.map(asset => (
                                <tr key={asset.id}>
                                    <td><strong>{asset.code}</strong></td>
                                    <td>{asset.name}</td>
                                    <td>{asset.location}</td>
                                    <td>₹{asset.cost.toLocaleString('en-IN')}</td>
                                    <td>{asset.vendor}</td>
                                    <td>{asset.installDate}</td>
                                    <td>
                                        <span className={`dairy-status-pill ${asset.status === 'Active' ? 'active' : 'maintenance'}`}>
                                            {asset.status.toUpperCase()}
                                        </span>
                                    </td>
                                </tr>
                            ))}
                        </tbody>
                    </table>
                </div>
            )}
        </div>
    );
}
