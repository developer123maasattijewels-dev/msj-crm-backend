const mongoose = require('mongoose');
const XLSX = require('xlsx');
const ExcelJS = require('exceljs');
const fs = require('fs');
const path = require('path');
const Order = require('../models/orders');
const OrderForm = require('../models/orderForm');
const Categories = require('../models/categories');
const Users = require('../models/usermodel');
const Access = require('../models/Access');
const {
    notifyOrderCreated,
    notifyInventoryVerified,
    notifyJobCardCreated
} = require('../comman/notificationService');
const {
    uploadOrderImagesToCloudinary,
    dedupeCustomFieldImages,
    stripBase64ImagesDeep,
    isBase64Image
} = require('../utils/cloudinaryUpload');

const normalizeStr = (val = '') => String(val || '').trim().toLowerCase();

const getCustomFieldValueByAliases = (customFields = {}, aliases = []) => {
    if (!customFields || typeof customFields !== 'object') return '';
    const normAliases = aliases.map(a => normalizeStr(a).replace(/[^a-z0-9]/g, ''));
    for (const [key, val] of Object.entries(customFields)) {
        if (val === undefined || val === null || String(val).trim() === '') continue;
        const kNorm = normalizeStr(key).replace(/[^a-z0-9]/g, '');
        if (normAliases.includes(kNorm)) {
            return String(val).trim();
        }
    }
    return '';
};

const extractJobCardInfo = (order) => {
    if (!order) return { jobCardNo: '', jobCardDate: '' };
    const cf = order.customFields || {};
    const jobCardNo =
        String(order.jobCardNo || '').trim() ||
        getCustomFieldValueByAliases(cf, [
            'job card no',
            'job card number',
            'jobcard no',
            'jobcard number',
            'job card',
            'jobcard'
        ]);
    const jobCardDate =
        String(order.jobCardDate || '').trim() ||
        getCustomFieldValueByAliases(cf, [
            'job card date',
            'jobcard date',
            'job card created date'
        ]);
    return { jobCardNo, jobCardDate };
};

const resolveWorkflowStage = (order) => {
    if (!order) return 'pending_inventory';
    const { jobCardNo } = extractJobCardInfo(order);
    if (order.workflowStage === 'completed' || Boolean(jobCardNo)) {
        return 'completed';
    }
    if (order.workflowStage === 'pending_jobcard' || Boolean(order.inventoryDetails?.submittedToPC)) {
        return 'pending_jobcard';
    }
    return 'pending_inventory';
};

const isJobCardDepartment = (dept = '') => {
    const d = normalizeStr(dept);
    const jcTokens = ['pc', 'production', 'casting', 'workshop', 'manufacturing', 'job card', 'jobcard'];
    return jcTokens.some(t => d === t || d.split(/\s+/).includes(t) || d.includes('job card') || d.includes('jobcard'));
};

const isInventoryDepartment = (dept = '') => {
    const d = normalizeStr(dept);
    const invTokens = ['inventory', 'stores', 'store', 'bullion', 'vault', 'stock'];
    return invTokens.some(t => d.includes(t));
};

const isCrmDepartment = (dept = '') => {
    const d = normalizeStr(dept);
    const crmTokens = ['crm', 'sales', 'telecaller', 'telecalling', 'client relation', 'customer relation'];
    return crmTokens.some(t => d === t || d.split(/\s+/).includes(t) || d.includes('crm'));
};

const isInventoryUser = (user, accessRecords = []) => {
    const dept = normalizeStr(user?.department);
    if (isInventoryDepartment(dept)) return true;
    if (isJobCardDepartment(dept) || isCrmDepartment(dept)) return false;
    return accessRecords.some(
        r => ['order-inventory', 'inventory'].includes(r.resourceKey) &&
            r.permissions?.some(p => ['edit', 'approve'].includes(p))
    );
};

const isJobCardUser = (user, accessRecords = []) => {
    const dept = normalizeStr(user?.department);
    if (isJobCardDepartment(dept)) return true;
    if (isInventoryDepartment(dept) || isCrmDepartment(dept)) return false;
    return accessRecords.some(
        r => r.resourceKey === 'orders' && r.permissions?.includes('approve')
    );
};

const hasAllOrdersAccess = (accessRecords = []) =>
    accessRecords.some(
        r => r.resourceKey === 'orders-all' && r.permissions?.includes('view')
    );

const canUserViewOrder = (order, user, accessRecords = []) => {
    if (!order || !user) return false;
    if (normalizeStr(user.role) === 'admin') return true;
    if (hasAllOrdersAccess(accessRecords)) return true;

    if (order.createdBy && String(order.createdBy) === String(user._id)) {
        return true;
    }

    if (order.crmEmail && user.email && normalizeStr(order.crmEmail) === normalizeStr(user.email)) {
        return true;
    }

    const userDesig = normalizeStr(user.designation);
    const invCat = normalizeStr(order.inventoryCategory);
    const jcCat = normalizeStr(order.jobCardCategory);
    const isInv = isInventoryUser(user, accessRecords);
    const isJC = isJobCardUser(user, accessRecords);

    if (!isInv && !isJC) return false;

    const stage = resolveWorkflowStage(order);
    if (stage === 'completed') return true;

    if (stage === 'pending_inventory') {
        if (!isInv) return false;
        if (invCat && invCat !== 'all' && invCat !== 'any') {
            return userDesig === invCat;
        }
        return true;
    }

    if (stage === 'pending_jobcard') {
        if (isJC) {
            if (!jcCat || jcCat === 'all' || jcCat === 'any' || userDesig === jcCat) {
                return true;
            }
        }
        if (isInv) {
            if (!invCat || invCat === 'all' || invCat === 'any' || userDesig === invCat) {
                return true;
            }
        }
        return false;
    }

    return false;
};

const getWorkflowOptions = async (req, res) => {
    try {
        const [categories, users] = await Promise.all([
            Categories.find({ isActive: { $ne: false } }).lean(),
            Users.find({}).select('_id name email department designation role').lean()
        ]);

        const invSet = new Set();
        const jcSet = new Set();

        categories.forEach(cat => {
            const name = normalizeStr(cat.name);
            const subs = Array.isArray(cat.subCategories) ? cat.subCategories : [];
            if (name.includes('inventory') || name.includes('store')) {
                subs.forEach(s => s && invSet.add(String(s).trim()));
            }
            if (name === 'pc' || name.includes('production') || name.includes('job card')) {
                subs.forEach(s => s && jcSet.add(String(s).trim()));
            }
        });

        const crmUsers = [];
        users.forEach(u => {
            const dept = normalizeStr(u.department);
            if ((dept.includes('inventory') || dept.includes('store')) && u.designation) {
                invSet.add(String(u.designation).trim());
            }
            if ((dept === 'pc' || dept.includes('production') || dept.includes('job card')) && u.designation) {
                jcSet.add(String(u.designation).trim());
            }
            if (u.email) {
                crmUsers.push({
                    _id: u._id,
                    name: u.name || '',
                    email: u.email || '',
                    department: u.department || '',
                    designation: u.designation || ''
                });
            }
        });

        return res.status(200).json({
            success: true,
            data: {
                inventoryCategories: Array.from(invSet).filter(Boolean).sort((a, b) => a.localeCompare(b)),
                jobCardCategories: Array.from(jcSet).filter(Boolean).sort((a, b) => a.localeCompare(b)),
                crmUsers
            }
        });
    } catch (error) {
        console.error('Get Workflow Options Error:', error);
        return res.status(500).json({
            success: false,
            message: 'Failed to load workflow options',
            error: error.message
        });
    }
};

const getOrderQuery = (id) => {
    if (!id) return null;
    if (mongoose.Types.ObjectId.isValid(id)) {
        return { $or: [{ _id: id }, { orderId: id }] };
    }
    return { orderId: id };
};

const ACTIVE_FILTER = { isDeleted: { $ne: true } };
const DELETED_FILTER = { isDeleted: true };

const mergeQuery = (query, extra) => {
    if (!query || (typeof query === 'object' && Object.keys(query).length === 0)) {
        return extra;
    }
    return { $and: [query, extra] };
};

const activeOrderQuery = (id) => {
    const query = getOrderQuery(id);
    if (!query) return null;
    return mergeQuery(query, ACTIVE_FILTER);
};
const deletedOrderQuery = (id) => {
    const query = getOrderQuery(id);
    if (!query) return null;
    return mergeQuery(query, DELETED_FILTER);
};

const getActorUserId = (req) => req.authUser?._id || req.headers['x-user-id'] || null;

const isEntryDateLabel = (label = '') =>
    String(label || '').trim().toLowerCase().replace(/[^a-z0-9]/g, '') === 'entrydate';

const stripEntryDateFields = (fields = []) =>
    Array.isArray(fields) ? fields.filter(f => !isEntryDateLabel(f?.label)) : [];

const formatSequentialOrderId = (num) => `Ord-${String(Math.max(1, num)).padStart(3, '0')}`;

const getHighestSequentialOrderNumber = async () => {
    const existing = await Order.find({ orderId: /^Ord-\d{1,6}$/i }).select('orderId').lean();
    let maxNum = 0;
    for (const row of existing) {
        const match = String(row.orderId || '').match(/^Ord-(\d{1,6})$/i);
        if (match) {
            const parsed = Number.parseInt(match[1], 10);
            if (Number.isFinite(parsed) && parsed > maxNum) {
                maxNum = parsed;
            }
        }
    }
    return maxNum;
};

const generateNextOrderId = async (offset = 0) => {
    const maxNum = await getHighestSequentialOrderNumber();
    return formatSequentialOrderId(maxNum + 1 + offset);
};

const getNextOrderId = async (req, res) => {
    try {
        const orderId = await generateNextOrderId();
        return res.status(200).json({ success: true, orderId });
    } catch (error) {
        return res.status(500).json({
            success: false,
            message: 'Failed to generate next order ID',
            error: error.message
        });
    }
};

// ── ORDER FORM TEMPLATES CRUD ──────────────────────────────────────────────

// CREATE ORDER FORM TEMPLATE
const createOrderForm = async (req, res) => {
    try {
        const { name, description = '', fields = [], createdBy } = req.body;

        if (!name || !name.trim()) {
            return res.status(400).json({
                success: false,
                message: 'Form name is required'
            });
        }

        const sanitizedFields = stripEntryDateFields(fields);

        if (sanitizedFields.length === 0) {
            return res.status(400).json({
                success: false,
                message: 'Please add at least one field to the form'
            });
        }

        const orderForm = await OrderForm.create({
            name: name.trim(),
            description: description ? description.trim() : '',
            fields: sanitizedFields,
            createdBy: createdBy || null
        });

        res.status(201).json({
            success: true,
            message: 'Order form created successfully',
            data: orderForm
        });
    } catch (error) {
        console.error('Create Order Form Error:', error);
        res.status(500).json({
            success: false,
            message: 'Failed to create order form',
            error: error.message
        });
    }
};

// GET ALL ORDER FORMS

// GET ALL ORDER FORMS
const getOrderForms = async (req, res) => {
    try {
        const forms = await OrderForm.find(ACTIVE_FILTER).sort({ createdAt: -1 }).lean();
        const sanitized = forms.map(form => ({
            ...form,
            fields: stripEntryDateFields(form.fields)
        }));

        return res.status(200).json({
            success: true,
            data: sanitized
        });

    } catch (error) {
        console.error('Get Order Forms Error:', error);

        return res.status(500).json({
            success: false,
            message: 'Failed to fetch order forms',
            error: error.message
        });
    }
};


// GET SINGLE ORDER FORM
const getOrderFormById = async (req, res) => {
    try {
        const form = await OrderForm.findOne({ _id: req.params.id, ...ACTIVE_FILTER });
        if (!form) {
            return res.status(404).json({
                success: false,
                message: 'Order form not found'
            });
        }

        res.status(200).json({
            success: true,
            data: form
        });
    } catch (error) {
        res.status(500).json({
            success: false,
            message: 'Failed to fetch order form',
            error: error.message
        });
    }
};

