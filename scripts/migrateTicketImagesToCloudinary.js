require('dotenv').config({ path: require('path').join(__dirname, '..', '.env') });

const mongoose = require('mongoose');
const Tickets = require('../src/models/ticketmodal');
const {
    getCloudinaryConfig,
    isBase64Image,
    uploadTicketImagesToCloudinary
} = require('../src/utils/cloudinaryUpload');

const isDryRun = process.argv.includes('--dry-run');

const countTicketBase64Bytes = (images) => {
    if (!Array.isArray(images)) return { count: 0, bytes: 0 };
    return images.reduce(
        (acc, item) => {
            if (!item) return acc;
            if (isBase64Image(item)) {
                return { count: acc.count + 1, bytes: acc.bytes + Buffer.byteLength(item, 'utf8') };
            }
            if (typeof item === 'object') {
                let c = 0;
                let b = 0;
                for (const k of ['preview', 'url', 'dataUrl', 'dataURL', 'src', 'image', 'base64']) {
                    if (isBase64Image(item[k])) {
                        c += 1;
                        b += Buffer.byteLength(item[k], 'utf8');
                    }
                }
                return { count: acc.count + c, bytes: acc.bytes + b };
            }
            return acc;
        },
        { count: 0, bytes: 0 }
    );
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
    const idDocs = await Tickets.find({}).select('_id ticketNumber').lean();
    console.log(
        `Connected to MongoDB (${isDryRun ? 'DRY-RUN — no changes will be written' : 'LIVE MIGRATION'}). Found ${idDocs.length} ticket(s).`
    );

    const sharedCache = new Map();
    let scanned = 0;
    let affectedTickets = 0;
    let totalOccurrences = 0;
    let totalBytesBefore = 0;
    let totalBytesSaved = 0;
    let updatedTickets = 0;
    let uploadedImages = 0;

    for (const meta of idDocs) {
        scanned += 1;
        const doc = await Tickets.findById(meta._id)
            .select('_id ticketNumber details.images')
            .lean();
        const rawImages = doc?.details?.images;
        const stats = countTicketBase64Bytes(rawImages);
        if (stats.count === 0) continue;

        affectedTickets += 1;
        totalOccurrences += stats.count;
        totalBytesBefore += stats.bytes;

        if (isDryRun) {
            console.log(
                `[DRY-RUN] ${doc.ticketNumber || doc._id}: ${stats.count} base64 image occurrence(s), ~${formatMB(stats.bytes)}`
            );
            continue;
        }

        const { images, uploadedCount } = await uploadTicketImagesToCloudinary(
            rawImages,
            'msj-crm/tickets',
            sharedCache
        );
        const afterBytes = countTicketBase64Bytes(images).bytes;

        if (uploadedCount > 0 && afterBytes < stats.bytes) {
            await Tickets.updateOne(
                { _id: doc._id },
                { $set: { 'details.images': images } }
            );
            const saved = Math.max(0, stats.bytes - afterBytes);
            totalBytesSaved += saved;
            updatedTickets += 1;
            uploadedImages += uploadedCount;
            console.log(
                `[${scanned}/${idDocs.length}] Migrated ${doc.ticketNumber || doc._id}: ${uploadedCount} uploaded, saved ~${formatMB(saved)}`
            );
        } else {
            console.warn(
                `[${scanned}/${idDocs.length}] Skipped ${doc.ticketNumber || doc._id}: upload did not succeed, original data preserved`
            );
        }
    }

    if (isDryRun) {
        console.log(
            `Dry-run complete. Scanned: ${scanned}, Tickets with base64: ${affectedTickets}, Base64 occurrences: ${totalOccurrences}, Total base64 size: ~${formatMB(totalBytesBefore)}`
        );
    } else {
        console.log(
            `Done. Scanned: ${scanned}, Updated Tickets: ${updatedTickets}, Uploaded Unique Images: ${uploadedImages}, Reclaimed Document Payload: ~${formatMB(totalBytesSaved)}`
        );
    }
    await mongoose.disconnect();
};

run().catch((err) => {
    console.error('Migration failed:', err);
    process.exit(1);
});
