const express = require('express');
const router = express.Router();
const multer = require('multer');
const authenticateUser = require('../middleware/authenticateUser');
const requireModuleAccess = require('../middleware/requireModuleAccess');

const {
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
} = require('../controller/Orders');

const upload = multer({
    storage: multer.memoryStorage(),
    limits: { fileSize: 10 * 1024 * 1024 },
    fileFilter: (req, file, cb) => {
        if (!/\.(xlsx|xls|csv)$/i.test(file.originalname)) {
            return cb(new Error('Only Excel or CSV files (.xlsx, .xls, .csv) are allowed.'));
        }
        cb(null, true);
    }
});

router.use(authenticateUser);

// Order Form Template Routes (must be declared before /:id)
router.post('/forms', requireModuleAccess('order-forms', 'create'), createOrderForm);
router.get('/forms/deleted', requireModuleAccess('ex-orders', 'view'), getDeletedOrderForms);
router.get('/forms', requireModuleAccess(['order-forms', 'orders'], 'view'), getOrderForms);
router.get('/forms/:id', requireModuleAccess(['order-forms', 'orders'], 'view'), getOrderFormById);
router.put('/forms/:id', requireModuleAccess('order-forms', 'edit'), updateOrderForm);
router.post('/forms/:id/restore', requireModuleAccess('ex-orders', 'approve'), restoreOrderForm);
router.delete('/forms/deleted/:id', requireModuleAccess('ex-orders', 'delete'), permanentDeleteOrderForm);
router.delete('/forms/:id/fields/:fieldId', requireModuleAccess('order-forms', 'delete'), deleteOrderFormField);
router.delete('/forms/:id', requireModuleAccess('order-forms', 'delete'), deleteOrderForm);

// Orders Routes
router.get('/next-id', requireModuleAccess('orders', 'view'), getNextOrderId);
router.get('/workflow-options', requireModuleAccess(['orders', 'orders-view', 'order-inventory', 'inventory'], 'view'), getWorkflowOptions);
router.post('/add', requireModuleAccess('orders', 'create'), createOrder);
router.post('/import-excel', requireModuleAccess('orders', 'import'), upload.single('file'), importOrdersExcel);
router.get('/export-excel', requireModuleAccess(['orders', 'orders-view'], 'export'), exportOrdersExcel);
router.post('/export-excel', requireModuleAccess(['orders', 'orders-view'], 'export'), exportOrdersExcel);
router.get('/', requireModuleAccess('orders', 'view'), getOrders);
router.get('/deleted', requireModuleAccess('ex-orders', 'view'), getDeletedOrders);
router.get('/job-cards/deleted', getDeletedJobCards);
router.post('/:id/restore', requireModuleAccess('ex-orders', 'approve'), restoreOrder);
router.delete('/deleted/:id', requireModuleAccess('ex-orders', 'delete'), permanentDeleteOrder);
router.get('/:id', requireModuleAccess(['orders', 'orders-view'], 'view'), getOrderById);
router.put('/:id/job-card', requireModuleAccess(['job-card', 'orders'], ['create', 'edit', 'approve']), updateOrderJobCard);
router.delete('/:id/job-card', requireModuleAccess('job-card', 'delete'), deleteOrderJobCard);
router.post('/:id/job-card/restore', requireModuleAccess(['job-card', 'ex-orders'], 'approve'), restoreOrderJobCard);
router.delete('/:id/job-card/deleted/:deletedJobCardId', requireModuleAccess('ex-orders', 'delete'), permanentDeleteJobCard);
router.post('/:id/receipt', requireModuleAccess('receipts', 'create'), generateOrderReceipt);
router.put('/:id', requireModuleAccess(['orders', 'orders-view'], 'edit'), updateOrder);
router.put('/:id/inventory', requireModuleAccess(['order-inventory', 'inventory', 'orders'], ['edit', 'approve']), verifyInventory);
router.post('/:id/inventory-verify', requireModuleAccess(['order-inventory', 'inventory', 'orders'], ['edit', 'approve']), verifyInventory);
router.delete('/:id', requireModuleAccess(['orders', 'orders-view'], 'delete'), deleteOrder);

module.exports = router;
