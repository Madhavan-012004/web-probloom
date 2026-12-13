/**
 * Shared Tax Calculation & Item Identification Utility
 * ProBloom POS
 */

/**
 * Standardize item ID comparisons using a robust helper
 * Handles _id, id, menuItemId, productId, inventoryItemId
 */
export function getItemId(item) {
    if (!item) return '';
    if (typeof item === 'string' || typeof item === 'number') return String(item).trim();
    return String(item._id || item.id || item.menuItemId || item.productId || item.inventoryItemId || '').trim();
}

/**
 * Calculate tax breakdown for a single item row
 */
export function calculateItemTax(price, qty, itemTaxRate = 0, taxType = 'Inclusive', discountPct = 0) {
    const rawPrice = parseFloat(price) || 0;
    const quantity = parseFloat(qty) || 0;
    const discPct = parseFloat(discountPct) || 0;

    // Unit price after item/cart discount
    const rate = rawPrice * (1 - discPct / 100);
    const taxRate = (taxType === 'No Tax' || taxType === 'NO_TAX') ? 0 : (parseFloat(itemTaxRate) || 0);

    const sgstPct = taxRate / 2;
    const cgstPct = taxRate / 2;

    let baseRate = rate;
    let taxableAmount = 0;
    let taxAmount = 0;
    let sgstAmount = 0;
    let cgstAmount = 0;
    let totalAmount = 0;

    if (taxType === 'Exclusive') {
        baseRate = rate;
        taxableAmount = baseRate * quantity;
        taxAmount = taxableAmount * (taxRate / 100);
        sgstAmount = taxAmount / 2;
        cgstAmount = taxAmount / 2;
        totalAmount = taxableAmount + taxAmount;
    } else if (taxType === 'Inclusive') {
        baseRate = taxRate > 0 ? (rate / (1 + taxRate / 100)) : rate;
        taxableAmount = baseRate * quantity;
        totalAmount = rate * quantity;
        taxAmount = totalAmount - taxableAmount;
        sgstAmount = taxAmount / 2;
        cgstAmount = taxAmount / 2;
    } else {
        // No Tax
        baseRate = rate;
        taxableAmount = baseRate * quantity;
        taxAmount = 0;
        sgstAmount = 0;
        cgstAmount = 0;
        totalAmount = taxableAmount;
    }

    return {
        rate: +rate.toFixed(2),
        baseRate: +baseRate.toFixed(2),
        taxableAmount: +taxableAmount.toFixed(2),
        taxAmount: +taxAmount.toFixed(2),
        sgstAmount: +sgstAmount.toFixed(2),
        cgstAmount: +cgstAmount.toFixed(2),
        totalAmount: +totalAmount.toFixed(2),
        sgstPct,
        cgstPct,
        taxRate
    };
}

/**
 * Calculate order totals across cart items
 */
export function calculateOrderTotals(items = [], taxType = 'Inclusive', defaultTaxRate = 0, discountPct = 0, extraCharges = []) {
    let originalSubtotal = 0;
    let totalTaxable = 0;
    let totalGst = 0;

    const formattedItems = (items || []).map(item => {
        const itemPrice = parseFloat(item.price || item.mrp || item.rate || 0);
        const itemQty = parseFloat(item.quantity || item.qty || 0);
        const itemRate = typeof item.taxRate === 'number' ? item.taxRate : defaultTaxRate;

        const breakdown = calculateItemTax(itemPrice, itemQty, itemRate, taxType, discountPct);

        originalSubtotal += itemPrice * itemQty;
        totalTaxable += breakdown.taxableAmount;
        totalGst += breakdown.taxAmount;

        return {
            ...item,
            calculated: breakdown
        };
    });

    const discPct = parseFloat(discountPct) || 0;
    const discountAmount = originalSubtotal * (discPct / 100);
    const netSubtotal = originalSubtotal - discountAmount;
    const extraChargesTotal = (extraCharges || []).reduce((s, c) => s + (parseFloat(c.amount) || 0), 0);

    const sgstAmount = totalGst / 2;
    const cgstAmount = totalGst / 2;
    const grandTotal = taxType === 'Exclusive'
        ? netSubtotal + totalGst + extraChargesTotal
        : netSubtotal + extraChargesTotal;

    return {
        originalSubtotal: +originalSubtotal.toFixed(2),
        discountPct: discPct,
        discountAmount: +discountAmount.toFixed(2),
        netSubtotal: +netSubtotal.toFixed(2),
        taxableSubtotal: +totalTaxable.toFixed(2),
        totalGstAmount: +totalGst.toFixed(2),
        sgstAmount: +sgstAmount.toFixed(2),
        cgstAmount: +cgstAmount.toFixed(2),
        extraChargesTotal: +extraChargesTotal.toFixed(2),
        grandTotal: +grandTotal.toFixed(2),
        items: formattedItems
    };
}
