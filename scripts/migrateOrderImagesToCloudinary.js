require('dotenv').config({ path: require('path').join(__dirname, '..', '.env') });

const mongoose = require('mongoose');
const Order = require('../src/models/orders');
const { getCloudinaryConfig, uploadOrderImagesToCloudinary } = require('../src/utils/cloudinaryUpload');

const run = async () => {
    const cfg = getCloudinaryConfig();
    if (!cfg) {
        console.error('Missing CLOUDINARY_CLOUD_NAME, CLOUDINARY_API_KEY, or CLOUDINARY_API_SECRET in .env');
        process.exit(1);
    }
    if (!process.env.MONGO_URI) {
        console.error('Missing MONGO_URI in .env');
        process.exit(1);
    }

    await mongoose.connect(process.env.MONGO_URI);
    const idDocs = await Order.find({}).select('_id orderId').lean();
    console.log(`Connected to MongoDB. Found ${idDocs.length} order(s). Scanning one by one...`);

    let scanned = 0;
    let updatedOrders = 0;
    let uploadedImages = 0;

    for (const meta of idDocs) {
        scanned += 1;
        const doc = await Order.findById(meta._id)
            .select('_id orderId images customFields')
            .lean();
        if (!doc) continue;

        const { images, customFields, uploadedCount } = await uploadOrderImagesToCloudinary(
            doc.images,
            doc.customFields,
            'msj-crm/orders'
        );

        if (uploadedCount > 0) {
            await Order.updateOne(
                { _id: doc._id },
                { $set: { images, customFields } }
            );
            updatedOrders += 1;
            uploadedImages += uploadedCount;
            console.log(`[${scanned}/${idDocs.length}] Migrated ${doc.orderId || doc._id}: ${uploadedCount} image(s) -> Cloudinary`);
        } else {
            console.log(`[${scanned}/${idDocs.length}] ${doc.orderId || doc._id}: no base64 images`);
        }
    }

    console.log(`Done. Scanned: ${scanned}, Updated Orders: ${updatedOrders}, Uploaded Images: ${uploadedImages}`);
    await mongoose.disconnect();
};

run().catch((err) => {
    console.error('Migration failed:', err);
    process.exit(1);
});