// UPDATE ORDER FORM
const updateOrderForm = async (req, res) => {
    try {
        const updatePayload = { ...req.body };
        if (Array.isArray(updatePayload.fields)) {
            updatePayload.fields = stripEntryDateFields(updatePayload.fields);
        }
        const form = await OrderForm.findOneAndUpdate(
            { _id: req.params.id, ...ACTIVE_FILTER },
            updatePayload,
            { new: true, runValidators: true }
        );

        if (!form) {
            return res.status(404).json({
                success: false,
                message: 'Order form not found'
            });
        }

        res.status(200).json({
            success: true,
            message: 'Order form updated successfully',
            data: form
        });
    } catch (error) {
        res.status(500).json({
            success: false,
            message: 'Failed to update order form',
            error: error.message
        });
    }
};

// DELETE A FIELD FROM AN ORDER FORM TEMPLATE
const deleteOrderFormField = async (req, res) => {
    try {
        const form = await OrderForm.findOne({ _id: req.params.id, ...ACTIVE_FILTER });
        if (!form) {
            return res.status(404).json({
                success: false,
                message: 'Order form not found'
            });
        }

        const currentFields = form.fields || [];
        const updatedFields = currentFields.filter(
            field => String(field.id) !== String(req.params.fieldId)
        );
        if (updatedFields.length === currentFields.length) {
            return res.status(404).json({
                success: false,
                message: 'Order form field not found'
            });
        }

        form.fields = updatedFields;
        await form.save();

        return res.status(200).json({
            success: true,
            message: 'Order form field deleted successfully',
            data: form
        });
    } catch (error) {
        console.error('Delete Order Form Field Error:', error);
        return res.status(500).json({
            success: false,
            message: 'Failed to delete order form field',
            error: error.message
        });
    }
};

// DELETE ORDER FORM (soft-delete → Ex Orders)
const deleteOrderForm = async (req, res) => {
    try {
        const form = await OrderForm.findOneAndUpdate(
            { _id: req.params.id, ...ACTIVE_FILTER },
            {
                isDeleted: true,
                deletedAt: new Date(),
                deletedBy: getActorUserId(req)
            },
            { new: true }
        );

        if (!form) {
            return res.status(404).json({
                success: false,
                message: 'Order form not found'
            });
        }

        res.status(200).json({
            success: true,
            message: 'Order form moved to Ex Orders'
        });
    } catch (error) {
        res.status(500).json({
            success: false,
            message: 'Failed to delete order form',
            error: error.message
        });
    }
};

const getDeletedOrderForms = async (req, res) => {
    try {
        const forms = await OrderForm.find(DELETED_FILTER).sort({ deletedAt: -1, createdAt: -1 });
        const sanitized = forms.map(form => {
            const obj = form.toObject();
            obj.fields = stripEntryDateFields(obj.fields);
            return obj;
        });

        return res.status(200).json({
            success: true,
            data: sanitized
        });
    } catch (error) {
        console.error('Get Deleted Order Forms Error:', error);
        return res.status(500).json({
            success: false,
            message: 'Failed to fetch deleted order forms',
            error: error.message
        });
    }
};

const restoreOrderForm = async (req, res) => {
    try {
        const form = await OrderForm.findOneAndUpdate(
            { _id: req.params.id, ...DELETED_FILTER },
            {
                isDeleted: false,
                deletedAt: null,
                deletedBy: null
            },
            { new: true }
        );

        if (!form) {
            return res.status(404).json({
                success: false,
                message: 'Deleted order form not found'
            });
        }

        return res.status(200).json({
            success: true,
            message: 'Order form retrieved successfully',
            data: form
        });
    } catch (error) {
        console.error('Restore Order Form Error:', error);
        return res.status(500).json({
            success: false,
            message: 'Failed to retrieve order form',
            error: error.message
        });
    }
};

const permanentDeleteOrderForm = async (req, res) => {
    try {
        const form = await OrderForm.findOneAndDelete({ _id: req.params.id, ...DELETED_FILTER });
        if (!form) {
            return res.status(404).json({
                success: false,
                message: 'Deleted order form not found'
            });
        }
        return res.status(200).json({
            success: true,
            message: 'Order form permanently deleted'
        });
    } catch (error) {
        console.error('Permanent Delete Order Form Error:', error);
        return res.status(500).json({
            success: false,
            message: 'Failed to permanently delete order form',
            error: error.message
        });
    }
};

// ── ORDERS CRUD ────────────────────────────────────────────────────────────

// CREATE ORDER
const createOrder = async (req, res) => {
    try {
        const {
            formId,
            formType,
            customer,
            product,
            phone,
            amount,
            date,
            customFieldDefinitions = [],
            customFields = {},
            status,
            payment,
            hasReceipt,
            generateReceipt,
            receiptNo,
            images = [],
            createdBy,
            inventoryCategory,
            jobCardCategory,
            crmName,
            crmEmail
        } = req.body;

        let isReceipt = Boolean(
            hasReceipt === true ||
            hasReceipt === 'yes' ||
            generateReceipt === true ||
            generateReceipt === 'yes'
        );

        if (!isReceipt && customFields && typeof customFields === 'object') {
            for (const [key, val] of Object.entries(customFields)) {
                if (val === undefined || val === null || val === '') continue;
                const kLower = key.toLowerCase();
                if (kLower.includes('receipt') || kLower.includes('recipt')) {
                    const vLower = String(val).trim().toLowerCase();
                    if (vLower === 'yes' || vLower === 'true' || vLower === '1' || vLower === 'generate') {
                        isReceipt = true;
                        break;
                    }
                }
            }
        }

        const assignedReceiptNo = receiptNo || (isReceipt ? `RCP-${Date.now().toString().slice(-6)}` : '');
        const cleanFieldDefinitions = stripEntryDateFields(customFieldDefinitions);
        const cleanCustomFields = { ...(customFields || {}) };
        Object.keys(cleanCustomFields).forEach((k) => {
            if (isEntryDateLabel(k)) {
                delete cleanCustomFields[k];
            }
        });

        // Ensure key values are extracted from customFields if not provided at root
        let custName = customer || '';
        let prodName = product || '';
        let ph = phone || '';
        let amt = Number(amount) || 0;
        let resolvedCrmName = String(crmName || '').trim() || getCustomFieldValueByAliases(cleanCustomFields, ['crm name', 'crm', 'sales rep', 'sales person', 'agent']);
        let resolvedCrmEmail = String(crmEmail || '').trim().toLowerCase() || getCustomFieldValueByAliases(cleanCustomFields, ['crm email', 'crm mail', 'agent email', 'sales email', 'email']).toLowerCase();
        const resolvedInventoryCategory = String(inventoryCategory || '').trim() || getCustomFieldValueByAliases(cleanCustomFields, ['inventory category', 'inventory dept category', 'inventory']);
        const resolvedJobCardCategory = String(jobCardCategory || '').trim() || getCustomFieldValueByAliases(cleanCustomFields, ['job card category', 'jobcard category', 'pc category', 'production category']);
        const resolvedCreatorId = req.authUser?._id || createdBy || req.headers['x-user-id'] || null;

        if (!custName || !prodName || !amt) {
            for (const [key, val] of Object.entries(cleanCustomFields)) {
                if (val === undefined || val === null || val === '') continue;
                const kLower = key.toLowerCase();
                if (!custName && (kLower.includes('customer') || kLower.includes('client') || kLower === 'name')) {
                    custName = String(val);
                }
                if (!prodName && (kLower.includes('product') || kLower.includes('item') || kLower.includes('article'))) {
                    prodName = String(val);
                }
                if (!ph && (kLower.includes('phone') || kLower.includes('mobile') || kLower.includes('contact'))) {
                    ph = String(val);
                }
                if (!amt && (kLower.includes('amount') || kLower.includes('total') || kLower.includes('price'))) {
                    amt = Number(String(val).replace(/[^\d.-]/g, '')) || 0;
                }
            }
        }

        let orderImages = [];
        if (Array.isArray(images) && images.length > 0) {
            orderImages = images;
        } else if (typeof images === 'string' && images.trim()) {
            orderImages = [images.trim()];
        } else if (Array.isArray(cleanCustomFields?.images) && cleanCustomFields.images.length > 0) {
            orderImages = cleanCustomFields.images;
        } else if (typeof cleanCustomFields?.image === 'string' && cleanCustomFields.image.trim()) {
            orderImages = [cleanCustomFields.image.trim()];
        }

        if (orderImages.length === 0 && cleanCustomFields && typeof cleanCustomFields === 'object') {
            for (const [k, v] of Object.entries(cleanCustomFields)) {
                if (!v) continue;
                const kLower = k.toLowerCase();
                if (kLower.includes('image') || kLower.includes('photo') || kLower.includes('design') || kLower.includes('pic') || kLower.includes('cad')) {
                    if (Array.isArray(v)) {
                        orderImages.push(...v.filter(Boolean));
                    } else if (typeof v === 'string' && v.trim()) {
                        orderImages.push(v.trim());
                    }
                }
            }
        }

        // Avoid storing the same image array twice in customFields and the
        // dedicated order.images field. Keep dynamic form values under their
        // field ID and label unchanged for backward compatibility.
        if (
            Array.isArray(cleanCustomFields?.images) &&
            orderImages.length > 0 &&
            JSON.stringify(cleanCustomFields.images) === JSON.stringify(orderImages)
        ) {
            delete cleanCustomFields.images;
        }

        // Upload any base64 images to Cloudinary so MongoDB only stores lightweight HTTPS URLs
        const cloudResult = await uploadOrderImagesToCloudinary(orderImages, cleanCustomFields, 'msj-crm/orders');
        orderImages = Array.isArray(cloudResult.images) ? cloudResult.images : orderImages;
        const uploadedCustomFields = dedupeCustomFieldImages(
            orderImages,
            cloudResult.customFields || cleanCustomFields
        );
        Object.keys(cleanCustomFields).forEach((k) => delete cleanCustomFields[k]);
        Object.assign(cleanCustomFields, uploadedCustomFields);

        let order = null;
        let lastDuplicateErr = null;
        for (let attempt = 0; attempt < 5; attempt++) {
            const orderId = await generateNextOrderId(attempt);
            const orderCustomFields = { ...cleanCustomFields };
            // Sync any Order ID custom field with the sequential Order ID
            for (const f of cleanFieldDefinitions) {
                if (String(f?.label || '').trim().toLowerCase().replace(/[^a-z0-9]/g, '') === 'orderid') {
                    orderCustomFields[f.id] = orderId;
                    orderCustomFields[f.label] = orderId;
                }
            }
            if (Object.prototype.hasOwnProperty.call(orderCustomFields, 'Order ID')) {
                orderCustomFields['Order ID'] = orderId;
            }

            try {
                order = await Order.create({
                    orderId,
                    formId: formId || null,
                    formType: formType || '',
                    customer: custName,
                    product: prodName,
                    phone: ph,
                    amount: amt,
                    date: date || new Date().toISOString().split('T')[0],
                    customFieldDefinitions: cleanFieldDefinitions,
                    customFields: orderCustomFields,
                    images: orderImages,
                    status: status || 'Processing',
                    inventoryStatus: 'Pending Verification',
                    inventoryDetails: {
                        orderNumber: orderId,
                        clientName: custName,
                        clientCode: orderCustomFields?.['Client Code'] || orderCustomFields?.['client code'] || orderCustomFields?.clientCode || '',
                        skuCode: orderCustomFields?.['SKU Code'] || orderCustomFields?.['sku code'] || orderCustomFields?.sku || '',
                        productName: prodName,
                        requiredQuantity: orderCustomFields?.['Quantity'] || orderCustomFields?.['quantity'] || orderCustomFields?.qty || '1',
                        goldWeight: orderCustomFields?.['Gold Weight'] || orderCustomFields?.['gross weight'] || orderCustomFields?.weight || '',
                        diamondDetails: orderCustomFields?.['Diamond Details'] || orderCustomFields?.['diamond quality'] || '',
                        status: 'Pending Verification',
                        remarks: '',
                        submittedToPC: false
                    },
                    payment: payment || 'Pending',
                    workflowStage: 'pending_inventory',
                    inventoryCategory: resolvedInventoryCategory,
                    jobCardCategory: resolvedJobCardCategory,
                    crmName: resolvedCrmName,
                    crmEmail: resolvedCrmEmail,
                    hasReceipt: isReceipt,
                    receiptNo: assignedReceiptNo,
                    receiptDate: isReceipt ? new Date() : null,
                    createdBy: resolvedCreatorId
                });
                break;
            } catch (createErr) {
                if (createErr?.code === 11000 && attempt < 4) {
                    lastDuplicateErr = createErr;
                    continue;
                }
                throw createErr;
            }
        }
        if (!order && lastDuplicateErr) {
            throw lastDuplicateErr;
        }

        // Trigger notification to Inventory Department & Assigned CRM
        notifyOrderCreated({
            order,
            senderUserId: resolvedCreatorId
        }).catch(err => console.error('[Orders] Error notifying inventory department:', err));

        res.status(201).json({
            success: true,
            message: 'Order created successfully',
            data: order
        });

    } catch (error) {
        console.error('Create Order Error:', error);
        res.status(500).json({
            success: false,
            message: 'Failed to create order',
            error: error.message
        });
    }
};

