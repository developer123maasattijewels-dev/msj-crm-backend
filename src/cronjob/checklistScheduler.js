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

const generateOccurrence = async (checklist, dateKey, todayKey, now) => {
    const occurrenceKey = `${checklist._id}:${dateKey}`;
    const dueAt = makeDueAt(dateKey, checklist.reminderStartingTime);
    const isToday = dateKey === todayKey;
    const nowParts = getIstParts(now);
    const withinWindow = Boolean(nowParts) && isWithinWorkingHours(now);
    const reachedTime = hasReachedConfiguredTime(checklist.reminderStartingTime, now);
    const shouldNotifyNow = isToday && withinWindow && reachedTime;
    const deferNotification = isToday && !shouldNotifyNow && Boolean(nowParts) && nowParts.totalMinutes <= WORKING_END_MINUTES;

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
            reminderMinutesBefore: null,
            priority: checklist.priority,
            status: "Pending",
            checklistId: checklist._id,
            checklistOccurrenceKey: occurrenceKey,
            dueNotificationPending: deferNotification,
            dueNotificationSentAt: shouldNotifyNow ? now : null
        });
        console.log(`Recurring checklist task created: ${occurrenceKey}`);
        if (shouldNotifyNow) {
            const notifyResult = await notifyChecklistEvent({
                checklist,
                eventType: "due",
                task: createdTask
            });
            if (notifyResult?.email?.skipped) {
                console.warn(`Checklist due email skipped for ${occurrenceKey}: ${notifyResult.email.reason}`);
            } else if (notifyResult?.email?.failed > 0) {
                console.error(`Checklist due email failed for ${occurrenceKey}:`, notifyResult.email.errors);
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

        try {
            const notifyResult = await notifyChecklistEvent({
                checklist,
                eventType: "due",
                task: claimed
            });
            if (notifyResult?.email?.skipped) {
                console.warn(`Deferred checklist due email skipped for ${occ._id}: ${notifyResult.email.reason}`);
            } else if (notifyResult?.email?.failed > 0) {
                console.error(`Deferred checklist due email failed for ${occ._id}:`, notifyResult.email.errors);
            }
        } catch (error) {
            console.error(`Deferred checklist notification failed for ${occ._id}:`, error);
        }
    }

    if (staleIds.length) {
        await ChecklistOccurrence.updateMany(
            { _id: { $in: staleIds }, dueNotificationPending: true },
            { $set: { dueNotificationPending: false } }
        );
    }
};

const processChecklist = async (checklist, todayKey, now) => {
    const startKey = getDateKey(checklist.plannedDate);
    const lastProcessedKey = getDateKey(checklist.lastProcessedDate);
    let dateKey = lastProcessedKey ? addDays(lastProcessedKey, 1) : todayKey;
    if (dateKey < startKey) dateKey = startKey;

    while (dateKey <= todayKey) {
        if (isScheduledOn(checklist, dateKey)) {
            await generateOccurrence(checklist, dateKey, todayKey, now);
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

let isSchedulerRunning = false;

const generateDueChecklistTasks = async () => {
    if (isSchedulerRunning) return;
    isSchedulerRunning = true;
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
                await processChecklist(checklist, todayKey, now);
            } catch (error) {
                console.error(`Recurring checklist scheduler failed for ${checklist._id}:`, error);
            }
        }

        if (isWithinWorkingHours(now)) {
            try {
                await dispatchPendingDueNotifications(todayKey, now);
            } catch (error) {
                console.error("Deferred checklist notification dispatch failed:", error);
            }
        }
    } finally {
        isSchedulerRunning = false;
    }
};

const startChecklistScheduler = () => {
    cron.schedule("* * * * *", generateDueChecklistTasks, { timezone });
    generateDueChecklistTasks().catch(error => {
        console.error("Checklist scheduler startup run failed:", error);
    });
    console.log("Checklist scheduler started (every 1 minute).");
};

module.exports = {
    startChecklistScheduler,
    generateDueChecklistTasks,
    isScheduledOn
};
