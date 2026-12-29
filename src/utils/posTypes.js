// The shop types the POS app knows (user.preferredPosMode). Set only from the back office.
export const POS_TYPES = [
    ['restaurant', 'Restaurant POS'],
    ['supermarket', 'Supermarket POS'],
    ['clothing', 'Clothing POS'],
    ['poultry', 'Poultry Shop POS'],
    ['line', 'Distributor POS (Salesman / Line)'],
    ['dairy', 'Dairy POS'],
]

export const posTypeName = (value) => (POS_TYPES.find(t => t[0] === (value || 'restaurant')) || [])[1] || value

// A shop given "All POS layouts" picks its layout on each device; every other shop gets its assigned type
const layoutKey = (user) => `km_pos_layout_${user.parentOwnerId || user._id || user.id}`

export const activePosMode = (user) => {
    const assigned = user?.preferredPosMode || 'restaurant'
    if (!user?.allPosLayouts) return assigned
    const picked = localStorage.getItem(layoutKey(user))
    return POS_TYPES.some(t => t[0] === picked) ? picked : assigned
}

export const pickPosMode = (user, mode) => localStorage.setItem(layoutKey(user), mode)