// GET ALL ORDERS
// const getOrders = async (req, res) => {
//     try {
//         const allOrders = await Order.find(ACTIVE_FILTER).sort({ createdAt: -1 });
//         const user = req.authUser;
//         let visibleOrders = allOrders;

//         if (user && normalizeStr(user.role) !== 'admin') {
//             const accessRecords = await Access.find({ userId: user._id })
//                 .select('resourceKey permissions')
//                 .lean();
//             visibleOrders = allOrders.filter(o => canUserViewOrder(o, user, accessRecords));
//         }

//         const enriched = visibleOrders.map(o => {
//             const obj = typeof o.toObject === 'function' ? o.toObject() : { ...o };
//             obj.workflowStage = resolveWorkflowStage(obj);
//             return obj;
//         });

//         res.status(200).json({
//             success: true,
//             data: enriched
//         });

//     } catch (error) {
//         res.status(500).json({
//             success: false,
//             message: 'Failed to fetch orders',
//             error: error.message
//         });
//     }
// };

const escapeRegex = (str = '') => String(str).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

const buildCategoryMatch = (field, userDesig) => {
    const allowed = [
        { [field]: { $exists: false } },
        { [field]: null },
        { [field]: '' },
        { [field]: /^(all|any)$/i }
    ];
    if (userDesig) {
        allowed.push({ [field]: new RegExp(`^${escapeRegex(userDesig)}$`, 'i') });
    }
    return { $or: allowed };
};

const buildOrderVisibilityQuery = (user, accessRecords = []) => {
    if (!user || !user._id) {
        return { _id: null };
    }
    if (normalizeStr(user.role) === 'admin') {
        return {};
    }
    if (hasAllOrdersAccess(accessRecords)) {
        return {};
    }

    const orConditions = [
        { createdBy: user._id }
    ];

    const userEmail = normalizeStr(user.email);
    if (userEmail) {
        orConditions.push({
            crmEmail: new RegExp(`^${escapeRegex(userEmail)}$`, 'i')
        });
    }

    const userDesig = normalizeStr(user.designation);
    const isInv = isInventoryUser(user, accessRecords);
    const isJC = isJobCardUser(user, accessRecords);

    if (isInv || isJC) {
        orConditions.push(
            { workflowStage: 'completed' },
            { jobCardNo: { $exists: true, $nin: ['', null] } }
        );
    }

    if (isInv) {
        orConditions.push(buildCategoryMatch('inventoryCategory', userDesig));
    }

    if (isJC) {
        orConditions.push({
            $and: [
                {
                    $or: [
                        { workflowStage: 'pending_jobcard' },
                        { 'inventoryDetails.submittedToPC': true }
                    ]
                },
                buildCategoryMatch('jobCardCategory', userDesig)
            ]
        });
    }

    return { $or: orConditions };
};

const getOrders = async (req, res) => {
    try {
        const user = req.authUser;
        if (!user || !user._id) {
            return res.status(401).json({
                success: false,
                message: 'Authentication required'
            });
        }

        // 1. Pagination
        const page = Math.max(
            1,
            parseInt(req.query.page, 10) || 1
        );

        const limit = Math.min(
            200,
            Math.max(1, parseInt(req.query.limit, 10) || 25)
        );

        const skip = (page - 1) * limit;
        const isAdmin = normalizeStr(user.role) === 'admin';

        // 2. Load access permissions first so filtering happens in MongoDB before pagination
        let accessRecords = [];
        if (!isAdmin) {
            accessRecords = await Access.find({ userId: user._id })
                .select('resourceKey permissions')
                .lean();
        }

        const visibilityQuery = buildOrderVisibilityQuery(user, accessRecords);
        const baseVisibilityQuery = mergeQuery(ACTIVE_FILTER, visibilityQuery);

        // 3. Build filter conditions
        const filterConditions = [];

        // Search filter
        const search = String(req.query.search || '').trim();
        if (search) {
            const searchRegex = new RegExp(escapeRegex(search), 'i');
            filterConditions.push({
                $or: [
                    { orderId: searchRegex },
                    { customer: searchRegex },
                    { product: searchRegex },
                    { phone: searchRegex },
                    { crmName: searchRegex },
                    { crmEmail: searchRegex },
                    { jobCardNo: searchRegex },
                    { 'inventoryDetails.skuCode': searchRegex },
                    { 'customFields.SKU Code': searchRegex },
                    { 'customFields.sku code': searchRegex },
                    { 'customFields.skuCode': searchRegex },
                    { 'customFields.SKU': searchRegex },
                    { 'customFields.sku': searchRegex },
                    { 'customFields.Item Code': searchRegex },
                    { 'customFields.itemCode': searchRegex },
                    { 'customFields.Client Code': searchRegex },
                    { 'customFields.clientCode': searchRegex },
                    { 'customFields.Customer Name': searchRegex },
                    { 'customFields.Product Name': searchRegex },
                    { 'customFields.Job Card No': searchRegex }
                ]
            });
        }

        // Status filter (supports 'all', 'receipt', and case-insensitive order statuses)
        const statusParam = String(req.query.status || '').trim();
        if (statusParam && statusParam.toLowerCase() !== 'all') {
            if (statusParam.toLowerCase() === 'receipt') {
                filterConditions.push({
                    $or: [
                        { hasReceipt: true },
                        { receipt: true },
                        { generateReceipt: true },
                        { receiptNo: { $exists: true, $nin: ['', null] } }
                    ]
                });
            } else {
                filterConditions.push({
                    status: new RegExp(`^${escapeRegex(statusParam)}$`, 'i')
                });
            }
        }

        // Payment filter
        const paymentParam = String(req.query.payment || '').trim();
        if (paymentParam && paymentParam.toLowerCase() !== 'all') {
            filterConditions.push({
                payment: new RegExp(`^${escapeRegex(paymentParam)}$`, 'i')
            });
        }

        // Job card filter
        const jobCardParam = String(req.query.jobCard || '').trim();
        if (jobCardParam === '__blank__') {
            filterConditions.push({
                $and: [
                    { $or: [{ jobCardNo: { $exists: false } }, { jobCardNo: null }, { jobCardNo: '' }] },
                    { $or: [{ 'customFields.Job Card No': { $exists: false } }, { 'customFields.Job Card No': null }, { 'customFields.Job Card No': '' }] },
                    { $or: [{ 'customFields.Job Card Number': { $exists: false } }, { 'customFields.Job Card Number': null }, { 'customFields.Job Card Number': '' }] },
                    { $or: [{ 'customFields.jobCardNo': { $exists: false } }, { 'customFields.jobCardNo': null }, { 'customFields.jobCardNo': '' }] }
                ]
            });
        } else if (jobCardParam) {
            const jcRegex = new RegExp(escapeRegex(jobCardParam), 'i');
            filterConditions.push({
                $or: [
                    { jobCardNo: jcRegex },
                    { 'customFields.Job Card No': jcRegex },
                    { 'customFields.Job Card Number': jcRegex },
                    { 'customFields.jobCardNo': jcRegex }
                ]
            });
        }

        // Client code filter
        const clientCodeParam = String(req.query.clientCode || '').trim();
        if (clientCodeParam) {
            const ccRegex = new RegExp(escapeRegex(clientCodeParam), 'i');
            filterConditions.push({
                $or: [
                    { clientCode: ccRegex },
                    { 'customFields.Client Code': ccRegex },
                    { 'customFields.clientCode': ccRegex },
                    { 'customFields.Customer Code': ccRegex },
                    { 'customFields.Party Code': ccRegex }
                ]
            });
        }

        // Date filter
        if (req.query.startDate || req.query.endDate) {
            const createdAtFilter = {};

            if (req.query.startDate) {
                const startDate = new Date(req.query.startDate);
                if (Number.isNaN(startDate.getTime())) {
                    return res.status(400).json({
                        success: false,
                        message: 'Invalid start date'
                    });
                }
                createdAtFilter.$gte = startDate;
            }

            if (req.query.endDate) {
                const endDate = new Date(req.query.endDate);
                if (Number.isNaN(endDate.getTime())) {
                    return res.status(400).json({
                        success: false,
                        message: 'Invalid end date'
                    });
                }
                endDate.setHours(23, 59, 59, 999);
                createdAtFilter.$lte = endDate;
            }

            filterConditions.push({ createdAt: createdAtFilter });
        }

        const finalQuery = filterConditions.length > 0
            ? mergeQuery(baseVisibilityQuery, { $and: filterConditions })
            : baseVisibilityQuery;

        // 4. Sort order
        const sortBy = String(req.query.sortBy || 'newest').trim().toLowerCase();
        let sortSpec = { createdAt: -1, _id: -1 };
        if (sortBy === 'oldest') {
            sortSpec = { createdAt: 1, _id: 1 };
        } else if (sortBy === 'amount_high') {
            sortSpec = { amount: -1, createdAt: -1, _id: -1 };
        } else if (sortBy === 'amount_low') {
            sortSpec = { amount: 1, createdAt: -1, _id: -1 };
        }

        // 5. Fetch paginated orders (with customFields stripped of any legacy base64), exact total, and summary counts in parallel
        const skipSummary = String(req.query.skipSummary || '') === '1';
        const stripBase64FromCustomFields = (cf) => {
            if (!cf || typeof cf !== 'object') return cf;
            return stripBase64ImagesDeep(cf) || {};
        };

        const [orders, total, summaryAgg] = await Promise.all([
            Order.find(finalQuery)
                .select('-customFieldDefinitions')
                .sort(sortSpec)
                .skip(skip)
                .limit(limit)
                .lean(),

            Order.countDocuments(finalQuery),

            skipSummary
                ? Promise.resolve(null)
                : Order.aggregate([
                { $match: baseVisibilityQuery },
                {
                    $group: {
                        _id: null,
                        all: { $sum: 1 },
                        processing: {
                            $sum: {
                                $cond: [{ $eq: [{ $toLower: { $ifNull: ['$status', ''] } }, 'processing'] }, 1, 0]
                            }
                        },
                        packed: {
                            $sum: {
                                $cond: [{ $eq: [{ $toLower: { $ifNull: ['$status', ''] } }, 'packed'] }, 1, 0]
                            }
                        },
                        shipped: {
                            $sum: {
                                $cond: [{ $eq: [{ $toLower: { $ifNull: ['$status', ''] } }, 'shipped'] }, 1, 0]
                            }
                        },
                        delivered: {
                            $sum: {
                                $cond: [{ $eq: [{ $toLower: { $ifNull: ['$status', ''] } }, 'delivered'] }, 1, 0]
                            }
                        },
                        cancelled: {
                            $sum: {
                                $cond: [{ $eq: [{ $toLower: { $ifNull: ['$status', ''] } }, 'cancelled'] }, 1, 0]
                            }
                        },
                        receipt: {
                            $sum: {
                                $cond: [
                                    {
                                        $or: [
                                            { $eq: ['$hasReceipt', true] },
                                            { $ne: [{ $ifNull: ['$receiptNo', ''] }, ''] }
                                        ]
                                    },
                                    1,
                                    0
                                ]
                            }
                        },
                        paidRevenue: {
                            $sum: {
                                $cond: [
                                    { $eq: [{ $toLower: { $ifNull: ['$payment', ''] } }, 'paid'] },
                                    { $ifNull: ['$amount', 0] },
                                    0
                                ]
                            }
                        },
                        jobCardNumbers: {
                            $addToSet: {
                                $let: {
                                    vars: {
                                        jc1: { $trim: { input: { $toString: { $ifNull: ['$jobCardNo', ''] } } } },
                                        jc2: { $trim: { input: { $toString: { $ifNull: ['$customFields.Job Card No', ''] } } } },
                                        jc3: { $trim: { input: { $toString: { $ifNull: ['$customFields.Job Card Number', ''] } } } },
                                        jc4: { $trim: { input: { $toString: { $ifNull: ['$customFields.jobCardNo', ''] } } } }
                                    },
                                    in: {
                                        $cond: [
                                            { $ne: ['$$jc1', ''] },
                                            '$$jc1',
                                            {
                                                $cond: [
                                                    { $ne: ['$$jc2', ''] },
                                                    '$$jc2',
                                                    { $cond: [{ $ne: ['$$jc3', ''] }, '$$jc3', '$$jc4'] }
                                                ]
                                            }
                                        ]
                                    }
                                }
                            }
                        }
                    }
                }
            ])
        ]);

        // 6. Resolve workflow stage and strip any heavy base64 strings from customFields
        const enrichedOrders = orders.map(order => ({
            ...order,
            customFields: stripBase64FromCustomFields(order.customFields),
            workflowStage: resolveWorkflowStage(order)
        }));

        const stats = (Array.isArray(summaryAgg) && summaryAgg[0]) ? summaryAgg[0] : null;
        const pendingOrders = stats ? ((stats.processing || 0) + (stats.packed || 0) + (stats.shipped || 0)) : 0;
        const totalPages = Math.max(1, Math.ceil(total / limit));

        const responsePayload = {
            success: true,
            data: enrichedOrders,
            pagination: {
                total,
                page,
                limit,
                totalPages,
                hasNextPage: page < totalPages,
                hasPrevPage: page > 1
            }
        };

        if (stats) {
            responsePayload.summary = {
                totalOrders: stats.all || 0,
                paidRevenue: stats.paidRevenue || 0,
                pendingOrders,
                deliveredOrders: stats.delivered || 0,
                jobCardNumbers: (stats.jobCardNumbers || [])
                    .map(v => String(v || '').trim())
                    .filter(Boolean)
                    .sort((a, b) => a.localeCompare(b, undefined, { numeric: true, sensitivity: 'base' })),
                statusCounts: {
                    all: stats.all || 0,
                    processing: stats.processing || 0,
                    packed: stats.packed || 0,
                    shipped: stats.shipped || 0,
                    delivered: stats.delivered || 0,
                    cancelled: stats.cancelled || 0,
                    receipt: stats.receipt || 0
                }
            };
        }

        return res.status(200).json(responsePayload);

    } catch (error) {
        console.error('[Orders] Get Orders Error:', error);

        return res.status(500).json({
            success: false,
            message: 'Failed to fetch orders',
            error: error.message
        });
    }
};

