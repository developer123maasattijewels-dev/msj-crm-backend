const cron = require("node-cron");
const Checklists = require("../models/cheacklist");
const ChecklistOccurrence = require("../models/checklistOccurrence");
const { notifyChecklistEvent } = require("../comman/notificationService");
const {
    CHECKLIST_TIMEZONE,
    WORKING_END_MINUTES,
    getIstDateKey,
    getIstParts,
    isWithinWorkingHours,
    hasReachedConfiguredTime
} = require("../utils/checklistTiming");

const timezone = CHECKLIST_TIMEZONE;

const getDateKey = value => {
    if (typeof value === "string" && /^\d{4}-\d{2}-\d{2}/.test(value)) {
        return value.slice(0, 10);
    }
    if (!value) return null;
    return getIstDateKey(value);
};

const getTodayKey = () => getIstDateKey(new Date());

const addDays = (dateKey, amount) => {
    const date = new Date(`${dateKey}T00:00:00.000Z`);
    date.setUTCDate(date.getUTCDate() + amount);
    return date.toISOString().slice(0, 10);
};

const daysInMonth = (year, month) => new Date(Date.UTC(year, month + 1, 0)).getUTCDate();

const isHolidayDate = (dateKey) => {
    const date = new Date(`${dateKey}T00:00:00.000Z`);
    return date.getUTCDay() === 0;
};

const isScheduledOn = (checklist, dateKey) => {
    const startKey = getDateKey(checklist.plannedDate);
    if (!startKey || dateKey < startKey) return false;
    if (checklist.skipChecklistOnHolidays && isHolidayDate(dateKey)) return false;

    const date = new Date(`${dateKey}T00:00:00.000Z`);
    const start = new Date(`${startKey}T00:00:00.000Z`);
    const frequency = checklist.frequency;

    if (frequency === "One Time") return dateKey === startKey;
    if (frequency === "Daily") return true;
    if (frequency === "Weekly") {
        return Array.isArray(checklist.weeklyDays) &&
            checklist.weeklyDays.map(Number).includes(date.getUTCDay());
    }

    if (frequency === "Monthly" || frequency === "Quarterly") {
        const monthDifference = (date.getUTCFullYear() - start.getUTCFullYear()) * 12 +
            date.getUTCMonth() - start.getUTCMonth();
        if (frequency === "Quarterly" && monthDifference % 3 !== 0) return false;
        if (frequency === "Monthly" && monthDifference < 0) return false;

        const requestedDay = frequency === "Monthly"
            ? Number(checklist.monthlyDay)
            : start.getUTCDate();
        return date.getUTCDate() === Math.min(requestedDay, daysInMonth(date.getUTCFullYear(), date.getUTCMonth()));
    }

    if (frequency === "Yearly") {
        if (date.getUTCMonth() !== start.getUTCMonth()) return false;
        return date.getUTCDate() === Math.min(
            start.getUTCDate(),
            daysInMonth(date.getUTCFullYear(), date.getUTCMonth())
        );
    }

    if (frequency === "Custom") {
        const interval = Number(checklist.customIntervalDays);
        const elapsedDays = (date.getTime() - start.getTime()) / 86400000;
        return Number.isInteger(interval) && interval > 0 && elapsedDays % interval === 0;
    }

    return false;
};

const makeDueAt = (dateKey, time) => {
    const [hours, minutes] = String(time || "09:00").split(":").map(Number);
    if (!Number.isInteger(hours) || hours < 0 || hours > 23 ||
        !Number.isInteger(minutes) || minutes < 0 || minutes > 59) {
        throw new Error(`Invalid task time "${time}" for checklist.`);
    }
    const [year, month, day] = dateKey.split("-").map(Number);
    return new Date(Date.UTC(year, month - 1, day, hours, minutes) - 330 * 60000);
};

const sendDueNotificationAsync = async (checklist, task, label) => {
    const scheduledTime = checklist.reminderStartingTime || task?.dueTime || "09:00";
    const startedAt = getIstParts(new Date());
    const dispatchedAtLabel = startedAt
        ? `${String(startedAt.hour).padStart(2, "0")}:${String(startedAt.minute).padStart(2, "0")}:${String(startedAt.second).padStart(2, "0")} IST`
        : new Date().toISOString();

    try {
        const notifyResult = await notifyChecklistEvent({
            checklist,
            eventType: "due",
            task
        });
        if (notifyResult?.email?.skipped) {
            console.warn(`Checklist due email skipped for ${label} (scheduled ${scheduledTime}, at ${dispatchedAtLabel}): ${notifyResult.email.reason}`);
        } else if (notifyResult?.email?.failed > 0) {
            console.error(`Checklist due email failed for ${label} (scheduled ${scheduledTime}, at ${dispatchedAtLabel}):`, notifyResult.email.errors);
            if (task?._id) {
                await ChecklistOccurrence.updateOne(
                    { _id: task._id },
                    { $set: { dueNotificationPending: true, dueNotificationSentAt: null } }
                ).catch(() => {});
            }
        } else {
            console.log(`Checklist due email sent for ${label} (scheduled ${scheduledTime}, dispatched ${dispatchedAtLabel}).`);
        }
    } catch (error) {
        console.error(`Checklist due notification error for ${label}:`, error);
        if (task?._id) {
            await ChecklistOccurrence.updateOne(
                { _id: task._id },
                { $set: { dueNotificationPending: true, dueNotificationSentAt: null } }
            ).catch(() => {});
        }
    }
};

