import React, { useEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import './CameraScanner.css'

// A code held in front of the camera counts once; take it away this long to scan it again.
const REPEAT_GAP_MS = 1500

function cameraProblem(error) {
    if (!navigator.mediaDevices?.getUserMedia) {
        return 'The camera works only on a secure address (https://), on localhost, or inside the Android app.'
    }
    if (error?.name === 'NotAllowedError') return 'Camera permission was refused. Allow the camera for this site and try again.'
    if (error?.name === 'NotFoundError' || error?.name === 'OverconstrainedError') return 'No camera was found on this device.'
    return `The camera could not start${error?.message ? `: ${error.message}` : '.'}`
}

function signal(ok) {
    navigator.vibrate?.(ok ? 80 : [60, 60, 60])
    try {
        const Ctx = window.AudioContext || window.webkitAudioContext
        const ctx = new Ctx()
        const tone = ctx.createOscillator()
        const volume = ctx.createGain()
        tone.frequency.value = ok ? 1200 : 300
        volume.gain.value = 0.08
        tone.connect(volume).connect(ctx.destination)
        tone.start()
        tone.stop(ctx.currentTime + 0.12)
        tone.onended = () => ctx.close()
    } catch {
        // sound is optional
    }
}

/**
 * Full-screen camera barcode reader.
 * onScan(code) returns (or resolves to) { ok, message }, shown under the picture.
 */
export default function CameraScanner({ title = 'Scan barcode', subtitle, onScan, onClose }) {
    const videoRef = useRef(null)
    const onScanRef = useRef(onScan)
    const [error, setError] = useState('')
    const [ready, setReady] = useState(false)
    const [result, setResult] = useState(null)
    const [typed, setTyped] = useState('')
    onScanRef.current = onScan // always call the newest handler, with the current bill

    const busy = useRef(false)
    const handle = useRef(async (code) => {
        if (busy.current) return
        busy.current = true
        try {
            const outcome = await onScanRef.current(code)
            if (outcome) {
                signal(outcome.ok)
                setResult(outcome)
            }
        } finally {
            busy.current = false
        }
    }).current

    useEffect(() => {
        let cancelled = false
        let controls
        let last = { code: '', seenAt: 0 }

        async function start() {
            try {
                if (!navigator.mediaDevices?.getUserMedia) throw new Error('unsupported')
                // loaded only when the scanner is opened
                const [{ BrowserMultiFormatReader }, { BarcodeFormat, DecodeHintType }] = await Promise.all([
                    import('@zxing/browser'), import('@zxing/library')
                ])
                const hints = new Map([
                    [DecodeHintType.TRY_HARDER, true],
                    [DecodeHintType.POSSIBLE_FORMATS, [
                        BarcodeFormat.EAN_13, BarcodeFormat.EAN_8, BarcodeFormat.UPC_A, BarcodeFormat.UPC_E,
                        BarcodeFormat.CODE_128, BarcodeFormat.CODE_39, BarcodeFormat.ITF, BarcodeFormat.QR_CODE
                    ]]
                ])
                const reader = new BrowserMultiFormatReader(hints, { delayBetweenScanAttempts: 120, delayBetweenScanSuccess: 300 })
                const started = await reader.decodeFromConstraints(
                    { audio: false, video: { facingMode: { ideal: 'environment' }, width: { ideal: 1280 }, height: { ideal: 720 } } },
                    videoRef.current,
                    (found) => {
                        if (!found || cancelled) return
                        const code = found.getText().trim()
                        const now = Date.now()
                        const isRepeat = code === last.code && now - last.seenAt < REPEAT_GAP_MS
                        last = { code, seenAt: now }
                        if (code && !isRepeat) handle(code)
                    }
                )
                if (cancelled) started.stop()
                else { controls = started; setReady(true) }
            } catch (err) {
                if (!cancelled) setError(cameraProblem(err))
            }
        }
        // Started on the next tick: React's development mode mounts twice, and a second camera
        // on the same <video> would be blanked when the first one is stopped.
        const timer = setTimeout(start, 0)

        return () => {
            cancelled = true
            clearTimeout(timer)
            controls?.stop()
        }
    }, [handle])

    const submitTyped = () => {
        const code = typed.trim()
        if (!code) return
        setTyped('')
        handle(code)
    }

    return createPortal(
        <div className="cam-scan" role="dialog" aria-modal="true" aria-label={title}>
            <header>
                <div>
                    <strong>{title}</strong>
                    {subtitle && <span>{subtitle}</span>}
                </div>
                <button type="button" onClick={onClose}>Done</button>
            </header>

            <div className="cam-scan-view">
                <video ref={videoRef} muted playsInline />
                {!error && <div className="cam-scan-frame" />}
                {!error && !ready && <p className="cam-scan-note">Starting camera…</p>}
                {error && <p className="cam-scan-note">{error}</p>}
            </div>

            <div className={`cam-scan-result ${result ? (result.ok ? 'ok' : 'bad') : ''}`} aria-live="polite">
                {result ? result.message : 'Hold the barcode inside the box'}
            </div>

            <div className="cam-scan-manual">
                <input
                    value={typed}
                    onChange={(e) => setTyped(e.target.value)}
                    onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); submitTyped() } }}
                    placeholder="Or type the barcode number"
                    aria-label="Barcode number"
                    autoComplete="off"
                />
                <button type="button" onClick={submitTyped}>Add</button>
            </div>
        </div>,
        document.body
    )
}