// GET SINGLE ORDER
const getOrderById = async (req, res) => {
    try {
        const user = req.authUser;
        if (!user || !user._id) {
            return res.status(401).json({
                success: false,
                message: 'Authentication required'
            });
        }

        const rawId = String(req.params.id || '').trim();
        if (!rawId) {
            return res.status(400).json({
                success: false,
                message: 'Invalid order ID'
            });
        }

        const excludeImages = String(req.query.excludeImages || '') === '1';
        const onlyImages = String(req.query.onlyImages || '') === '1';

        let projection = '';
        if (onlyImages) {
            projection = '_id orderId images createdBy crmEmail workflowStage jobCardNo inventoryCategory jobCardCategory inventoryDetails.submittedToPC';
        } else if (excludeImages) {
            projection = '-images';
        }

        let order = null;
        if (mongoose.Types.ObjectId.isValid(rawId)) {
            const q = Order.findOne({ _id: rawId, ...ACTIVE_FILTER });
            if (projection) q.select(projection);
            order = await q.lean();
        }
        if (!order) {
            const q = Order.findOne({ orderId: rawId, ...ACTIVE_FILTER });
            if (projection) q.select(projection);
            order = await q.lean();
        }

        if (!order) {
            return res.status(404).json({
                success: false,
                message: 'Order not found'
            });
        }

        if (normalizeStr(user.role) !== 'admin') {
            const accessRecords = await Access.find({ userId: user._id })
                .select('resourceKey permissions')
                .lean();
            if (!canUserViewOrder(order, user, accessRecords)) {
                return res.status(403).json({
                    success: false,
                    message: 'This order is not yet assigned to your department or stage.'
                });
            }
        }

        if (onlyImages) {
            return res.status(200).json({
                success: true,
                data: {
                    _id: order._id,
                    images: Array.isArray(order.images) ? order.images : []
                }
            });
        }

        order.workflowStage = resolveWorkflowStage(order);

        return res.status(200).json({
            success: true,
            data: order
        });

    } catch (error) {
        return res.status(500).json({
            success: false,
            message: 'Failed to fetch order',
            error: error.message
        });
    }
};

// UPDATE ORDER
const updateOrder = async (req, res) => {
    try {
        const query = activeOrderQuery(req.params.id);
        if (!query) {
            return res.status(400).json({
                success: false,
                message: 'Invalid order ID'
            });
        }

        const existingOrder = await Order.findOne(query);
        if (!existingOrder) {
            return res.status(404).json({
                success: false,
                message: 'Order not found'
            });
        }

        const prevJobCard = extractJobCardInfo(existingOrder).jobCardNo;
        const updateData = { ...req.body };

        if (updateData.hasReceipt === true || updateData.generateReceipt === true) {
            updateData.hasReceipt = true;
            if (!updateData.receiptNo) {
                updateData.receiptNo = `RCP-${Date.now().toString().slice(-6)}`;
            }
            if (!updateData.receiptDate) {
                updateData.receiptDate = new Date();
            }
        }

        // If inventory status is being updated, sync with inventoryDetails
        if (updateData.inventoryStatus) {
            updateData['inventoryDetails.status'] = updateData.inventoryStatus;
            if (!updateData.customFields) {
                updateData.customFields = { ...(existingOrder.customFields || {}) };
            }
            updateData.customFields['Inventory Status'] = updateData.inventoryStatus;
        }

        // Detect Job Card creation / update
        const mergedCustomFields = updateData.customFields
            ? { ...(existingOrder.customFields || {}), ...updateData.customFields }
            : (existingOrder.customFields || {});

        if (updateData.customFields) {
            updateData.customFields = mergedCustomFields;
        }

        // Upload any new base64 images to Cloudinary (existing URLs are untouched)
        if (updateData.images !== undefined || updateData.customFields !== undefined) {
            const cloudResult = await uploadOrderImagesToCloudinary(
                updateData.images,
                updateData.customFields,
                'msj-crm/orders'
            );
            if (updateData.images !== undefined) {
                updateData.images = cloudResult.images;
            }
            if (updateData.customFields !== undefined) {
                updateData.customFields = dedupeCustomFieldImages(
                    updateData.images !== undefined ? updateData.images : existingOrder.images,
                    cloudResult.customFields
                );
            }
        }

        const incomingJobCardNo =
            String(updateData.jobCardNo || '').trim() ||
            getCustomFieldValueByAliases(mergedCustomFields, [
                'job card no',
                'job card number',
                'jobcard no',
                'jobcard number',
                'job card',
                'jobcard'
            ]);
        const incomingJobCardDate =
            String(updateData.jobCardDate || '').trim() ||
            getCustomFieldValueByAliases(mergedCustomFields, [
                'job card date',
                'jobcard date',
                'job card created date'
            ]);

        if (incomingJobCardNo) {
            if (normalizeStr(incomingJobCardNo) !== normalizeStr(prevJobCard)) {
                const duplicateOrder = await findDuplicateJobCardOrder(incomingJobCardNo, existingOrder._id);
                if (duplicateOrder) {
                    const dupRef = duplicateOrder.orderId || String(duplicateOrder._id);
                    return res.status(409).json({
                        success: false,
                        code: 'DUPLICATE_JOB_CARD',
                        message: `Duplicate Job Card! "${incomingJobCardNo}" already exists in Order #${dupRef}.`,
                        duplicateOrderId: dupRef,
                        duplicateOrderMongoId: duplicateOrder._id
                    });
                }
            }
            updateData.jobCardNo = incomingJobCardNo;
            if (incomingJobCardDate) updateData.jobCardDate = incomingJobCardDate;
            updateData.workflowStage = 'completed';
            if (!prevJobCard) {
                updateData.jobCardCreatedBy = req.authUser?._id || req.headers['x-user-id'] || null;
                updateData.jobCardCreatedAt = new Date();
            }
        }

        const order = await Order.findOneAndUpdate(
            query,
            updateData,
            {
                new: true,
                runValidators: true
            }
        );

        const actorName = req.authUser?.name ||
            (req.headers['x-user-name'] ? decodeURIComponent(req.headers['x-user-name']) : '') ||
            'Team Member';
        const actorUserId = req.authUser?._id || req.headers['x-user-id'] || null;

        // If inventory was verified and submitToPC is set, notify PC
        if (updateData.submitToPC && order) {
            notifyInventoryVerified({
                order,
                inventoryDetails: order.inventoryDetails || {},
                senderUserId: actorUserId,
                actorName: order.inventoryDetails?.verifiedBy || actorName
            }).catch(err => console.error('[Orders] Error sending PC notification on update:', err));
        }

        // If job card was created/updated, notify creator, CRM, inventory, and admin
        if (incomingJobCardNo && incomingJobCardNo !== prevJobCard && order) {
            notifyJobCardCreated({
                order,
                jobCardNo: incomingJobCardNo,
                jobCardDate: incomingJobCardDate,
                senderUserId: actorUserId,
                actorName
            }).catch(err => console.error('[Orders] Error sending job card notification:', err));
        }

        const obj = typeof order.toObject === 'function' ? order.toObject() : { ...order };
        obj.workflowStage = resolveWorkflowStage(obj);

        res.status(200).json({
            success: true,
            message: 'Order updated successfully',
            data: obj
        });

    } catch (error) {
        res.status(500).json({
            success: false,
            message: 'Failed to update order',
            error: error.message
        });
    }
};

const JOB_CARD_NO_KEY_NORMS = new Set(['jobcardno', 'jobcardnumber', 'jobcard']);
const JOB_CARD_DATE_KEY_NORMS = new Set(['jobcarddate', 'jobcardcreateddate']);
const JOB_CARD_ALL_KEY_NORMS = new Set([...JOB_CARD_NO_KEY_NORMS, ...JOB_CARD_DATE_KEY_NORMS]);

const normalizeFieldKey = (key = '') => normalizeStr(key).replace(/[^a-z0-9]/g, '');

const findDuplicateJobCardOrder = async (jobCardNo, excludeOrderId = null) => {
    const trimmed = String(jobCardNo || '').trim();
    if (!trimmed) return null;

    const exactRegex = new RegExp(`^\\s*${escapeRegex(trimmed)}\\s*$`, 'i');
    const duplicateQuery = {
        ...ACTIVE_FILTER,
        $or: [
            { jobCardNo: exactRegex },
            { 'customFields.job card no': exactRegex },
            { 'customFields.Job Card No': exactRegex },
            { 'customFields.job card number': exactRegex },
            { 'customFields.Job Card Number': exactRegex },
            { 'customFields.jobcard no': exactRegex },
            { 'customFields.jobcard number': exactRegex },
            { 'customFields.job card': exactRegex },
            { 'customFields.jobcard': exactRegex },
            { 'customFields.jobCardNo': exactRegex }
        ]
    };
    if (excludeOrderId) {
        duplicateQuery._id = { $ne: excludeOrderId };
    }

    return Order.findOne(duplicateQuery)
        .select('_id orderId jobCardNo')
        .lean();
};

