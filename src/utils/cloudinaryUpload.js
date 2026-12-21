const crypto = require('crypto');

const BASE64_IMAGE_REGEX = /^data:image\/[a-zA-Z0-9.+-]+;base64,/i;
const UPLOAD_TIMEOUT_MS = 25000;

const getCloudinaryConfig = () => {
    const cloudName = String(process.env.CLOUDINARY_CLOUD_NAME || '').trim();
    const apiKey = String(process.env.CLOUDINARY_API_KEY || '').trim();
    const apiSecret = String(process.env.CLOUDINARY_API_SECRET || '').trim();
    if (!cloudName || !apiKey || !apiSecret) return null;
    return { cloudName, apiKey, apiSecret };
};

const isBase64Image = (val) =>
    typeof val === 'string' && BASE64_IMAGE_REGEX.test(val.trim());

/**
 * Uploads a single base64 data-URL image to Cloudinary using signed REST upload.
 * Retries once on transient failures; falls back to returning the original value
 * so zero user data is ever dropped.
 */
const uploadBase64ToCloudinary = async (dataUrl, folder = 'msj-crm/orders', attempt = 0) => {
    if (!isBase64Image(dataUrl)) return dataUrl;
    const cfg = getCloudinaryConfig();
    if (!cfg) return dataUrl;

    const controller = new AbortController();
    const timeoutId = setTimeout(() => controller.abort(), UPLOAD_TIMEOUT_MS);

    try {
        const timestamp = Math.floor(Date.now() / 1000);
        const signatureBase = `folder=${folder}&timestamp=${timestamp}${cfg.apiSecret}`;
        const signature = crypto.createHash('sha1').update(signatureBase).digest('hex');

        const formData = new FormData();
        formData.append('file', dataUrl.trim());
        formData.append('api_key', cfg.apiKey);
        formData.append('timestamp', String(timestamp));
        formData.append('folder', folder);
        formData.append('signature', signature);

        const res = await fetch(
            `https://api.cloudinary.com/v1_1/${encodeURIComponent(cfg.cloudName)}/image/upload`,
            { method: 'POST', body: formData, signal: controller.signal }
        );

        const json = await res.json().catch(() => null);
        if (res.ok && json?.secure_url) {
            return json.secure_url;
        }
        if (attempt < 1 && res.status >= 500) {
            return uploadBase64ToCloudinary(dataUrl, folder, attempt + 1);
        }
        console.warn('[Cloudinary] Upload warning:', json?.error?.message || res.statusText);
        return dataUrl;
    } catch (err) {
        if (attempt < 1) {
            return uploadBase64ToCloudinary(dataUrl, folder, attempt + 1);
        }
        console.warn('[Cloudinary] Upload failed, keeping fallback value:', err.message);
        return dataUrl;
    } finally {
        clearTimeout(timeoutId);
    }
};

/**
 * Recursively uploads any base64 image strings in an order's images & customFields,
 * deduplicating identical base64 payloads via sharedCache (or per-call cache).
 */