const runInBatches = async (items, batchSize, handler) => {
    for (let i = 0; i < items.length; i += batchSize) {
        const batch = items.slice(i, i + batchSize);
        await Promise.allSettled(batch.map(handler));
    }
};

const generateOccurrence = async (checklist, dateKey, todayKey, now, notificationQueue) => {
    const occurrenceKey = `${checklist._id}:${dateKey}`;
    const dueAt = makeDueAt(dateKey, checklist.reminderStartingTime);
    const isToday = dateKey === todayKey;
    const nowParts = getIstParts(now);
    const withinWindow = Boolean(nowParts) && isWithinWorkingHours(now);
    const reachedTime = hasReachedConfiguredTime(checklist.reminderStartingTime, now);
    const shouldNotifyNow = isToday && withinWindow && reachedTime;
    const deferNotification = isToday && !shouldNotifyNow;

    const reminderDays = Number(checklist.setReminderBeforeDays ?? checklist.remindBeforeDays ?? 0);
    const reminderMinutesBefore = checklist.setReminder && reminderDays === 0 ? 0 : null;

    try {
        const createdTask = await ChecklistOccurrence.create({
            title: checklist.taskName,
            description: checklist.message,
            instructions: checklist.message,
            assignedBy: checklist.assignedBy || "Checklist scheduler",
            assignedTo: checklist.assignedTo,
            assignPC: checklist.assignPC || null,
            notifyPCTeamUsersWhenDue: checklist.notifyMe ? checklist.notifyPCTeamUsersWhenDue : [],
            notifyPCTeamWhenDue: checklist.notifyMe && checklist.notifyPCTeamWhenDue,
            dueDate: new Date(`${dateKey}T00:00:00.000Z`),
            dueAt,
            dueTime: checklist.reminderStartingTime || "09:00",
            reminderMinutesBefore,
            priority: checklist.priority,
            status: "Pending",
            checklistId: checklist._id,
            checklistOccurrenceKey: occurrenceKey,
            dueNotificationPending: deferNotification,
            dueNotificationSentAt: shouldNotifyNow ? now : null
        });
        console.log(`Recurring checklist task created: ${occurrenceKey}`);
        if (shouldNotifyNow) {
            if (Array.isArray(notificationQueue)) {
                notificationQueue.push({ checklist, task: createdTask, label: occurrenceKey });
            } else {
                sendDueNotificationAsync(checklist, createdTask, occurrenceKey);
            }
        }
    } catch (error) {
        if (error.code === 11000) return;
        throw error;
    }
};

const dispatchPendingDueNotifications = async (todayKey, now) => {
    const pendingOccurrences = await ChecklistOccurrence.find({
        dueNotificationPending: true,
        status: { $nin: ["Completed", "Cancelled"] }
    }).lean();

    if (!pendingOccurrences.length) return;

    const checklistIds = [...new Set(pendingOccurrences.map(occ => String(occ.checklistId)).filter(Boolean))];
    const checklists = await Checklists.find({ _id: { $in: checklistIds } }).lean();
    const checklistMap = new Map(checklists.map(item => [String(item._id), item]));
    const staleIds = [];
    const readyToSend = [];

    for (const occ of pendingOccurrences) {
        const occDateKey = getDateKey(occ.dueDate);
        const checklist = checklistMap.get(String(occ.checklistId));

        if (
            !checklist ||
            checklist.isActive === false ||
            occDateKey !== todayKey ||
            (checklist.skipChecklistOnHolidays && isHolidayDate(occDateKey))
        ) {
            staleIds.push(occ._id);
            continue;
        }

        if (!hasReachedConfiguredTime(checklist.reminderStartingTime, now)) {
            continue;
        }

        const claimed = await ChecklistOccurrence.findOneAndUpdate(
            { _id: occ._id, dueNotificationPending: true },
            { $set: { dueNotificationPending: false, dueNotificationSentAt: now } },
            { new: true }
        ).lean();

        if (!claimed) continue;

        readyToSend.push({ checklist, task: claimed, label: String(occ._id) });
    }

    if (staleIds.length) {
        await ChecklistOccurrence.updateMany(
            { _id: { $in: staleIds }, dueNotificationPending: true },
            { $set: { dueNotificationPending: false } }
        );
    }

    if (readyToSend.length) {
        // Dispatch in parallel batches without blocking the occurrence scheduler loop.
        runInBatches(readyToSend, 5, ({ checklist, task, label }) =>
            sendDueNotificationAsync(checklist, task, label)
        ).catch((error) => {
            console.error("Deferred checklist notification batch failed:", error);
        });
    }
};