const syncJobCardCustomFields = (order, jobCardNo, jobCardDate) => {
    const updatedCustomFields = { ...(order.customFields || {}) };
    Object.keys(updatedCustomFields).forEach((key) => {
        const kNorm = normalizeFieldKey(key);
        if (JOB_CARD_NO_KEY_NORMS.has(kNorm)) {
            updatedCustomFields[key] = jobCardNo;
        } else if (JOB_CARD_DATE_KEY_NORMS.has(kNorm) && jobCardDate) {
            updatedCustomFields[key] = jobCardDate;
        }
    });

    if (Array.isArray(order.customFieldDefinitions)) {
        order.customFieldDefinitions.forEach((def) => {
            if (!def?.id || !def?.label) return;
            const lNorm = normalizeFieldKey(def.label);
            if (JOB_CARD_NO_KEY_NORMS.has(lNorm)) {
                updatedCustomFields[def.id] = jobCardNo;
            } else if (JOB_CARD_DATE_KEY_NORMS.has(lNorm) && jobCardDate) {
                updatedCustomFields[def.id] = jobCardDate;
            }
        });
    }

    updatedCustomFields['job card no'] = jobCardNo;
    updatedCustomFields['Job Card No'] = jobCardNo;
    if (jobCardDate) {
        updatedCustomFields['job card date'] = jobCardDate;
        updatedCustomFields['Job Card Date'] = jobCardDate;
    }
    return updatedCustomFields;
};

const updateOrderJobCard = async (req, res) => {
    try {
        const query = activeOrderQuery(req.params.id);
        if (!query) {
            return res.status(400).json({
                success: false,
                message: 'Invalid order ID'
            });
        }

        const existingOrder = await Order.findOne(query);
        if (!existingOrder) {
            return res.status(404).json({
                success: false,
                message: 'Order not found'
            });
        }

        const existingJobCardNo = extractJobCardInfo(existingOrder).jobCardNo;
        const isEditingExisting = Boolean(existingJobCardNo);

        if (normalizeStr(req.authUser?.role) !== 'admin') {
            const accessRecords = await Access.find({
                userId: req.authUser._id,
                resourceKey: { $in: ['job-card', 'orders'] }
            }).select('resourceKey permissions').lean();

            const hasPerm = (key, action) =>
                accessRecords.some(r => r.resourceKey === key && Array.isArray(r.permissions) && r.permissions.includes(action));

            if (isEditingExisting) {
                if (!hasPerm('job-card', 'edit')) {
                    return res.status(403).json({
                        success: false,
                        message: 'You do not have permission to edit job cards.'
                    });
                }
            } else if (!hasPerm('job-card', 'create') && !hasPerm('orders', 'approve')) {
                return res.status(403).json({
                    success: false,
                    message: 'You do not have permission to create job cards.'
                });
            }
        }

        const jobCardNo = String(
            req.body.jobCardNo || req.body.customFields?.['job card no'] || req.body.customFields?.['Job Card No'] || ''
        ).trim();
        const jobCardDate = String(
            req.body.jobCardDate ?? req.body.customFields?.['job card date'] ?? req.body.customFields?.['Job Card Date'] ?? ''
        ).trim();

        if (!jobCardNo) {
            return res.status(400).json({
                success: false,
                message: 'Job card number is required'
            });
        }

        const duplicateOrder = await findDuplicateJobCardOrder(jobCardNo, existingOrder._id);
        if (duplicateOrder) {
            const dupRef = duplicateOrder.orderId || String(duplicateOrder._id);
            return res.status(409).json({
                success: false,
                code: 'DUPLICATE_JOB_CARD',
                message: `Duplicate Job Card! "${jobCardNo}" already exists in Order #${dupRef}.`,
                duplicateOrderId: dupRef,
                duplicateOrderMongoId: duplicateOrder._id
            });
        }

        const updatedCustomFields = syncJobCardCustomFields(existingOrder, jobCardNo, jobCardDate);

        req.body = {
            jobCardNo,
            ...(jobCardDate ? { jobCardDate } : {}),
            customFields: updatedCustomFields
        };
        return updateOrder(req, res);
    } catch (error) {
        return res.status(500).json({
            success: false,
            message: 'Failed to update job card',
            error: error.message
        });
    }
};

const deleteOrderJobCard = async (req, res) => {
    try {
        const query = activeOrderQuery(req.params.id);
        if (!query) {
            return res.status(400).json({
                success: false,
                message: 'Invalid order ID'
            });
        }

        const existingOrder = await Order.findOne(query);
        if (!existingOrder) {
            return res.status(404).json({
                success: false,
                message: 'Order not found'
            });
        }

        const { jobCardNo, jobCardDate } = extractJobCardInfo(existingOrder);
        if (!jobCardNo) {
            return res.status(400).json({
                success: false,
                message: 'No job card found on this order'
            });
        }

        const jobCardDefIds = new Set();
        if (Array.isArray(existingOrder.customFieldDefinitions)) {
            existingOrder.customFieldDefinitions.forEach((def) => {
                if (def?.id && def?.label && JOB_CARD_ALL_KEY_NORMS.has(normalizeFieldKey(def.label))) {
                    jobCardDefIds.add(String(def.id));
                }
            });
        }

        const cleanedCustomFields = {};
        Object.entries(existingOrder.customFields || {}).forEach(([key, value]) => {
            if (JOB_CARD_ALL_KEY_NORMS.has(normalizeFieldKey(key)) || jobCardDefIds.has(String(key))) {
                return;
            }
            cleanedCustomFields[key] = value;
        });

        const nextStage = existingOrder.inventoryDetails?.submittedToPC
            ? 'pending_jobcard'
            : 'pending_inventory';

        const actorName = req.authUser?.name ||
            (req.headers['x-user-name'] ? decodeURIComponent(req.headers['x-user-name']) : '') ||
            'Team Member';

        const deletedEntry = {
            jobCardNo,
            jobCardDate: jobCardDate || '',
            createdBy: existingOrder.jobCardCreatedBy || null,
            createdAt: existingOrder.jobCardCreatedAt || null,
            deletedBy: getActorUserId(req),
            deletedByName: actorName,
            deletedAt: new Date()
        };

        const updatedOrder = await Order.findOneAndUpdate(
            query,
            {
                $set: {
                    jobCardNo: '',
                    jobCardDate: '',
                    jobCardCreatedBy: null,
                    jobCardCreatedAt: null,
                    workflowStage: nextStage,
                    customFields: cleanedCustomFields
                },
                $push: {
                    deletedJobCards: deletedEntry
                }
            },
            { new: true, runValidators: true }
        );

        const obj = typeof updatedOrder.toObject === 'function' ? updatedOrder.toObject() : { ...updatedOrder };
        obj.workflowStage = resolveWorkflowStage(obj);

        return res.status(200).json({
            success: true,
            message: 'Job card deleted. You can retrieve it from Retrieve / Ex Orders.',
            data: obj
        });
    } catch (error) {
        return res.status(500).json({
            success: false,
            message: 'Failed to delete job card',
            error: error.message
        });
    }
};

const getDeletedJobCards = async (req, res) => {
    try {
        const user = req.authUser;
        if (!user || !user._id) {
            return res.status(401).json({
                success: false,
                message: 'Authentication required'
            });
        }

        const isAdmin = normalizeStr(user.role) === 'admin';
        let accessRecords = [];
        if (!isAdmin) {
            accessRecords = await Access.find({ userId: user._id })
                .select('resourceKey permissions')
                .lean();
            const hasPerm = (key, action) =>
                accessRecords.some(r => r.resourceKey === key && Array.isArray(r.permissions) && r.permissions.includes(action));
            if (!hasPerm('ex-orders', 'view') && !hasPerm('job-card', 'approve')) {
                return res.status(403).json({
                    success: false,
                    message: 'You do not have permission to view deleted job cards.'
                });
            }
        }

        const visibilityQuery = buildOrderVisibilityQuery(user, accessRecords);
        const query = mergeQuery(
            { ...ACTIVE_FILTER, 'deletedJobCards.0': { $exists: true } },
            visibilityQuery
        );

        const orders = await Order.find(query)
            .select('_id orderId customer crmName product jobCardNo deletedJobCards workflowStage inventoryCategory jobCardCategory inventoryDetails createdBy crmEmail')
            .lean();

        const rows = [];
        orders.forEach((order) => {
            (order.deletedJobCards || []).forEach((entry) => {
                if (!entry || !entry.jobCardNo) return;
                rows.push({
                    _id: entry._id,
                    deletedJobCardId: entry._id,
                    orderMongoId: order._id,
                    orderId: order.orderId,
                    customer: order.customer || '',
                    crmName: order.crmName || '',
                    product: order.product || '',
                    currentJobCardNo: order.jobCardNo || '',
                    jobCardNo: entry.jobCardNo,
                    jobCardDate: entry.jobCardDate || '',
                    deletedByName: entry.deletedByName || '',
                    deletedAt: entry.deletedAt || null
                });
            });
        });

        rows.sort((a, b) => new Date(b.deletedAt || 0) - new Date(a.deletedAt || 0));

        return res.status(200).json({
            success: true,
            data: rows
        });
    } catch (error) {
        return res.status(500).json({
            success: false,
            message: 'Failed to fetch deleted job cards',
            error: error.message
        });
    }
};

const restoreOrderJobCard = async (req, res) => {
    try {
        const query = activeOrderQuery(req.params.id);
        if (!query) {
            return res.status(400).json({
                success: false,
                message: 'Invalid order ID'
            });
        }

        const existingOrder = await Order.findOne(query);
        if (!existingOrder) {
            return res.status(404).json({
                success: false,
                message: 'Order not found'
            });
        }

        const history = Array.isArray(existingOrder.deletedJobCards) ? existingOrder.deletedJobCards : [];
        if (history.length === 0) {
            return res.status(404).json({
                success: false,
                message: 'No deleted job card found to retrieve for this order'
            });
        }

        const targetId = String(req.body?.deletedJobCardId || '').trim();
        const entry = targetId
            ? history.find(item => String(item._id) === targetId)
            : history[history.length - 1];

        if (!entry || !entry.jobCardNo) {
            return res.status(404).json({
                success: false,
                message: 'Deleted job card entry not found'
            });
        }

        const currentJcNo = extractJobCardInfo(existingOrder).jobCardNo;
        if (currentJcNo) {
            return res.status(409).json({
                success: false,
                message: `This order already has an active Job Card (#${currentJcNo}). Delete it first before retrieving "${entry.jobCardNo}".`
            });
        }

        const duplicateOrder = await findDuplicateJobCardOrder(entry.jobCardNo, existingOrder._id);
        if (duplicateOrder) {
            const dupRef = duplicateOrder.orderId || String(duplicateOrder._id);
            return res.status(409).json({
                success: false,
                code: 'DUPLICATE_JOB_CARD',
                message: `Duplicate Job Card! "${entry.jobCardNo}" already exists in Order #${dupRef}.`,
                duplicateOrderId: dupRef,
                duplicateOrderMongoId: duplicateOrder._id
            });
        }

        const restoredCustomFields = syncJobCardCustomFields(
            existingOrder,
            entry.jobCardNo,
            entry.jobCardDate || ''
        );

        const updatedOrder = await Order.findOneAndUpdate(
            query,
            {
                $set: {
                    jobCardNo: entry.jobCardNo,
                    jobCardDate: entry.jobCardDate || '',
                    jobCardCreatedBy: entry.createdBy || getActorUserId(req),
                    jobCardCreatedAt: entry.createdAt || new Date(),
                    workflowStage: 'completed',
                    customFields: restoredCustomFields
                },
                $pull: {
                    deletedJobCards: { _id: entry._id }
                }
            },
            { new: true, runValidators: true }
        );

        const obj = typeof updatedOrder.toObject === 'function' ? updatedOrder.toObject() : { ...updatedOrder };
        obj.workflowStage = resolveWorkflowStage(obj);

        return res.status(200).json({
            success: true,
            message: `Job Card "${entry.jobCardNo}" retrieved successfully!`,
            data: obj
        });
    } catch (error) {
        return res.status(500).json({
            success: false,
            message: 'Failed to retrieve job card',
            error: error.message
        });
    }
};

