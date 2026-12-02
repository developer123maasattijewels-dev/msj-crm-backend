require('dotenv').config({ path: require('path').join(__dirname, '.env') });

const http = require('http')
const path = require('path')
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
const employeeRoutes = require('./src/routes/employeeRoutes')
const userActivityRoutes = require('./src/routes/userActivityRoutes')
const accountsRoutes = require('./src/routes/accountsRoutes')
const dispatchRoutes = require('./src/routes/dispatchRoutes')
const partyRoutes = require('./src/routes/partyRoutes')

const app = express()
app.use(express.json({ limit: '50mb' }))
app.use(express.urlencoded({ limit: '50mb', extended: true }))
app.use(cors())
app.use('/uploads', express.static(path.join(__dirname, 'public', 'Uploads')))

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
app.use('/employee', employeeRoutes)
app.use('/employees', employeeRoutes)
app.use('/activity', userActivityRoutes)
app.use('/accounts', accountsRoutes)
app.use('/dispatch', dispatchRoutes)
app.use('/parties', partyRoutes)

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
