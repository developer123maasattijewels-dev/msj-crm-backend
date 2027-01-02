require('dotenv').config({ path: require('path').join(__dirname, '.env') });

const http = require('http')
const path = require('path')
const zlib = require('zlib')
const express = require('express')
const cors = require('cors')
const connectDB = require('./src/config/db')
const router = require('./src/routes/leadsroutes')
const Userroute = require('./src/routes/userroutes')
const Taskroute = require('./src/routes/taskroutes')
const Ticketroute = require('./src/routes/ticketroutes')
const categories = require('./src/routes/categoriesroutes')
const notification = require('./src/routes/notificationRoutes')
const interview = require('./src/routes/interview')
const accessRoutes = require("./src/routes/access");
const checklists = require('./src/routes/checklistRoutes')
const profileRoutes = require('./src/routes/profileRoutes')
const { startTaskReminderCron } = require('./src/cronjob/taskReminder')
const { startChecklistScheduler } = require('./src/cronjob/checklistScheduler')
const chatRoutes = require('./src/routes/chatRoutes')
const messageRoutes = require('./src/routes/MessageRoutes')
const { initSocket } = require('./src/sockets/socket')
const orderRoutes = require('./src/routes/orders')
const followupRoutes = require('./src/routes/followups')
const pcFollowUpRoutes = require('./src/routes/pcFollowUpRoutes')
const employeeRoutes = require('./src/routes/employeeRoutes')
const userActivityRoutes = require('./src/routes/userActivityRoutes')

const partyRoutes = require('./src/routes/partyRoutes')
const paymentAccountRoutes = require('./src/routes/paymentAccountRoutes')

const app = express()
app.use(express.json({ limit: '25mb' }))
app.use(express.urlencoded({ limit: '25mb', extended: true }))
const allowedOrigins = String(process.env.CLIENT_URL || '')
    .split(',')
    .map(origin => origin.trim())
    .filter(Boolean)
app.use(cors(
    allowedOrigins.length
        ? { origin: allowedOrigins, credentials: true, exposedHeaders: ['Date'] }
        : { exposedHeaders: ['Date'] }
))
app.use((req, res, next) => {
    const acceptEncoding = String(req.headers['accept-encoding'] || '');
    if (!acceptEncoding.includes('gzip')) return next();

    const originalJson = res.json.bind(res);
    res.json = (body) => {
        if (res.headersSent) return originalJson(body);
        let payload;
        try {
            payload = JSON.stringify(body);
        } catch {
            return originalJson(body);
        }
        if (!payload || payload.length < 1024) {
            return originalJson(body);
        }
        zlib.gzip(Buffer.from(payload, 'utf8'), (err, compressed) => {
            if (err || res.headersSent) {
                return originalJson(body);
            }
            res.setHeader('Content-Encoding', 'gzip');
            res.setHeader('Vary', 'Accept-Encoding');
            res.setHeader('Content-Type', 'application/json; charset=utf-8');
            res.setHeader('Content-Length', compressed.length);
            return res.end(compressed);
        });
        return res;
    };
    return next();
});
app.use('/uploads', express.static(path.join(__dirname, 'public', 'Uploads')))

app.get('/server-time', (_req, res) => {
    const now = new Date()
    const parts = Object.fromEntries(
        new Intl.DateTimeFormat('en-GB', {
            timeZone: 'Asia/Kolkata',
            year: 'numeric',
            month: '2-digit',
            day: '2-digit'
        })
            .formatToParts(now)
            .filter(part => part.type !== 'literal')
            .map(part => [part.type, part.value])
    )
    res.setHeader('Cache-Control', 'no-store')
    return res.json({
        success: true,
        serverTime: now.toISOString(),
        todayISO: `${parts.year}-${parts.month}-${parts.day}`
    })
})

connectDB()


app.use('/leads', router)
app.use('/users', Userroute)
app.use('/task', Taskroute)
app.use('/ticket', Ticketroute)
app.use('/categories', categories)
app.use('/notification', notification)
app.use('/interview', interview)
app.use('/checklists', checklists)

app.use("/access", accessRoutes);
app.use("/profile", profileRoutes);
app.use('/chat', chatRoutes);
app.use('/messages', messageRoutes);
app.use('/order', orderRoutes)
app.use('/followup' , followupRoutes)
app.use('/pc-followup', pcFollowUpRoutes)
app.use('/employee', employeeRoutes)
app.use('/employees', employeeRoutes)
app.use('/activity', userActivityRoutes)

app.use('/parties', partyRoutes)
app.use('/payment-accounts', paymentAccountRoutes)

const server = http.createServer(app)
try {
    initSocket(server)
} catch (socketInitErr) {
    console.error('Socket.io initialization warning:', socketInitErr.message)
}

server.listen(5000, '0.0.0.0', () => {
    console.log('server is running on port 5000')
    startTaskReminderCron()
    startChecklistScheduler()
})