const permanentDeleteJobCard = async (req, res) => {
    try {
        const query = activeOrderQuery(req.params.id);
        const deletedJobCardId = String(req.params.deletedJobCardId || '').trim();
        if (!query || !mongoose.Types.ObjectId.isValid(deletedJobCardId)) {
            return res.status(400).json({
                success: false,
                message: 'Invalid order or deleted job card ID'
            });
        }

        const updatedOrder = await Order.findOneAndUpdate(
            query,
            {
                $pull: {
                    deletedJobCards: { _id: deletedJobCardId }
                }
            },
            { new: true }
        );

        if (!updatedOrder) {
            return res.status(404).json({
                success: false,
                message: 'Order not found'
            });
        }

        return res.status(200).json({
            success: true,
            message: 'Deleted job card permanently removed'
        });
    } catch (error) {
        return res.status(500).json({
            success: false,
            message: 'Failed to permanently delete job card',
            error: error.message
        });
    }
};

const generateOrderReceipt = async (req, res) => {
    try {
        const query = activeOrderQuery(req.params.id);
        if (!query) {
            return res.status(400).json({
                success: false,
                message: 'Invalid order ID'
            });
        }

        const existingOrder = await Order.findOne(query);
        if (!existingOrder) {
            return res.status(404).json({
                success: false,
                message: 'Order not found'
            });
        }

        const receiptNo = existingOrder.receiptNo ||
            String(req.body.receiptNo || `RCP-${Date.now().toString().slice(-6)}`).trim();
        const receiptDate = existingOrder.receiptDate || req.body.receiptDate || new Date();
        const order = await Order.findOneAndUpdate(
            query,
            {
                hasReceipt: true,
                generateReceipt: true,
                receiptNo,
                receiptDate
            },
            { new: true, runValidators: true }
        );

        return res.status(200).json({
            success: true,
            message: 'Receipt generated successfully',
            data: order
        });
    } catch (error) {
        console.error('Generate Order Receipt Error:', error);
        return res.status(500).json({
            success: false,
            message: 'Failed to generate order receipt',
            error: error.message
        });
    }
};

// DELETE ORDER (soft-delete → Ex Orders)
const deleteOrder = async (req, res) => {
    try {
        const query = activeOrderQuery(req.params.id);
        if (!query) {
            return res.status(400).json({
                success: false,
                message: 'Invalid order ID'
            });
        }

        const order = await Order.findOneAndUpdate(
            query,
            {
                isDeleted: true,
                deletedAt: new Date(),
                deletedBy: getActorUserId(req)
            },
            { new: true }
        );

        if (!order) {
            return res.status(404).json({
                success: false,
                message: 'Order not found'
            });
        }

        res.status(200).json({
            success: true,
            message: 'Order moved to Ex Orders'
        });

    } catch (error) {
        res.status(500).json({
            success: false,
            message: 'Failed to delete order',
            error: error.message
        });
    }
};

const getDeletedOrders = async (req, res) => {
    try {
        const user = req.authUser;
        if (!user || !user._id) {
            return res.status(401).json({
                success: false,
                message: 'Authentication required'
            });
        }
        const isAdmin = normalizeStr(user.role) === 'admin';
        let accessRecords = [];
        if (!isAdmin) {
            accessRecords = await Access.find({ userId: user._id })
                .select('resourceKey permissions')
                .lean();
        }
        const visibilityQuery = buildOrderVisibilityQuery(user, accessRecords);
        const deletedQuery = mergeQuery(DELETED_FILTER, visibilityQuery);

        const deletedOrders = await Order.find(deletedQuery)
            .select('-images -customFieldDefinitions')
            .sort({ deletedAt: -1, createdAt: -1 })
            .lean();
        const enriched = deletedOrders.map(obj => ({
            ...obj,
            workflowStage: resolveWorkflowStage(obj)
        }));

        return res.status(200).json({
            success: true,
            data: enriched
        });
    } catch (error) {
        return res.status(500).json({
            success: false,
            message: 'Failed to fetch deleted orders',
            error: error.message
        });
    }
};

const restoreOrder = async (req, res) => {
    try {
        const query = deletedOrderQuery(req.params.id);
        if (!query) {
            return res.status(400).json({
                success: false,
                message: 'Invalid order ID'
            });
        }

        const order = await Order.findOneAndUpdate(
            query,
            {
                isDeleted: false,
                deletedAt: null,
                deletedBy: null
            },
            { new: true }
        );

        if (!order) {
            return res.status(404).json({
                success: false,
                message: 'Deleted order not found'
            });
        }

        const obj = typeof order.toObject === 'function' ? order.toObject() : { ...order };
        obj.workflowStage = resolveWorkflowStage(obj);

        return res.status(200).json({
            success: true,
            message: 'Order retrieved successfully',
            data: obj
        });
    } catch (error) {
        return res.status(500).json({
            success: false,
            message: 'Failed to retrieve order',
            error: error.message
        });
    }
};

const permanentDeleteOrder = async (req, res) => {
    try {
        const query = deletedOrderQuery(req.params.id);
        if (!query) {
            return res.status(400).json({
                success: false,
                message: 'Invalid order ID'
            });
        }
        const order = await Order.findOneAndDelete(query);
        if (!order) {
            return res.status(404).json({
                success: false,
                message: 'Deleted order not found'
            });
        }
        return res.status(200).json({
            success: true,
            message: 'Order permanently deleted'
        });
    } catch (error) {
        return res.status(500).json({
            success: false,
            message: 'Failed to permanently delete order',
            error: error.message
        });
    }
};

// VERIFY INVENTORY & NOTIFY PC
const verifyInventory = async (req, res) => {
    try {
        const { id } = req.params;
        const query = activeOrderQuery(id);
        if (!query) {
            return res.status(400).json({
                success: false,
                message: 'Invalid order ID'
            });
        }

        const {
            inventoryDetails = {},
            inventoryStatus,
            submitToPC = true,
            jobCardCategory
        } = req.body;

        const actorName = req.authUser?.name ||
            (req.headers['x-user-name'] ? decodeURIComponent(req.headers['x-user-name']) : '') ||
            inventoryDetails?.verifiedBy ||
            'Inventory Officer';
        const actorUserId = req.authUser?._id || req.headers['x-user-id'] || null;

        const existingOrder = await Order.findOne(query);
        if (!existingOrder) {
            return res.status(404).json({
                success: false,
                message: 'Order not found'
            });
        }

        const currentDetails = existingOrder.inventoryDetails || {};
        const mergedDetails = {
            ...currentDetails,
            ...inventoryDetails,
            verifiedBy: actorName,
            verifiedAt: new Date(),
            submittedToPC: Boolean(submitToPC)
        };

        const rawCandidateStatus = String(inventoryStatus || mergedDetails.status || '').trim();
        const isPendingOrEmpty = !rawCandidateStatus || ['pending verification', 'pending', 'draft'].includes(rawCandidateStatus.toLowerCase());
        const resolvedStatus = submitToPC
            ? (isPendingOrEmpty ? 'Completed' : rawCandidateStatus)
            : (rawCandidateStatus || 'Draft');
        mergedDetails.status = resolvedStatus;

        const updatedCustomFields = {
            ...(existingOrder.customFields || {}),
            'Inventory Status': resolvedStatus,
            'Inventory Remarks': mergedDetails.remarks || '',
            'Inventory Available Qty': mergedDetails.availableQuantity || '',
            'Inventory Shortage Qty': mergedDetails.shortageQuantity || '',
            'Inventory Verified By': actorName,
            'Inventory Verified Date': new Date().toISOString()
        };

        const resolvedJobCardCategory = String(
            jobCardCategory !== undefined ? jobCardCategory : (inventoryDetails.jobCardCategory || existingOrder.jobCardCategory || '')
        ).trim();

        const currentStage = resolveWorkflowStage(existingOrder);
        const nextStage = currentStage === 'completed'
            ? 'completed'
            : (submitToPC ? 'pending_jobcard' : 'pending_inventory');

        const updatedOrder = await Order.findOneAndUpdate(
            query,
            {
                inventoryStatus: resolvedStatus,
                inventoryDetails: mergedDetails,
                customFields: updatedCustomFields,
                workflowStage: nextStage,
                jobCardCategory: resolvedJobCardCategory
            },
            { new: true, runValidators: true }
        );

        if (submitToPC) {
            notifyInventoryVerified({
                order: updatedOrder,
                inventoryDetails: mergedDetails,
                senderUserId: actorUserId,
                actorName
            }).catch(err => console.error('[Orders] Error sending PC notification:', err));
        }

        return res.status(200).json({
            success: true,
            message: submitToPC
                ? 'Inventory verification submitted and PC Department notified successfully!'
                : 'Inventory draft saved successfully.',
            data: updatedOrder
        });

    } catch (error) {
        console.error('Verify Inventory Error:', error);
        return res.status(500).json({
            success: false,
            message: 'Failed to update inventory verification',
            error: error.message
        });
    }
};

