const cron = require("node-cron");

const Tasks = require("../models/taskmodel");
const ChecklistOccurrence = require("../models/checklistOccurrence");
const Notification = require("../models/notificationModel");
const Users = require("../models/usermodel");
const { notifyTaskEvent } = require("../comman/notificationService");
const { isWithinWorkingHours } = require("../utils/checklistTiming");

const createAndSend = async ({
    task,
    type,
    title,
    message,
    recipients = [task.assignedTo]
}) => {
    const uniqueRecipients = [...new Set(
        recipients.filter(Boolean).map(recipient => String(recipient._id || recipient))
    )];

    for (const recipient of uniqueRecipients) {
        try {
            await Notification.create({
                recipient,
                task: task._id,
                title,
                message,
                type
            });

            console.log(`${type} notification sent for task ${task.taskId}`);

            const recipientUser = await Users.findById(recipient)
                .select("_id name email emailNotificationsEnabled")
                .lean();
            if (recipientUser) {
                await notifyTaskEvent({
                    task,
                    eventType: type === "task_overdue" ? "overdue" : "reminder",
                    customRecipients: [recipientUser],
                    createInApp: false
                });
            }
        } catch (error) {
            if (error.code !== 11000) {
                console.error("Reminder error:", error);
            }
        }
    }
};

const checkTaskReminders = async () => {
    try {
        const now = new Date();
        const inWorkingHours = isWithinWorkingHours(now);
        const latestReminderDueAt = new Date(now.getTime() + 24 * 60 * 60 * 1000);
        const reminderFilter = {
            assignedTo: { $ne: null },
            status: { $nin: ["Completed", "completed", "Cancelled", "cancelled"] },
            $or: [
                { dueAt: { $lte: latestReminderDueAt } },
                { dueAt: null, dueDate: { $lte: latestReminderDueAt } }
            ]
        };
        const standardTaskFilter = inWorkingHours
            ? reminderFilter
            : { ...reminderFilter, checklistId: null };
        const [activeStandardTasks, activeChecklistOccurrences] = await Promise.all([
            Tasks.find(standardTaskFilter).lean(),
            inWorkingHours ? ChecklistOccurrence.find(reminderFilter).lean() : Promise.resolve([])
        ]);
        const activeTasks = [...activeStandardTasks, ...activeChecklistOccurrences];
        let pcTeamRecipients = null;

        for (const task of activeTasks) {
            const [dueHours, dueMinutes] = String(task.dueTime || "11:00").split(":").map(Number);
            const dueAt = task.dueAt || (
                task.dueDate && Number.isInteger(dueHours) && Number.isInteger(dueMinutes)
                    ? new Date(Date.UTC(
                        task.dueDate.getUTCFullYear(),
                        task.dueDate.getUTCMonth(),
                        task.dueDate.getUTCDate(),
                        dueHours,
                        dueMinutes
                    ) - 330 * 60000)
                    : null
            );

            if (!dueAt || Number.isNaN(dueAt.getTime())) continue;

            const reminderMinutesBefore = task.reminderMinutesBefore === undefined
                ? 15
                : task.reminderMinutesBefore;

            if (reminderMinutesBefore !== null) {
                const reminderAt = new Date(
                    dueAt.getTime() - reminderMinutesBefore * 60 * 1000
                );
                const reminderWindowEnd = reminderMinutesBefore === 0
                    ? new Date(dueAt.getTime() + 5 * 60 * 1000)
                    : dueAt;

                if (reminderAt <= now && now < reminderWindowEnd) {
                    await createAndSend({
                        task,
                        type: "task_reminder",
                        title: "Task Reminder",
                        message: `Your task "${task.title}" is due ${reminderMinutesBefore === 0
                            ? "now"
                            : `in ${reminderMinutesBefore} minutes`}.`
                    });
                }
            }

            const overdueAt = task.checklistId
                ? new Date(dueAt.getTime() + 30 * 60 * 1000)
                : dueAt;

            if (overdueAt <= now) {
                const recipients = [task.assignedTo, ...(task.notifyPCTeamUsersWhenDue || [])];
                if (!task.notifyPCTeamUsersWhenDue?.length && task.notifyPCTeamWhenDue) {
                    if (pcTeamRecipients === null) {
                        pcTeamRecipients = await Users.find({ department: /^pc$/i }).select("_id");
                    }
                    recipients.push(...pcTeamRecipients);
                }
                await createAndSend({
                    task,
                    type: "task_overdue",
                    title: "Task Overdue",
                    message: `The task "${task.title}" is overdue. Please complete it.`,
                    recipients
                });
            }
        }

    } catch (error) {
        console.error("Task reminder cron error:", error);
    }
};

let isReminderJobRunning = false;

const startTaskReminderCron = () => {
    // Run every 1 minute so reminders and overdue notifications fire on time.
    cron.schedule("* * * * *", async () => {
        if (isReminderJobRunning) return;
        isReminderJobRunning = true;
        try {
            await checkTaskReminders();
        } finally {
            isReminderJobRunning = false;
        }
    });

    console.log("Task reminder cron started (every 1 minute).");
};

module.exports = {
    startTaskReminderCron,
    checkTaskReminders
};