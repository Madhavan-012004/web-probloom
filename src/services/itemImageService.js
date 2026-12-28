import logger from '../utils/productionLogger.js';

const STORAGE_KEY = 'km_inventory_item_images';

// In-memory cache for fast lookup
let imageMemoryCache = null;

function loadCache() {
    if (imageMemoryCache) return imageMemoryCache;
    try {
        const raw = localStorage.getItem(STORAGE_KEY);
        imageMemoryCache = raw ? JSON.parse(raw) : {};
    } catch (_) {
        imageMemoryCache = {};
    }
    return imageMemoryCache;
}

/**
 * Compress client base64 image using HTML5 Canvas (Max 150x150 JPEG, quality 0.55 for low RAM POS terminals)
 */
export function compressImageBase64(dataUrl, maxWidth = 150, maxHeight = 150, quality = 0.55) {
    return new Promise((resolve) => {
        if (!dataUrl || typeof dataUrl !== 'string' || !dataUrl.startsWith('data:image/')) {
            return resolve(dataUrl);
        }
        try {
            const img = new Image();
            img.crossOrigin = 'anonymous';
            img.onload = () => {
                try {
                    let width = img.width;
                    let height = img.height;
                    if (width > maxWidth || height > maxHeight) {
                        if (width > height) {
                            height = Math.round((height * maxWidth) / width);
                            width = maxWidth;
                        } else {
                            width = Math.round((width * maxHeight) / height);
                            height = maxHeight;
                        }
                    }
                    const canvas = document.createElement('canvas');
                    canvas.width = width;
                    canvas.height = height;
                    const ctx = canvas.getContext('2d');

                    // Fill canvas with white background to prevent transparent PNGs turning black when saved as JPEG
                    ctx.fillStyle = '#FFFFFF';
                    ctx.fillRect(0, 0, width, height);

                    ctx.imageSmoothingEnabled = true;
                    ctx.imageSmoothingQuality = 'medium';

                    ctx.drawImage(img, 0, 0, width, height);
                    const compressed = canvas.toDataURL('image/jpeg', quality);

                    // Explicitly reset canvas dimensions & release image src to reclaim decoded bitmap RAM immediately
                    canvas.width = 0;
                    canvas.height = 0;
                    img.src = '';
                    resolve(compressed);
                } catch (_) {
                    img.src = '';
                    resolve(dataUrl);
                }
            };
            img.onerror = () => {
                img.src = '';
                resolve(dataUrl);
            };
            img.src = dataUrl;
        } catch (_) {
            resolve(dataUrl);
        }
    });
}

function persistCache() {
    try {
        if (imageMemoryCache) {
            const keys = Object.keys(imageMemoryCache);
            // Cap memory & storage cache to 30 keys max to keep JS heap ultra-light on low RAM devices
            if (keys.length > 30) {
                const toRemove = keys.slice(0, keys.length - 30);
                toRemove.forEach(k => delete imageMemoryCache[k]);
            }
            // Aggressively remove any base64 data URL longer than 20KB to protect WebView RAM
            Object.keys(imageMemoryCache).forEach(k => {
                const val = imageMemoryCache[k];
                if (typeof val === 'string' && val.startsWith('data:') && val.length > 20000) {
                    delete imageMemoryCache[k];
                }
            });
        }
        localStorage.setItem(STORAGE_KEY, JSON.stringify(imageMemoryCache || {}));
    } catch (e) {
        logger.logEvent('MEMORY', 'LocalStorage quota reached in itemImageService, pruning base64 strings');
        try {
            if (imageMemoryCache) {
                Object.keys(imageMemoryCache).forEach(k => {
                    const val = imageMemoryCache[k];
                    if (typeof val === 'string' && val.startsWith('data:')) {
                        delete imageMemoryCache[k];
                    }
                });
                localStorage.setItem(STORAGE_KEY, JSON.stringify(imageMemoryCache));
            }
        } catch (_) { }
    }
}

const LOCAL_BACKEND = import.meta.env.DEV ? 'http://localhost:8085' : 'http://localhost:8080';

/**
 * Dynamically resolve backend base URL for image assets
 */
export function getBackendBaseUrl() {
    try {
        if (typeof window !== 'undefined' && window.location) {
            const host = window.location.hostname;
            const port = window.location.port;
            const protocol = window.location.protocol;
            if (host && host !== 'localhost' && host !== '127.0.0.1') {
                return `${protocol}//${host}${port ? ':' + port : ''}`;
            }
        }
    } catch (_) { }
    return LOCAL_BACKEND;
}

/**
 * Format relative image URLs to absolute backend URLs dynamically
 */