// ── IMPORT ORDERS FROM EXCEL / CSV WITH EMBEDDED IMAGES ────────────────────
const importOrdersExcel = async (req, res) => {
    try {
        if (!req.file) {
            return res.status(400).json({
                success: false,
                message: 'Please upload an Excel or CSV file (.xlsx, .xls, .csv).'
            });
        }

        const isXlsx = /\.(xlsx)$/i.test(req.file.originalname || '');
        const rows = [];
        const rowImagesMap = new Map();
        const excelImageCache = new Map();

        // 1. If XLSX, use ExcelJS to parse worksheet and extract embedded drawing images
        if (isXlsx) {
            try {
                const workbook = new ExcelJS.Workbook();
                await workbook.xlsx.load(req.file.buffer);
                const worksheet = workbook.worksheets[0];

                if (worksheet) {
                    // Extract embedded images from drawings
                    if (typeof worksheet.getImages === 'function') {
                        const drawingImages = worksheet.getImages();
                        for (let idx = 0; idx < drawingImages.length; idx++) {
                            const img = drawingImages[idx];
                            try {
                                const media = workbook.getImage(img.imageId);
                                if (!media || !media.buffer) continue;
                                const ext = (media.extension || 'png').toLowerCase();
                                const mime = ext === 'jpg' || ext === 'jpeg' ? 'image/jpeg' : (ext === 'webp' ? 'image/webp' : 'image/png');
                                const dataUri = `data:${mime};base64,${Buffer.from(media.buffer).toString('base64')}`;

                                const tl = img.range?.tl;
                                const nativeRow = tl?.nativeRow !== undefined ? tl.nativeRow : tl?.row;
                                if (nativeRow !== undefined && nativeRow !== null) {
                                    const rNum = Math.floor(Number(nativeRow));
                                    if (!rowImagesMap.has(rNum)) {
                                        rowImagesMap.set(rNum, []);
                                    }
                                    rowImagesMap.get(rNum).push(dataUri);
                                }
                            } catch (e) {
                                console.error('[Orders] Error extracting drawing image:', e);
                            }
                        }
                    }

                    // Extract headers from row 1
                    const headerRow = worksheet.getRow(1);
                    const colHeaders = [];
                    headerRow.eachCell({ includeEmpty: false }, (cell, colNumber) => {
                        colHeaders[colNumber] = String(cell.value || '').trim();
                    });

                    // Extract data rows starting from row 2
                    for (let r = 2; r <= worksheet.rowCount; r++) {
                        const row = worksheet.getRow(r);
                        if (!row || !row.hasValues) continue;

                        const rowObj = { _excelRowNumber: r };
                        row.eachCell({ includeEmpty: true }, (cell, colNumber) => {
                            const header = colHeaders[colNumber];
                            if (header) {
                                let val = cell.value;
                                if (val && typeof val === 'object') {
                                    if (val instanceof Date) {
                                        val = val.toISOString().split('T')[0];
                                    } else if (val.result !== undefined) {
                                        val = val.result;
                                    } else if (val.text !== undefined) {
                                        val = val.text;
                                    }
                                }
                                rowObj[header] = val !== undefined && val !== null ? String(val).trim() : '';
                            }
                        });
                        rows.push(rowObj);
                    }
                }
            } catch (excelJsErr) {
                console.warn('[Orders] ExcelJS load failed, falling back to XLSX:', excelJsErr.message);
            }
        }

        // 2. Fallback to SheetJS XLSX if rows empty or non-xlsx (e.g. .csv or .xls)
        if (!rows.length) {
            const wb = XLSX.read(req.file.buffer, { type: 'buffer', cellDates: true });
            if (wb.SheetNames && wb.SheetNames.length) {
                const sheet = wb.Sheets[wb.SheetNames[0]];
                const sheetRows = XLSX.utils.sheet_to_json(sheet, { defval: '' });
                sheetRows.forEach((r, idx) => {
                    rows.push({ ...r, _excelRowNumber: idx + 2 });
                });
            }
        }

        if (!rows.length) {
            return res.status(400).json({
                success: false,
                message: 'The file is empty. Please ensure it has header and order rows.'
            });
        }

        if (rows.length > 2500) {
            return res.status(400).json({
                success: false,
                message: 'Maximum 2500 rows allowed per upload.'
            });
        }

        // Helper: normalize column header name
        const normalize = (val) => String(val || '').trim().toLowerCase().replace(/[^a-z0-9]/g, '');

        const getValue = (row, aliases) => {
            const key = Object.keys(row).find(k => aliases.includes(normalize(k)));
            return key !== undefined && row[key] !== undefined && row[key] !== null ? String(row[key]).trim() : '';
        };

        // If target formId is specified, fetch the template
        let matchedForm = null;
        if (req.body.formId) {
            try {
                matchedForm = await OrderForm.findById(req.body.formId);
            } catch { }
        }

        const validOrders = [];
        const invalidRows = [];
        const baseSeqNum = await getHighestSequentialOrderNumber();
        let seqCounter = 0;

        for (let i = 0; i < rows.length; i++) {
            const row = rows[i];
            const excelRowNum = row._excelRowNumber || (i + 2);

            // Extract core fields with aliases
            const customer = getValue(row, ['customer', 'customername', 'client', 'clientname', 'partyname', 'name', 'clientpartyname']);
            const product = getValue(row, ['product', 'productname', 'item', 'itemname', 'article', 'articlename']);
            const phone = getValue(row, ['phone', 'phonenumber', 'mobile', 'mobilenumber', 'contact', 'contactnumber']);
            const rawAmount = getValue(row, ['amount', 'totalamount', 'price', 'total', 'orderamount', 'orderprice']);
            const amount = Number(String(rawAmount).replace(/[^\d.-]/g, '')) || 0;
            const rawAdvance = getValue(row, ['advance', 'advancepaid', 'advanceamount', 'adv']);
            const rawDate = getValue(row, ['date', 'orderdate', 'deliverydate', 'expecteddeliverydate', 'duedate']);
            const status = getValue(row, ['status', 'orderstatus']) || 'Processing';
            const payment = getValue(row, ['payment', 'paymentstatus']) || 'Pending';
            const notes = getValue(row, ['notes', 'ordernotes', 'remarks', 'specialinstructions', 'crmremark']);

            // Additional standard jewellery attributes
            const category = getValue(row, ['category', 'producttype', 'type']);
            const clientCode = getValue(row, ['clientcode', 'customercode', 'partycode']);
            const sku = getValue(row, ['sku', 'skucode', 'itemcode']);
            const metalPurity = getValue(row, ['metalpurity', 'metal', 'purity', 'goldpurity']);
            const weight = getValue(row, ['weight', 'grossweight', 'approxweight', 'goldweight']);
            const netWeight = getValue(row, ['netweight']);
            const quantity = getValue(row, ['quantity', 'qty', 'requiredquantity', 'pieces', 'pcs']) || '1';
            const modeOfOrder = getValue(row, ['modeoforder', 'mode']);
            const itemSize = getValue(row, ['itemsize', 'size']);
            const polkiQuality = getValue(row, ['polkiquality', 'polki', 'polkiquantity']);
            const diamondQuality = getValue(row, ['diamondquality', 'diamond', 'diamonddetails']);
            const colorStone = getValue(row, ['colorstone', 'stonecolor']);
            const typeOfPuwai = getValue(row, ['typeofpuwai', 'puwai']);
            const castingColor = getValue(row, ['castingcolor', 'casting']);
            const safaraType = getValue(row, ['safaratype', 'safara']);
            const crmName = getValue(row, ['crmname', 'agent', 'salesrep', 'salesperson']);
            const crmEmail = getValue(row, ['crmemail', 'crmmail', 'agentemail', 'salesemail', 'email']).toLowerCase();
            const inventoryCategory = getValue(row, ['inventorycategory', 'inventorydeptcategory']);
            const jobCardCategory = getValue(row, ['jobcardcategory', 'pccategory']);

            // Require at least a customer name or product item
            if (!customer && !product) {
                invalidRows.push({
                    row: excelRowNum,
                    reason: 'Either Customer Name or Product Name is required.'
                });
                continue;
            }

            // Resolve images for this order row
            const orderImages = [];

            // Check drawing images anchored to this row in Excel (0-based nativeRow vs 1-based)
            const attachedFromDrawing = [
                ...(rowImagesMap.get(excelRowNum - 1) || []),
                ...(rowImagesMap.get(excelRowNum) || [])
            ];
            if (attachedFromDrawing.length > 0) {
                orderImages.push(...attachedFromDrawing);
            }

            // Single row sheet fallback: if only 1 data row and 1 image group in sheet, link them
            if (orderImages.length === 0 && rows.length === 1 && rowImagesMap.size === 1) {
                const singleImgs = Array.from(rowImagesMap.values())[0];
                if (singleImgs && singleImgs.length > 0) {
                    orderImages.push(...singleImgs);
                }
            }

            // Also check cell text under image columns (e.g. image upload, image, photo)
            const cellImageVal = getValue(row, ['imageupload', 'image', 'images', 'photo', 'picture', 'design']);
            if (cellImageVal && (cellImageVal.startsWith('data:image/') || cellImageVal.startsWith('http') || cellImageVal.startsWith('/uploads'))) {
                orderImages.push(cellImageVal);
            }

            // Build dynamic customFields from ALL columns in the row
            const customFields = {};
            Object.entries(row).forEach(([colHeader, colVal]) => {
                if (colHeader !== '_excelRowNumber' && colVal !== undefined && colVal !== null && String(colVal).trim() !== '') {
                    customFields[colHeader.trim()] = String(colVal).trim();
                }
            });

            // Ensure standard customFields keys are set
            if (customer) customFields['Customer Name'] = customer;
            if (product) customFields['Product Name'] = product;
            if (phone) customFields['Phone Number'] = phone;
            if (amount) customFields['Total Amount'] = String(amount);
            if (rawAdvance) customFields['Advance Paid'] = String(rawAdvance);
            if (rawDate) {
                customFields['Delivery Date'] = rawDate;
                customFields['Expected Delivery Date'] = rawDate;
            }
            if (clientCode) customFields['Client Code'] = clientCode;
            if (sku) customFields['SKU Code'] = sku;
            if (category) customFields['Category'] = category;
            if (metalPurity) customFields['Metal & Purity'] = metalPurity;
            if (weight) customFields['Gross Weight'] = weight;
            if (netWeight) customFields['Net Weight'] = netWeight;
            if (quantity) customFields['Quantity'] = quantity;
            if (modeOfOrder) customFields['Mode of Order'] = modeOfOrder;
            if (itemSize) customFields['Item Size'] = itemSize;
            if (polkiQuality) customFields['Polki Quality'] = polkiQuality;
            if (diamondQuality) customFields['Diamond Quality'] = diamondQuality;
            if (colorStone) customFields['Color Stone'] = colorStone;
            if (typeOfPuwai) customFields['Type of Puwai'] = typeOfPuwai;
            if (castingColor) customFields['Casting Color'] = castingColor;
            if (safaraType) customFields['Safara Type'] = safaraType;
            if (crmName) customFields['CRM Name'] = crmName;
            if (notes) customFields['Order Notes'] = notes;

            // Upload embedded images to Cloudinary once per unique image (never duplicate raw base64 in customFields)
            const cloudImportResult = await uploadOrderImagesToCloudinary(
                orderImages,
                null,
                'msj-crm/orders',
                excelImageCache
            );
            const finalOrderImages = Array.isArray(cloudImportResult.images)
                ? cloudImportResult.images
                : orderImages;

            if (finalOrderImages.length > 0 && !isBase64Image(finalOrderImages[0])) {
                customFields['image upload'] = finalOrderImages[0];
                customFields['Image'] = finalOrderImages[0];
            }

            seqCounter += 1;
            const uniqueOrderId = formatSequentialOrderId(baseSeqNum + seqCounter);

            validOrders.push({
                orderId: uniqueOrderId,
                formId: matchedForm ? matchedForm._id : (req.body.formId || null),
                formType: matchedForm ? matchedForm.name : (req.body.formType || 'Excel Import'),
                customer: customer || 'Customer',
                product: product || 'Jewellery',
                phone: phone || '',
                amount: amount || 0,
                date: rawDate || new Date().toISOString().split('T')[0],
                customFieldDefinitions: matchedForm ? matchedForm.fields : [],
                customFields,
                images: finalOrderImages,
                status: status || 'Processing',
                inventoryStatus: 'Pending Verification',
                inventoryDetails: {
                    orderNumber: uniqueOrderId,
                    clientName: customer || '',
                    clientCode: clientCode || '',
                    skuCode: sku || '',
                    productName: product || '',
                    requiredQuantity: quantity || '1',
                    goldWeight: weight || '',
                    diamondDetails: diamondQuality || '',
                    status: 'Pending Verification',
                    remarks: '',
                    submittedToPC: false
                },
                payment: payment || 'Pending',
                workflowStage: 'pending_inventory',
                inventoryCategory: inventoryCategory || '',
                jobCardCategory: jobCardCategory || '',
                crmName: crmName || '',
                crmEmail: crmEmail || '',
                hasReceipt: false,
                receiptNo: '',
                createdBy: req.authUser?._id || req.headers['x-user-id'] || null
            });
        }

        if (!validOrders.length) {
            return res.status(400).json({
                success: false,
                message: 'No valid orders found in the Excel file.',
                invalidRows
            });
        }

        const insertedOrders = await Order.insertMany(validOrders);

        // Notify inventory department & assigned CRM for imported orders
        if (insertedOrders.length > 0) {
            const senderId = req.authUser?._id || req.headers['x-user-id'] || null;
            Promise.allSettled(
                insertedOrders.slice(0, 25).map(o =>
                    notifyOrderCreated({ order: o, senderUserId: senderId })
                )
            ).catch(err => console.error('[Orders] Bulk notify error:', err));
        }

        return res.status(201).json({
            success: true,
            message: `Successfully imported ${insertedOrders.length} order(s).`,
            totalRows: rows.length,
            imported: insertedOrders.length,
            skipped: invalidRows.length,
            invalidRows,
            data: insertedOrders
        });

    } catch (error) {
        console.error('Import Orders Excel Error:', error);
        return res.status(500).json({
            success: false,
            message: 'Failed to import Excel orders',
            error: error.message
        });
    }
};

