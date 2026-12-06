const crypto = require('crypto');

const BASE64_IMAGE_REGEX = /^data:image\/[a-zA-Z0-9.+-]+;base64,/i;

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
 * Falls back to returning the original value if Cloudinary is unconfigured or fails.
 */
const uploadBase64ToCloudinary = async (dataUrl, folder = 'msj-crm/orders') => {
    if (!isBase64Image(dataUrl)) return dataUrl;
    const cfg = getCloudinaryConfig();
    if (!cfg) return dataUrl;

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
            { method: 'POST', body: formData }
        );

        const json = await res.json().catch(() => null);
        if (res.ok && json?.secure_url) {
            return json.secure_url;
        }
        console.warn('[Cloudinary] Upload warning:', json?.error?.message || res.statusText);
        return dataUrl;
    } catch (err) {
        console.warn('[Cloudinary] Upload failed, keeping fallback value:', err.message);
        return dataUrl;
    }
};

/**
 * Recursively uploads any base64 image strings in an order's images & customFields,
 * deduplicating identical base64 payloads within the same order.
 */
const uploadOrderImagesToCloudinary = async (images, customFields, folder = 'msj-crm/orders') => {
    const cfg = getCloudinaryConfig();
    if (!cfg) {
        return { images, customFields, uploadedCount: 0 };
    }

    const cache = new Map();
    let uploadedCount = 0;

    const resolveValue = async (val) => {
        if (val === null || val === undefined) return val;

        if (isBase64Image(val)) {
            const key = val.trim();
            if (!cache.has(key)) {
                const promise = uploadBase64ToCloudinary(key, folder).then((url) => {
                    if (url !== key) uploadedCount += 1;
                    return url;
                });
                cache.set(key, promise);
            }
            return cache.get(key);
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

module.exports = {
    getCloudinaryConfig,
    isBase64Image,
    uploadBase64ToCloudinary,
    uploadOrderImagesToCloudinary
};
