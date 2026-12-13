import React, { useState, useEffect } from 'react'
import { useLocation } from 'react-router-dom'
import { useMaintenance, parseServerDate } from '../context/MaintenanceContext.jsx'
import { useAuth } from '../context/AuthContext.jsx'

export default function MaintenanceNoticeBanner() {
    const { upcomingBanner, activeBanner } = useMaintenance() || {}
    const { isAuthenticated } = useAuth() || {}
    const location = useLocation()
    const [bannerNotice, setBannerNotice] = useState(null)
    const [dismissed, setDismissed] = useState(false)

    // Public pages that don't need the banner
    const isPublicPage = ['/login', '/license'].some(p => location.pathname.startsWith(p)) ||
        location.pathname.startsWith('/menu/') ||
        location.pathname.startsWith('/order/') ||
        location.pathname.startsWith('/join-waitlist/') ||
        location.pathname.startsWith('/waitlist-monitor/');

    const refreshBannerNotice = () => {
        try {
            // 1. Check active/upcoming from MaintenanceContext
            if (activeBanner && activeBanner.isActive) {
                setBannerNotice(activeBanner);
                return;
            }
            if (upcomingBanner && upcomingBanner.isActive) {
                setBannerNotice(upcomingBanner);
                return;
            }

            // 2. Check local storage banners
            const localBanners = JSON.parse(localStorage.getItem('master_maintenance_banners') || '[]')
            const now = new Date()
            const validBanner = localBanners.find(b => {
                if (!b.isActive) return false;
                const to = parseServerDate(b.toTime);
                if (to && to <= now) return false; // expired
                return true;
            });

            setBannerNotice(validBanner || null);
        } catch (e) {
            setBannerNotice(null);
        }
    }

    useEffect(() => {
        refreshBannerNotice();
        const handleSync = () => refreshBannerNotice();
        window.addEventListener('storage', handleSync);
        window.addEventListener('maintenance-updated', handleSync);
        const timer = setInterval(refreshBannerNotice, 10000);

        return () => {
            window.removeEventListener('storage', handleSync);
            window.removeEventListener('maintenance-updated', handleSync);
            clearInterval(timer);
        }
    }, [activeBanner, upcomingBanner]);

    if (!bannerNotice || dismissed || isPublicPage || !isAuthenticated) return null;

    const title = bannerNotice.title || 'System Maintenance Scheduled';
    const message = bannerNotice.message || 'Please save your work and log out before the scheduled window.';

    const bannerStyle = {
        position: 'fixed',
        top: 0,
        left: 0,
        right: 0,
        zIndex: 99990,
        padding: '0.65rem 1.25rem',
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'center',
        gap: '0.75rem',
        fontSize: '0.88rem',
        fontWeight: '600',
        fontFamily: 'Inter, system-ui, -apple-system, sans-serif',
        background: 'linear-gradient(90deg, #1e40af 0%, #2563eb 50%, #1d4ed8 100%)',
        color: '#ffffff',
        borderBottom: '1px solid rgba(255, 255, 255, 0.25)',
        boxShadow: '0 4px 16px rgba(37, 99, 235, 0.35)',
        letterSpacing: '0.01em',
        transition: 'all 0.3s ease-in-out'
    };

    const iconBadgeStyle = {
        display: 'inline-flex',
        alignItems: 'center',
        justifyContent: 'center',
        width: '24px',
        height: '24px',
        borderRadius: '50%',
        background: 'rgba(255, 255, 255, 0.2)',
        fontSize: '0.9rem',
        flexShrink: 0
    };

    return (
        <div style={bannerStyle} id="maintenance-notice-banner">
            <span style={iconBadgeStyle} title="Maintenance Notice">⚙️</span>
            <div style={{ display: 'inline-flex', alignItems: 'center', gap: '6px', flexWrap: 'wrap', textAlign: 'center' }}>
                <span style={{ fontWeight: '700', color: '#ffffff' }}>{title}:</span>
                <span style={{ color: 'rgba(255, 255, 255, 0.95)', fontWeight: '400' }}>{message}</span>
            </div>
            <button
                id="btn-dismiss-maintenance-banner"
                onClick={() => setDismissed(true)}
                title="Dismiss Notice"
                style={{
                    background: 'rgba(255, 255, 255, 0.15)',
                    border: 'none',
                    borderRadius: '4px',
                    cursor: 'pointer',
                    color: '#ffffff',
                    fontSize: '0.85rem',
                    padding: '2px 8px',
                    marginLeft: '8px',
                    lineHeight: 1,
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'center',
                    transition: 'background 0.2s ease'
                }}
                onMouseOver={(e) => e.currentTarget.style.background = 'rgba(255, 255, 255, 0.3)'}
                onMouseOut={(e) => e.currentTarget.style.background = 'rgba(255, 255, 255, 0.15)'}
            >
                ✕
            </button>
        </div>
    )
}
