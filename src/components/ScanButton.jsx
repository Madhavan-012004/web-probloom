import React, { useState } from 'react'
import CameraScanner from './CameraScanner.jsx'
import { useMobileView } from '../context/MobileViewContext.jsx'
import './CameraScanner.css'

/** Phone view only: opens the camera and hands every scanned code to onScan. */
export default function ScanButton({ onScan, subtitle }) {
    const { isMobileView } = useMobileView()
    const [open, setOpen] = useState(false)
    if (!isMobileView) return null
    return (
        <>
            <button type="button" className="scan-fab" onClick={() => setOpen(true)}>
                <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" aria-hidden="true">
                    <path d="M3 7V5a2 2 0 0 1 2-2h2M17 3h2a2 2 0 0 1 2 2v2M21 17v2a2 2 0 0 1-2 2h-2M7 21H5a2 2 0 0 1-2-2v-2M8 8v8M12 8v8M16 8v8" />
                </svg>
                Scan
            </button>
            {open && <CameraScanner title="Scan to add to bill" subtitle={subtitle} onScan={onScan} onClose={() => setOpen(false)} />}
        </>
    )
}