const processChecklist = async (checklist, todayKey, now, notificationQueue) => {
    const startKey = getDateKey(checklist.plannedDate);
    const lastProcessedKey = getDateKey(checklist.lastProcessedDate);
    let dateKey = lastProcessedKey ? addDays(lastProcessedKey, 1) : todayKey;
    if (dateKey < startKey) dateKey = startKey;

    while (dateKey <= todayKey) {
        if (isScheduledOn(checklist, dateKey)) {
            await generateOccurrence(checklist, dateKey, todayKey, now, notificationQueue);
        }
        dateKey = addDays(dateKey, 1);
    }

    if (!lastProcessedKey || lastProcessedKey < todayKey) {
        await Checklists.updateOne(
            { _id: checklist._id },
            { $set: { lastProcessedDate: new Date(`${todayKey}T00:00:00.000Z`) } }
        );
    }
};

let isOccurrenceJobRunning = false;
let isDispatchJobRunning = false;
let exactMinuteTimer = null;

const runPendingDispatchOnly = async () => {
    if (isDispatchJobRunning) return;
    isDispatchJobRunning = true;
    try {
        const now = new Date();
        if (!isWithinWorkingHours(now)) return;
        const todayKey = getTodayKey();
        await dispatchPendingDueNotifications(todayKey, now);
    } catch (error) {
        console.error("Deferred checklist notification dispatch failed:", error);
    } finally {
        isDispatchJobRunning = false;
    }
};

const generateDueChecklistTasks = async () => {
    // Always fire due notifications immediately without waiting for checklist scanning.
    runPendingDispatchOnly();

    if (isOccurrenceJobRunning) return;
    isOccurrenceJobRunning = true;
    const notificationQueue = [];
    try {
        const now = new Date();
        const todayKey = getTodayKey();
        const checklists = await Checklists.find({
            isActive: { $ne: false },
            frequency: { $in: ["One Time", "Daily", "Weekly", "Monthly", "Quarterly", "Yearly", "Custom"] },
            plannedDate: { $ne: null, $lte: new Date(`${todayKey}T23:59:59.999Z`) },
            assignedTo: { $ne: null }
        }).lean();

        for (const checklist of checklists) {
            try {
                await processChecklist(checklist, todayKey, now, notificationQueue);
            } catch (error) {
                console.error(`Recurring checklist scheduler failed for ${checklist._id}:`, error);
            }
        }

        if (notificationQueue.length) {
            runInBatches(notificationQueue, 5, ({ checklist, task, label }) =>
                sendDueNotificationAsync(checklist, task, label)
            ).catch((error) => {
                console.error("Checklist due notification batch failed:", error);
            });
        }
    } finally {
        isOccurrenceJobRunning = false;
    }
};

const scheduleExactMinuteTick = () => {
    if (exactMinuteTimer) clearTimeout(exactMinuteTimer);
    const now = Date.now();
    // Aim for 150ms past the next exact minute boundary so HH:MM checks never fire 10ms early.
    const delayMs = 60000 - (now % 60000) + 150;
    exactMinuteTimer = setTimeout(() => {
        generateDueChecklistTasks().catch(error => {
            console.error("Checklist exact-minute tick failed:", error);
        });
        scheduleExactMinuteTick();
    }, delayMs);
    if (typeof exactMinuteTimer.unref === "function") {
        exactMinuteTimer.unref();
    }
};

const startChecklistScheduler = () => {
    // Primary exact-minute aligned timer for on-the-dot HH:MM delivery.
    scheduleExactMinuteTick();
    // Safety-net cron in case the timer is ever interrupted.
    cron.schedule("* * * * *", generateDueChecklistTasks, { timezone });
    generateDueChecklistTasks().catch(error => {
        console.error("Checklist scheduler startup run failed:", error);
    });
    console.log("Checklist scheduler started (exact-minute aligned, every 1 minute).");
};

module.exports = {
    startChecklistScheduler,
    generateDueChecklistTasks,
    isScheduledOn
};