const uploadOrderImagesToCloudinary = async (
    images,
    customFields,
    folder = 'msj-crm/orders',
    sharedCache = null
) => {
    const cfg = getCloudinaryConfig();
    if (!cfg) {
        return { images, customFields, uploadedCount: 0, skippedCount: 0 };
    }

    const cache = sharedCache || new Map();
    const seenKeys = new Set();
    let uploadedCount = 0;

    const resolveValue = async (val) => {
        if (val === null || val === undefined) return val;

        if (isBase64Image(val)) {
            const key = val.trim();
            if (!cache.has(key)) {
                const promise = uploadBase64ToCloudinary(key, folder).then((url) => ({
                    url,
                    uploaded: url !== key
                }));
                cache.set(key, promise);
            }
            const result = await cache.get(key);
            if (result.uploaded && !seenKeys.has(key)) {
                seenKeys.add(key);
                uploadedCount += 1;
            }
            return result.url;
        }

        if (Array.isArray(val)) {
            return Promise.all(val.map(resolveValue));
        }

        if (typeof val === 'string') {
            const trimmed = val.trim();
            if (
                (trimmed.startsWith('[') && trimmed.endsWith(']')) ||
                (trimmed.startsWith('{') && trimmed.endsWith('}'))
            ) {
                try {
                    const parsed = JSON.parse(trimmed);
                    const resolved = await resolveValue(parsed);
                    return JSON.stringify(resolved);
                } catch {
                    return val;
                }
            }
            return val;
        }

        if (typeof val === 'object') {
            const out = { ...val };
            for (const key of ['dataUrl', 'dataURL', 'url', 'src', 'preview', 'image', 'base64']) {
                if (isBase64Image(out[key])) {
                    out[key] = await resolveValue(out[key]);
                }
            }
            return out;
        }

        return val;
    };

    const [nextImages, nextCustomFields] = await Promise.all([
        Array.isArray(images)
            ? Promise.all(images.map(resolveValue))
            : (typeof images === 'string' ? resolveValue(images) : images),
        customFields && typeof customFields === 'object'
            ? (async () => {
                const out = {};
                const entries = Object.entries(customFields);
                const resolvedValues = await Promise.all(entries.map(([, v]) => resolveValue(v)));
                entries.forEach(([k], idx) => {
                    out[k] = resolvedValues[idx];
                });
                return out;
            })()
            : customFields
    ]);

    return {
        images: nextImages,
        customFields: nextCustomFields,
        uploadedCount
    };
};

/**
 * Uploads base64 images inside ticket `details.images` to Cloudinary.
 * Stores `{ name, url }` (dropping duplicate base64 `preview`) once uploaded,
 * while preserving the original entry untouched if Cloudinary fails.
 */
const uploadTicketImagesToCloudinary = async (
    images,
    folder = 'msj-crm/tickets',
    sharedCache = null
) => {
    if (!Array.isArray(images) || images.length === 0) {
        return { images, uploadedCount: 0 };
    }

    const cfg = getCloudinaryConfig();
    if (!cfg) {
        return { images, uploadedCount: 0 };
    }

    const cache = sharedCache || new Map();
    const seenKeys = new Set();
    let uploadedCount = 0;

    const uploadSingle = async (raw) => {
        const key = raw.trim();
        if (!cache.has(key)) {
            const promise = uploadBase64ToCloudinary(key, folder).then((url) => ({
                url,
                uploaded: url !== key
            }));
            cache.set(key, promise);
        }
        const result = await cache.get(key);
        if (result.uploaded && !seenKeys.has(key)) {
            seenKeys.add(key);
            uploadedCount += 1;
        }
        return result;
    };

    const nextImages = await Promise.all(
        images.map(async (item) => {
            if (!item) return item;

            if (isBase64Image(item)) {
                const res = await uploadSingle(item);
                return res.uploaded ? res.url : item;
            }

            if (typeof item === 'object') {
                const rawSrc = ['url', 'preview', 'dataUrl', 'dataURL', 'src', 'image', 'base64']
                    .map((k) => item[k])
                    .find((v) => isBase64Image(v));

                if (!rawSrc) return item;

                const res = await uploadSingle(rawSrc);
                if (!res.uploaded) return item;

                const nextItem = { ...item, url: res.url };
                // Drop heavy base64 copies once verified HTTPS URL is stored
                for (const k of ['preview', 'dataUrl', 'dataURL', 'src', 'image', 'base64']) {
                    if (isBase64Image(nextItem[k])) {
                        delete nextItem[k];
                    }
                }
                return nextItem;
            }

            return item;
        })
    );

    return { images: nextImages, uploadedCount };
};

/**
 * Removes duplicate raw base64 image entries from customFields when the exact
 * same base64 payload is already saved in order.images (fallback protection).
 * Leaves HTTPS / Cloudinary / /uploads URLs untouched.
 */
const dedupeCustomFieldImages = (orderImages, customFields) => {
    if (!customFields || typeof customFields !== 'object') return customFields;

    const existingBase64 = new Set();
    if (Array.isArray(orderImages)) {
        orderImages.forEach((img) => {
            if (isBase64Image(img)) existingBase64.add(img.trim());
        });
    }
    if (existingBase64.size === 0) return customFields;

    const out = {};
    for (const [k, v] of Object.entries(customFields)) {
        if (isBase64Image(v) && existingBase64.has(v.trim())) {
            continue;
        }
        if (Array.isArray(v)) {
            const filtered = v.filter((item) => !(isBase64Image(item) && existingBase64.has(item.trim())));
            if (filtered.length > 0) out[k] = filtered;
            continue;
        }
        out[k] = v;
    }
    return out;
};

