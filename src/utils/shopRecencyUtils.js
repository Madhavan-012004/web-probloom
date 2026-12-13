/**
 * Helper to calculate shop purchase recency status based on time of last purchase.
 * 
 * Status Categories:
 * - Green (🟢): Purchased within 3 days (Today, 1d ago, 2d ago, 3d ago)
 * - Yellow/Amber (🟡): Purchased between 4 and 7 days ago
 * - Red (🔴): Purchased > 7 days ago or No Purchase history recorded
 */

export function getShopRecencyStatus(lastPurchaseDate) {
    if (!lastPurchaseDate) {
        return {
            status: 'red',
            color: '#ef4444',
            bg: 'rgba(239, 68, 68, 0.12)',
            border: 'rgba(239, 68, 68, 0.3)',
            label: 'No orders',
            shortLabel: 'Never',
            emoji: '🔴',
            days: 999
        };
    }

    const date = new Date(lastPurchaseDate);
    if (isNaN(date.getTime())) {
        return {
            status: 'red',
            color: '#ef4444',
            bg: 'rgba(239, 68, 68, 0.12)',
            border: 'rgba(239, 68, 68, 0.3)',
            label: 'No orders',
            shortLabel: 'Never',
            emoji: '🔴',
            days: 999
        };
    }

    const now = new Date();
    const diffMs = now.getTime() - date.getTime();
    const diffHours = diffMs / (1000 * 60 * 60);
    const diffDays = Math.floor(diffHours / 24);

    if (diffHours < 24 && now.getDate() === date.getDate()) {
        return {
            status: 'green',
            color: '#22c55e',
            bg: 'rgba(34, 197, 94, 0.15)',
            border: 'rgba(34, 197, 94, 0.3)',
            label: 'Today',
            shortLabel: 'Today',
            emoji: '🟢',
            days: 0
        };
    } else if (diffDays <= 3) {
        const text = diffDays <= 1 ? '1d ago' : `${diffDays}d ago`;
        return {
            status: 'green',
            color: '#22c55e',
            bg: 'rgba(34, 197, 94, 0.15)',
            border: 'rgba(34, 197, 94, 0.3)',
            label: text,
            shortLabel: text,
            emoji: '🟢',
            days: diffDays
        };
    } else if (diffDays <= 7) {
        return {
            status: 'yellow',
            color: '#f59e0b',
            bg: 'rgba(245, 158, 11, 0.15)',
            border: 'rgba(245, 158, 11, 0.3)',
            label: `${diffDays}d ago`,
            shortLabel: `${diffDays}d ago`,
            emoji: '🟡',
            days: diffDays
        };
    } else {
        const text = diffDays > 365 ? '>1y ago' : diffDays > 30 ? `${Math.floor(diffDays / 30)}m ago` : `${diffDays}d ago`;
        return {
            status: 'red',
            color: '#ef4444',
            bg: 'rgba(239, 68, 68, 0.12)',
            border: 'rgba(239, 68, 68, 0.3)',
            label: text,
            shortLabel: text,
            emoji: '🔴',
            days: diffDays
        };
    }
}
