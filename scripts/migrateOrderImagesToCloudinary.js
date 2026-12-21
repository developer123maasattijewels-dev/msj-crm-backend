require('dotenv').config({ path: require('path').join(__dirname, '..', '.env') });

const mongoose = require('mongoose');
const Order = require('../src/models/orders');
const {
    getCloudinaryConfig,
    isBase64Image,
    uploadOrderImagesToCloudinary,
    dedupeCustomFieldImages
} = require('../src/utils/cloudinaryUpload');

const isDryRun = process.argv.includes('--dry-run');

const countBase64Bytes = (value) => {
    if (value === null || value === undefined) return { count: 0, bytes: 0 };
    if (isBase64Image(value)) return { count: 1, bytes: Buffer.byteLength(value, 'utf8') };
    if (Array.isArray(value)) {
        return value.reduce(
            (acc, item) => {
                const sub = countBase64Bytes(item);
                return { count: acc.count + sub.count, bytes: acc.bytes + sub.bytes };
            },
            { count: 0, bytes: 0 }
        );
    }
    if (typeof value === 'string' && value.includes('data:image/')) {
        try {
            return countBase64Bytes(JSON.parse(value));
        } catch {
            return { count: 0, bytes: 0 };
        }
    }
    if (typeof value === 'object') {
        return Object.values(value).reduce(
            (acc, item) => {
                const sub = countBase64Bytes(item);
                return { count: acc.count + sub.count, bytes: acc.bytes + sub.bytes };
            },
            { count: 0, bytes: 0 }
        );
    }
    return { count: 0, bytes: 0 };
};

const formatMB = (bytes) => `${(bytes / (1024 * 1024)).toFixed(2)} MB`;

const run = async () => {
    if (!process.env.MONGO_URI) {
        console.error('Missing MONGO_URI in .env');
        process.exit(1);
    }
    const cfg = getCloudinaryConfig();
    if (!isDryRun && !cfg) {
        console.error('Missing CLOUDINARY_CLOUD_NAME, CLOUDINARY_API_KEY, or CLOUDINARY_API_SECRET in .env');
        process.exit(1);
    }

    await mongoose.connect(process.env.MONGO_URI);
    const idDocs = await Order.find({}).select('_id orderId').lean();
    console.log(
        `Connected to MongoDB (${isDryRun ? 'DRY-RUN — no changes will be written' : 'LIVE MIGRATION'}). Found ${idDocs.length} order(s).`
    );

    const sharedCache = new Map();
    let scanned = 0;
    let affectedOrders = 0;
    let totalBase64Occurrences = 0;
    let totalBytesBefore = 0;
    let totalBytesSaved = 0;
    let updatedOrders = 0;
    let uploadedImages = 0;

    for (const meta of idDocs) {
        scanned += 1;
        const doc = await Order.findById(meta._id)
            .select('_id orderId images customFields')
            .lean();
        if (!doc) continue;

        const imgStats = countBase64Bytes(doc.images);
        const cfStats = countBase64Bytes(doc.customFields);
        const beforeBytes = imgStats.bytes + cfStats.bytes;
        const beforeCount = imgStats.count + cfStats.count;

        if (beforeCount === 0) continue;

        affectedOrders += 1;
        totalBase64Occurrences += beforeCount;
        totalBytesBefore += beforeBytes;

        if (isDryRun) {
            console.log(
                `[DRY-RUN] ${doc.orderId || doc._id}: ${beforeCount} base64 image occurrence(s), ~${formatMB(beforeBytes)}`
            );
            continue;
        }

        const { images, customFields, uploadedCount } = await uploadOrderImagesToCloudinary(
            doc.images,
            doc.customFields,
            'msj-crm/orders',
            sharedCache
        );
        const dedupedCustomFields = dedupeCustomFieldImages(images, customFields);
        const afterBytes =
            countBase64Bytes(images).bytes + countBase64Bytes(dedupedCustomFields).bytes;

        if (uploadedCount > 0 || afterBytes < beforeBytes) {
            await Order.updateOne(
                { _id: doc._id },
                { $set: { images, customFields: dedupedCustomFields } }
            );
            const saved = Math.max(0, beforeBytes - afterBytes);
            totalBytesSaved += saved;
            updatedOrders += 1;
            uploadedImages += uploadedCount;
            console.log(
                `[${scanned}/${idDocs.length}] Migrated ${doc.orderId || doc._id}: ${uploadedCount} uploaded, saved ~${formatMB(saved)}`
            );
        } else {
            console.warn(
                `[${scanned}/${idDocs.length}] Skipped ${doc.orderId || doc._id}: upload did not succeed, original data preserved`
            );
        }
    }

    if (isDryRun) {
        console.log(
            `Dry-run complete. Scanned: ${scanned}, Orders with base64: ${affectedOrders}, Base64 occurrences: ${totalBase64Occurrences}, Total base64 size: ~${formatMB(totalBytesBefore)}`
        );
    } else {
        console.log(
            `Done. Scanned: ${scanned}, Updated Orders: ${updatedOrders}, Uploaded Unique Images: ${uploadedImages}, Reclaimed Document Payload: ~${formatMB(totalBytesSaved)}`
        );
    }
    await mongoose.disconnect();
};

run().catch((err) => {
    console.error('Migration failed:', err);
    process.exit(1);
});