export function formatImageUrl(url) {
    if (!url || typeof url !== 'string') return null;
    let cleanUrl = url.trim();
    if (!cleanUrl) return null;

    // Rewrite any local dev server host references (e.g. localhost:3000, 127.0.0.1:3000, :5173) to live API host port 8080
    if (cleanUrl.includes('localhost') || cleanUrl.includes('127.0.0.1') || cleanUrl.includes(':3000') || cleanUrl.includes(':5173')) {
        cleanUrl = cleanUrl.replace(/^(https?:\/\/)?(localhost|127\.0\.0\.1)?(:(3000|5173|8080|8085))?/, LOCAL_BACKEND);
    }

    if (cleanUrl.startsWith('data:') || cleanUrl.startsWith('blob:')) {
        return cleanUrl;
    }

    if (cleanUrl.startsWith('http://') || cleanUrl.startsWith('https://')) {
        return cleanUrl;
    }

    const baseUrl = getBackendBaseUrl();
    if (cleanUrl.startsWith('/uploads/')) {
        return `${baseUrl}${cleanUrl}`;
    }
    if (cleanUrl.startsWith('uploads/')) {
        return `${baseUrl}/${cleanUrl}`;
    }
    if (cleanUrl.startsWith('/api/uploads/')) {
        return `${baseUrl}${cleanUrl.replace('/api/', '/')}`;
    }

    // Convert raw image filenames (e.g. "d2149fef-fa25-4603-aee2-31576898385a.jpg") to backend upload path
    if (cleanUrl.includes('.')) {
        return `${baseUrl}/uploads/${cleanUrl.replace(/^\/+/, '')}`;
    }

    return cleanUrl;
}

/**
 * Save image for an item by ID, barcode, or name
 */
export function saveItemImage(itemKey, imageDataUrl) {
    if (!itemKey) return;
    const cache = loadCache();
    const key = String(itemKey).trim().toLowerCase();
    const formatted = formatImageUrl(imageDataUrl);
    if (formatted) {
        cache[key] = formatted;
    } else {
        delete cache[key];
    }
    persistCache();
}

/**
 * Cache image URL for all recognizable keys of an item object
 */
function cacheImageForKeys(item, formattedUrl) {
    if (!item || !formattedUrl) return;
    const isBase64 = typeof formattedUrl === 'string' && formattedUrl.startsWith('data:image/');
    const idKey = (item._id || item.id) ? String(item._id || item.id).trim().toLowerCase() : null;
    const barcodeKey = item.barcode ? String(item.barcode).trim().toLowerCase() : null;
    const nameKey = item.name ? String(item.name).trim().toLowerCase() : null;

    if (isBase64) {
        // DO NOT triplicate base64 data URLs across ID, Barcode, and Name!
        // Store base64 data ONLY under primary ID (or Barcode if no ID).
        if (idKey) {
            saveItemImage(idKey, formattedUrl);
        } else if (barcodeKey) {
            saveItemImage(barcodeKey, formattedUrl);
        }
        return;
    }

    if (idKey) saveItemImage(idKey, formattedUrl);
    if (barcodeKey) saveItemImage(barcodeKey, formattedUrl);
    if (nameKey) saveItemImage(nameKey, formattedUrl);
}

/**
 * Extract image URL embedded in item notes/description (||IMG:url|| or ||IMAGE:url||)
 */
export function extractEmbeddedImage(item) {
    if (!item) return null;
    const textSources = [item.notes, item.description, item.hsnCode, item.supplierName];
    for (const text of textSources) {
        if (text && typeof text === 'string') {
            const imgMatch = text.match(/\|\|(?:IMG|IMAGE):([^|]+)\|\|/);
            if (imgMatch && imgMatch[1]) {
                const extracted = formatImageUrl(imgMatch[1]);
                if (extracted) return extracted;
            }
        }
    }
    return null;
}

/**
 * Attach ||IMG:url|| metadata tag to item notes string before sending to API
 */
export function attachImageToNotes(notes = '', imageUrl = '') {
    if (!imageUrl) return notes || '';
    const cleanNotes = (notes || '').replace(/\|\|(?:IMG|IMAGE):[^|]+\|\|/g, '').trim();
    return `${cleanNotes} ||IMG:${imageUrl}||`.trim();
}

/**
 * Get image for an item checking direct fields, embedded notes metadata, and local cache
 */
export function getItemImage(item) {
    if (!item) return null;
    if (typeof item === 'string') {
        const cache = loadCache();
        const found = cache[String(item).trim().toLowerCase()];
        return formatImageUrl(found);
    }

    // 1. Direct object properties first
    const directUrl = item.image || item.imageUrl || item.image_url || item.photo || item.img || item.picture;
    if (directUrl && typeof directUrl === 'string' && directUrl.length > 5) {
        const formatted = formatImageUrl(directUrl);
        cacheImageForKeys(item, formatted);
        return formatted;
    }

    // 2. Embedded image metadata tag in notes or description (multi-device sync)
    const embeddedUrl = extractEmbeddedImage(item);
    if (embeddedUrl) {
        cacheImageForKeys(item, embeddedUrl);
        return embeddedUrl;
    }

    // 3. Fallback to Local Storage cache
    const cache = loadCache();
    const idKey = (item._id || item.id) ? String(item._id || item.id).trim().toLowerCase() : null;
    if (idKey && cache[idKey]) return formatImageUrl(cache[idKey]);

    const barcodeKey = item.barcode ? String(item.barcode).trim().toLowerCase() : null;
    if (barcodeKey && cache[barcodeKey]) return formatImageUrl(cache[barcodeKey]);

    const nameKey = item.name ? String(item.name).trim().toLowerCase() : null;
    if (nameKey && cache[nameKey]) return formatImageUrl(cache[nameKey]);

    return null;
}

/**
 * Bulk save images map
 */
export function saveItemImagesMap(imagesMap) {
    if (!imagesMap || typeof imagesMap !== 'object') return;
    const cache = loadCache();
    Object.keys(imagesMap).forEach(k => {
        if (k && imagesMap[k]) {
            cache[String(k).trim().toLowerCase()] = imagesMap[k];
        }
    });
    persistCache();
}