/**
 * Recursively strips raw base64 image strings from list-API payloads while
 * preserving all HTTPS / HTTP / /uploads URLs intact.
 */
const stripBase64ImagesDeep = (value) => {
    if (value === null || value === undefined) return value;

    if (isBase64Image(value)) return undefined;

    if (Array.isArray(value)) {
        const cleaned = value
            .map(stripBase64ImagesDeep)
            .filter((item) => item !== undefined);
        return cleaned;
    }

    if (typeof value === 'string') {
        const trimmed = value.trim();
        if (
            (trimmed.startsWith('[') && trimmed.endsWith(']')) ||
            (trimmed.startsWith('{') && trimmed.endsWith('}'))
        ) {
            if (trimmed.includes('data:image/')) {
                try {
                    const parsed = JSON.parse(trimmed);
                    const cleaned = stripBase64ImagesDeep(parsed);
                    return cleaned === undefined ? undefined : JSON.stringify(cleaned);
                } catch {
                    return value;
                }
            }
        }
        return value;
    }

    if (typeof value === 'object') {
        const out = {};
        for (const [k, v] of Object.entries(value)) {
            const cleaned = stripBase64ImagesDeep(v);
            if (cleaned !== undefined) out[k] = cleaned;
        }
        return out;
    }

    return value;
};

/**
 * Uploads an in-memory file buffer (image or document) to Cloudinary via `/auto/upload`.
 * Returns `{ url, resourceType }` on success, or `null` if Cloudinary is unconfigured or fails.
 */
const uploadBufferToCloudinary = async (
    buffer,
    mimetype = 'application/octet-stream',
    originalName = 'file',
    folder = 'msj-crm/checklists',
    attempt = 0
) => {
    if (!buffer || !Buffer.isBuffer(buffer)) return null;
    const cfg = getCloudinaryConfig();
    if (!cfg) return null;

    const controller = new AbortController();
    const timeoutId = setTimeout(() => controller.abort(), UPLOAD_TIMEOUT_MS);

    try {
        const timestamp = Math.floor(Date.now() / 1000);
        const signatureBase = `folder=${folder}&timestamp=${timestamp}${cfg.apiSecret}`;
        const signature = crypto.createHash('sha1').update(signatureBase).digest('hex');

        const formData = new FormData();
        const blob = new Blob([buffer], { type: mimetype || 'application/octet-stream' });
        formData.append('file', blob, originalName || 'attachment');
        formData.append('api_key', cfg.apiKey);
        formData.append('timestamp', String(timestamp));
        formData.append('folder', folder);
        formData.append('signature', signature);

        const res = await fetch(
            `https://api.cloudinary.com/v1_1/${encodeURIComponent(cfg.cloudName)}/auto/upload`,
            { method: 'POST', body: formData, signal: controller.signal }
        );

        const json = await res.json().catch(() => null);
        if (res.ok && json?.secure_url) {
            return {
                url: json.secure_url,
                resourceType: json.resource_type || 'auto'
            };
        }
        if (attempt < 1 && res.status >= 500) {
            return uploadBufferToCloudinary(buffer, mimetype, originalName, folder, attempt + 1);
        }
        console.warn('[Cloudinary] File upload warning:', json?.error?.message || res.statusText);
        return null;
    } catch (err) {
        if (attempt < 1) {
            return uploadBufferToCloudinary(buffer, mimetype, originalName, folder, attempt + 1);
        }
        console.warn('[Cloudinary] File upload failed:', err.message);
        return null;
    } finally {
        clearTimeout(timeoutId);
    }
};

module.exports = {
    getCloudinaryConfig,
    isBase64Image,
    uploadBase64ToCloudinary,
    uploadBufferToCloudinary,
    uploadOrderImagesToCloudinary,
    uploadTicketImagesToCloudinary,
    dedupeCustomFieldImages,
    stripBase64ImagesDeep
};