// ── EXPORT ORDERS TO EXCEL (.xlsx) WITH EMBEDDED IMAGES ────────────────────
const exportOrdersExcel = async (req, res) => {
    try {
        const user = req.authUser;
        if (!user || !user._id) {
            return res.status(401).json({
                success: false,
                message: 'Authentication required'
            });
        }
        const isAdmin = normalizeStr(user.role) === 'admin';
        let accessRecords = [];
        if (!isAdmin) {
            accessRecords = await Access.find({ userId: user._id })
                .select('resourceKey permissions')
                .lean();
        }
        const visibilityQuery = buildOrderVisibilityQuery(user, accessRecords);

        const { ids } = req.body || req.query || {};
        let query = {};
        if (ids) {
            const idList = Array.isArray(ids) ? ids : String(ids).split(',').map(s => s.trim()).filter(Boolean);
            if (idList.length > 0) {
                query = { $or: [{ _id: { $in: idList } }, { orderId: { $in: idList } }] };
            }
        }

        query = mergeQuery(mergeQuery(query, ACTIVE_FILTER), visibilityQuery);

        const orders = await Order.find(query).sort({ createdAt: -1 }).lean();

        const workbook = new ExcelJS.Workbook();
        workbook.creator = 'MSJ Jewels CRM';
        workbook.created = new Date();

        const worksheet = workbook.addWorksheet('Orders', {
            views: [{ showGridLines: true }]
        });

        // Helper to extract all images for an order
        const extractOrderImagesBackend = (o) => {
            if (!o) return [];
            const imgs = [];
            if (Array.isArray(o.images)) {
                o.images.forEach(img => {
                    if (typeof img === 'string' && img.trim()) imgs.push(img.trim());
                });
            } else if (typeof o.images === 'string' && o.images.trim()) {
                try {
                    const parsed = JSON.parse(o.images);
                    if (Array.isArray(parsed)) parsed.forEach(p => typeof p === 'string' && imgs.push(p.trim()));
                    else imgs.push(o.images.trim());
                } catch {
                    imgs.push(o.images.trim());
                }
            }
            const cf = o.customFields || {};
            Object.entries(cf).forEach(([k, v]) => {
                if (!v) return;
                const kNorm = k.toLowerCase().replace(/[^a-z0-9]/g, '');
                if (kNorm.includes('image') || kNorm.includes('photo') || kNorm.includes('pic') || kNorm.includes('design') || kNorm.includes('upload')) {
                    if (Array.isArray(v)) {
                        v.forEach(item => typeof item === 'string' && item.trim() && imgs.push(item.trim()));
                    } else if (typeof v === 'string' && v.trim()) {
                        imgs.push(v.trim());
                    }
                } else if (typeof v === 'string' && (v.startsWith('data:image/') || v.startsWith('http') || v.startsWith('/uploads/') || v.startsWith('uploads/'))) {
                    imgs.push(v.trim());
                }
            });
            return [...new Set(imgs.filter(Boolean))];
        };

        const orderImagesList = orders.map(extractOrderImagesBackend);
        const maxImagesCount = Math.max(0, ...orderImagesList.map(l => l.length));

        const skipExportKeys = new Set([
            'orderid', 'entrydate', 'images', 'image', 'hasreceipt', 'generatereceipt',
            'receipt', 'receiptno', 'receiptdate', 'inventorystatus', 'inventoryremarks',
            'inventoryavailableqty', 'inventoryshortageqty', 'inventoryverifiedby',
            'inventoryverifieddate'
        ]);

        const dynamicColsMap = new Map();
        const getFieldLabelMap = (o) => {
            const m = new Map();
            (o.customFieldDefinitions || []).forEach(f => {
                if (f?.id && f?.label) m.set(String(f.id).toLowerCase(), String(f.label).trim());
            });
            return m;
        };

        const extractOrderExportFields = (o) => {
            const values = {};
            const cf = o.customFields || {};
            const labelMap = getFieldLabelMap(o);

            const addVal = (label, rawVal) => {
                if (rawVal === undefined || rawVal === null || typeof rawVal === 'object') return;
                const s = String(rawVal).trim();
                if (!s) return;
                const norm = label.toLowerCase().replace(/[^a-z0-9]/g, '');
                if (!norm || skipExportKeys.has(norm)) return;
                if (s.startsWith('data:image/') || s.includes('fakepath') || s.length > 300) return;
                if (!dynamicColsMap.has(norm)) {
                    dynamicColsMap.set(norm, label);
                }
                if (!values[norm]) {
                    values[norm] = s;
                }
            };

            (o.customFieldDefinitions || []).forEach(f => {
                if (!f?.label) return;
                const rawVal = cf[f.id] !== undefined ? cf[f.id] : cf[f.label];
                addVal(f.label.trim(), rawVal);
            });

            Object.entries(cf).forEach(([k, v]) => {
                if (/^(field_|f_|\$|_)/i.test(k)) {
                    const mapped = labelMap.get(k.toLowerCase());
                    if (mapped) addVal(mapped, v);
                    return;
                }
                addVal(k.trim(), v);
            });

            if (o.customer) addVal('Customer Name', o.customer);
            if (o.phone) addVal('Phone Number', o.phone);
            if (o.product) addVal('Product Name', o.product);
            if (o.amount) addVal('Total Amount', o.amount);
            if (o.notes) addVal('Order Notes', o.notes);

            return values;
        };

        const extractedRows = orders.map(extractOrderExportFields);

        const rawInvStatus = (o) => {
            const st = o.inventoryStatus || o.inventoryDetails?.status || '';
            if ((!st || st === 'Pending Verification') && o.inventoryDetails?.submittedToPC) {
                return 'Completed';
            }
            return st || 'Pending Verification';
        };

        const baseColumns = [
            { header: 'Order ID', key: 'orderId', width: 16 },
            { header: 'Order Date', key: 'date', width: 16 },
            { header: 'Order Status', key: 'status', width: 15 },
            { header: 'Inventory Status', key: 'inventoryStatus', width: 20 },
            ...Array.from(dynamicColsMap.entries()).map(([normKey, headerLabel]) => ({
                header: headerLabel,
                key: `cf_${normKey}`,
                width: 20
            }))
        ];

        const imageColIndex = baseColumns.length;

        for (let imgIdx = 0; imgIdx < maxImagesCount; imgIdx++) {
            baseColumns.push({
                header: imgIdx === 0 ? 'image upload' : `image upload ${imgIdx + 1}`,
                key: `imageUpload_${imgIdx}`,
                width: 22
            });
        }

        worksheet.columns = baseColumns;

        // Format Header Row
        const headerRow = worksheet.getRow(1);
        headerRow.height = 28;
        headerRow.eachCell((cell) => {
            cell.font = { name: 'Calibri', size: 11, bold: true, color: { argb: 'FFFFFFFF' } };
            cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF0F3B4C' } };
            cell.alignment = { vertical: 'middle', horizontal: 'center' };
        });

        const imageBufferCache = new Map();
        const MAX_REMOTE_IMAGE_BYTES = 5 * 1024 * 1024;

        const resolveBackendImage = async (imgSource) => {
            if (!imgSource || typeof imgSource !== 'string') return null;
            const trimmed = imgSource.trim();
            if (!trimmed) return null;
            if (imageBufferCache.has(trimmed)) return imageBufferCache.get(trimmed);

            let result = null;
            if (trimmed.startsWith('data:image/')) {
                const matches = trimmed.match(/^data:image\/([a-zA-Z0-9.+-]+);base64,(.+)$/);
                if (matches) {
                    let ext = matches[1].toLowerCase();
                    if (ext === 'jpg') ext = 'jpeg';
                    if (['png', 'jpeg', 'gif'].includes(ext)) {
                        result = { buffer: Buffer.from(matches[2], 'base64'), extension: ext };
                    }
                }
            } else if (/^https?:\/\//i.test(trimmed)) {
                const controller = new AbortController();
                const timer = setTimeout(() => controller.abort(), 10000);
                try {
                    // For Cloudinary URLs, request a compact JPG thumbnail so export stays fast & light.
                    let fetchUrl = trimmed;
                    if (/res\.cloudinary\.com\/[^/]+\/image\/upload\//i.test(trimmed) && !/\/upload\/[^/]*(f_|w_)/i.test(trimmed)) {
                        fetchUrl = trimmed.replace('/image/upload/', '/image/upload/f_jpg,q_75,w_220,c_limit/');
                    }
                    const response = await fetch(fetchUrl, { signal: controller.signal });
                    if (response.ok) {
                        const contentType = String(response.headers.get('content-type') || '').toLowerCase();
                        const contentLength = Number(response.headers.get('content-length') || 0);
                        if (contentType.startsWith('image/') && (!contentLength || contentLength <= MAX_REMOTE_IMAGE_BYTES)) {
                            const arrayBuf = await response.arrayBuffer();
                            if (arrayBuf.byteLength > 0 && arrayBuf.byteLength <= MAX_REMOTE_IMAGE_BYTES) {
                                let ext = 'png';
                                if (contentType.includes('jpeg') || contentType.includes('jpg')) ext = 'jpeg';
                                else if (contentType.includes('gif')) ext = 'gif';
                                else if (contentType.includes('png')) ext = 'png';
                                result = { buffer: Buffer.from(arrayBuf), extension: ext };
                            }
                        }
                    }
                } finally {
                    clearTimeout(timer);
                }
            } else if (trimmed.startsWith('/uploads/') || trimmed.startsWith('uploads/')) {
                const localPath = path.join(__dirname, '..', '..', 'public', trimmed.replace(/^\/?/, ''));
                if (fs.existsSync(localPath)) {
                    const extRaw = path.extname(localPath).replace('.', '').toLowerCase();
                    const ext = extRaw === 'jpg' ? 'jpeg' : (['png', 'jpeg', 'gif'].includes(extRaw) ? extRaw : 'png');
                    result = { buffer: fs.readFileSync(localPath), extension: ext };
                }
            }

            imageBufferCache.set(trimmed, result);
            return result;
        };

        for (let i = 0; i < orders.length; i++) {
            const o = orders[i];
            const rowIndex = i + 1;

            const rowData = {
                orderId: o.orderId || o._id,
                date: o.createdAt ? new Date(o.createdAt).toLocaleDateString('en-IN') : (o.date || ''),
                status: o.status || 'Processing',
                inventoryStatus: rawInvStatus(o),
            };

            const vals = extractedRows[i] || {};
            dynamicColsMap.forEach((_, normKey) => {
                if (vals[normKey]) {
                    rowData[`cf_${normKey}`] = vals[normKey];
                }
            });

            const row = worksheet.addRow(rowData);
            row.height = 30;
            row.alignment = { vertical: 'middle', horizontal: 'left' };

            const currentImages = orderImagesList[i] || [];
            if (currentImages.length > 0) {
                row.height = 65; // Make cell tall enough to display all images clearly

                const resolvedImages = await Promise.all(
                    currentImages.map((imgSource, imgIdx) =>
                        resolveBackendImage(imgSource).catch((imgErr) => {
                            console.error(`[Orders] Export image ${imgIdx + 1} fetch error:`, imgErr.message || imgErr);
                            return null;
                        })
                    )
                );

                for (let imgIdx = 0; imgIdx < resolvedImages.length; imgIdx++) {
                    const resolved = resolvedImages[imgIdx];
                    if (!resolved?.buffer) continue;
                    try {
                        const imgId = workbook.addImage({
                            buffer: resolved.buffer,
                            extension: resolved.extension
                        });
                        worksheet.addImage(imgId, {
                            tl: { col: imageColIndex + imgIdx, row: rowIndex },
                            ext: { width: 55, height: 55 },
                            editAs: 'oneCell'
                        });
                    } catch (imgErr) {
                        console.error(`[Orders] Export image ${imgIdx + 1} embed error:`, imgErr);
                    }
                }
            }
        }

        const buffer = await workbook.xlsx.writeBuffer();
        res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
        res.setHeader('Content-Disposition', `attachment; filename="msj_orders_with_images_${new Date().toISOString().slice(0, 10)}.xlsx"`);
        res.send(buffer);

    } catch (error) {
        console.error('Export Orders Excel Error:', error);
        return res.status(500).json({
            success: false,
            message: 'Failed to export orders to Excel.',
            error: error.message
        });
    }
};

module.exports = {
    createOrderForm,
    getOrderForms,
    getOrderFormById,
    updateOrderForm,
    deleteOrderFormField,
    deleteOrderForm,
    getDeletedOrderForms,
    restoreOrderForm,
    permanentDeleteOrderForm,
    getNextOrderId,
    getWorkflowOptions,
    createOrder,
    getOrders,
    getOrderById,
    updateOrder,
    updateOrderJobCard,
    deleteOrderJobCard,
    getDeletedJobCards,
    restoreOrderJobCard,
    permanentDeleteJobCard,
    generateOrderReceipt,
    deleteOrder,
    getDeletedOrders,
    restoreOrder,
    permanentDeleteOrder,
    verifyInventory,
    importOrdersExcel,
    exportOrdersExcel
};
