const mongoose = require("mongoose");
const Users = require("../models/usermodel");
const ActivityNotification = require("../models/activityNotificationModel");
const { sendNotificationEmail, isValidEmail } = require("./emailsender");

const STOP_WORDS = new Set(["and", "or", "the", "of", "for", "team", "department", "dept"]);

const DEPT_SYNONYM_GROUPS = [
    ["it", "mis", "development", "tech", "software", "support"],
    ["hr", "employees", "administration", "hiring", "talent", "payroll"],
    ["inventory", "stores", "store", "bullion", "vault", "stock"],
    ["production", "casting", "workshop", "manufacturing"],
    ["purchase", "vendors", "procurement", "po"],
    ["finance", "accounts", "billing", "gst"],
    ["quality", "qc", "control", "inspector"],
    ["dispatch", "logistics", "courier"],
    ["sales", "crm", "telecaller"],
    ["maintenance", "maintainance", "maintainence", "maint", "assets", "repair", "repairs"],
    ["pc"]
];

const tokenizeDepartment = (value) =>
    String(value || "")
        .toLowerCase()
        .replace(/[^a-z0-9\s]/g, " ")
        .split(/\s+/)
        .filter((token) => token && !STOP_WORDS.has(token));

const departmentsMatch = (targetDept, userDept) => {
    const a = String(targetDept || "").trim().toLowerCase();
    const b = String(userDept || "").trim().toLowerCase();
    if (!a || !b) return false;
    if (a === b) return true;

    const tokensA = tokenizeDepartment(a);
    const tokensB = tokenizeDepartment(b);
    if (!tokensA.length || !tokensB.length) return false;

    if (tokensA.some((t) => tokensB.includes(t))) {
        return true;
    }

    return DEPT_SYNONYM_GROUPS.some(
        (group) =>
            tokensA.some((t) => group.includes(t)) &&
            tokensB.some((t) => group.includes(t))
    );
};

const cleanPersonName = (identifier) =>
    String(identifier || "")
        .split("·")[0]
        .replace(/\([^)]*\)/g, "")
        .trim();

const escapeRegex = (value) =>
    String(value || "").replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

const USER_SELECT = "_id name email department designation role emailNotificationsEnabled";

const findUsersByIdentifier = async (identifier) => {
    const raw = String(identifier || "").trim();
    if (!raw || /^unassigned$/i.test(raw)) return [];

    if (mongoose.isValidObjectId(raw)) {
        const byId = await Users.findById(raw).select(USER_SELECT).lean().catch(() => null);
        return byId ? [byId] : [];
    }

    if (isValidEmail(raw)) {
        const byEmail = await Users.find({ email: raw.toLowerCase() }).select(USER_SELECT).lean();
        if (byEmail.length) return byEmail;
    }

    const cleanedName = cleanPersonName(raw);
    if (!cleanedName) return [];

    const exactRegex = new RegExp(`^${escapeRegex(cleanedName)}$`, "i");
    const exactMatches = await Users.find({ name: exactRegex }).select(USER_SELECT).lean();
    if (exactMatches.length) return exactMatches;

    return [];
};

const findUsersByIds = async (ids = []) => {
    const validIds = [...new Set(ids.map(String).filter((id) => mongoose.isValidObjectId(id)))];
    if (!validIds.length) return [];
    return Users.find({ _id: { $in: validIds } }).select(USER_SELECT).lean();
};

const findUsersByDepartment = async (departmentName) => {
    const target = String(departmentName || "").trim();
    if (!target) return [];
    const allUsers = await Users.find({}).select(USER_SELECT).lean();
    return allUsers.filter((user) => departmentsMatch(target, user.department));
};

const normalizeCategoryValue = (value) =>
    String(value || "").trim().toLowerCase().replace(/\s+/g, " ");

const findUsersByDepartmentAndCategory = async (departmentName, categoryName = "") => {
    const deptUsers = await findUsersByDepartment(departmentName);
    const cat = normalizeCategoryValue(categoryName);
    if (!cat || cat === "all" || cat === "any") {
        return deptUsers;
    }
    return deptUsers.filter((user) => {
        const desig = normalizeCategoryValue(user.designation);
        return desig === cat;
    });
};

const findAdmins = async () =>
    Users.find({ role: /^admin$/i }).select(USER_SELECT).lean();

const deduplicateUsers = (userLists = []) => {
    const map = new Map();
    userLists.flat().forEach((user) => {
        if (user && user._id) {
            map.set(String(user._id), user);
        }
    });
    return [...map.values()];
};

const filterOutActor = (users = [], actorName = "") => {
    const cleanedActor = cleanPersonName(actorName).toLowerCase();
    if (!cleanedActor) return users;
    return users.filter(
        (u) =>
            cleanPersonName(u.name).toLowerCase() !== cleanedActor &&
            String(u.email || "").toLowerCase() !== cleanedActor
    );
};

const formatDateValue = (value) => {
    if (!value) return "";
    const parsed = new Date(value);
    if (Number.isNaN(parsed.getTime())) return String(value);
    return parsed.toLocaleDateString("en-IN", {
        day: "2-digit",
        month: "short",
        year: "numeric",
        timeZone: "Asia/Kolkata"
    });
};

const dispatchNotifications = async ({
    recipients = [],
    extraEmails = [],
    title,
    message,
    type,
    entityType = "system",
    entityId = "",
    route = "/dashboard",
    emailEyebrow,
    emailSubject,
    emailDetails = [],
    emailItems = [],
    footerNote,
    senderUserId,
    createInApp = true
}) => {
    const uniqueUsers = deduplicateUsers([recipients]);

    let inAppSent = 0;
    let inAppFailed = 0;

    if (createInApp && uniqueUsers.length && type) {
        const dbResults = await Promise.allSettled(
            uniqueUsers.map((user) =>
                ActivityNotification.create({
                    recipient: user._id,
                    title,
                    message,
                    type,
                    entityType,
                    entityId: String(entityId || ""),
                    route
                })
            )
        );
        dbResults.forEach((result) => {
            if (result.status === "fulfilled") {
                inAppSent += 1;
            } else {
                inAppFailed += 1;
                console.error("[NotificationService] In-app create error:", result.reason?.message || result.reason);
            }
        });
    }

    const userEmails = uniqueUsers
        .filter((user) => user.emailNotificationsEnabled !== false && isValidEmail(user.email))
        .map((user) => user.email.trim().toLowerCase());

    const combinedEmails = [
        ...new Set([
            ...userEmails,
            ...(Array.isArray(extraEmails) ? extraEmails : [extraEmails])
                .filter(isValidEmail)
                .map((e) => e.trim().toLowerCase())
        ])
    ];

    const baseUrl = String(process.env.FRONTEND_URL || "").replace(/\/$/, "");
    const actionUrl = baseUrl && route ? `${baseUrl}${route.startsWith("/") ? route : `/${route}`}` : "";

    const emailResult = await sendNotificationEmail({
        to: combinedEmails,
        subject: emailSubject || title,
        eyebrow: emailEyebrow || "WORKSPACE NOTIFICATION",
        title,
        message,
        details: emailDetails,
        items: emailItems,
        actionUrl,
        footerNote,
        senderUserId
    });

    if (emailResult?.skipped) {
        console.warn("[NotificationService] Email skipped:", emailResult.reason, {
            title,
            recipientCount: combinedEmails.length
        });
    } else if (emailResult?.failed > 0) {
        console.error("[NotificationService] Email send failures:", emailResult.errors);
    }

    return {
        recipients: uniqueUsers.length,
        inAppSent,
        inAppFailed,
        email: emailResult
    };
};

// ─── Domain Helpers ──────────────────────────────────────────────────────────

const notifyTicketEvent = async ({
    ticket,
    eventType = "created", // 'created' | 'po_created' | 'status_updated' | 'reply' | 'assigned'
    actorName = "",
    noteText = "",
    oldStatus = "",
    senderUserId
}) => {
    try {
        if (!ticket) return null;

        const targetDept = ticket.details?.targetDepartment || ticket.department || "";
        const hiringDept = ticket.details?.hiringDepartment || "";

        const [assigneeUsers, requesterUsers, adminUsers, maintenanceUsers, deptUsers] = await Promise.all([
            findUsersByIdentifier(ticket.assignee),
            findUsersByIdentifier(ticket.requesterEmail || ticket.requester),
            findAdmins(),
            findUsersByDepartment("Maintenance"),
            !ticket.assignee || /^unassigned$/i.test(ticket.assignee)
                ? Promise.all([
                      findUsersByDepartment(targetDept),
                      hiringDept ? findUsersByDepartment(hiringDept) : Promise.resolve([])
                  ]).then(([a, b]) => deduplicateUsers([a, b]))
                : Promise.resolve([])
        ]);

        const extraEmails = [];
        if (isValidEmail(ticket.requesterEmail)) {
            extraEmails.push(ticket.requesterEmail);
        }

        let recipients = [];
        let type = "ticket_created";
        let eyebrow = "TICKET NOTIFICATION";
        let title = `New Ticket Generated: ${ticket.ticketNumber || ticket._id}`;
        let message = `${ticket.requester || "A team member"} created a ${ticket.type || "support"} ticket.`;

        if (eventType === "po_created" || (eventType === "created" && ticket.type === "po")) {
            type = "po_created";
            eyebrow = "PURCHASE ORDER NOTIFICATION";
            title = `New Purchase Order: ${ticket.ticketNumber || ticket.details?.poNumber || ""}`.trim();
            message = `${ticket.requester || "A team member"} raised a Purchase Order (${ticket.subject || "PO"}).`;
            const purchaseUsers = await findUsersByDepartment("Purchase & Vendors");
            recipients = deduplicateUsers([assigneeUsers, requesterUsers, deptUsers, purchaseUsers, maintenanceUsers, adminUsers]);
        } else if (eventType === "created") {
            type = "ticket_created";
            eyebrow = ticket.type === "demand" ? "DEMAND TICKET NOTIFICATION" : "TICKET NOTIFICATION";
            title = `New Ticket Generated: ${ticket.ticketNumber || ""} — ${ticket.subject || "Support Request"}`;
            message = `${ticket.requester || "A team member"} generated a ${ticket.priority || "Medium"} priority ticket for ${targetDept || ticket.department}.`;
            recipients = deduplicateUsers([assigneeUsers, requesterUsers, deptUsers, maintenanceUsers, adminUsers]);
        } else if (eventType === "status_updated") {
            type = "ticket_updated";
            eyebrow = "TICKET STATUS UPDATE";
            title = `Ticket ${ticket.ticketNumber || ""} Updated to ${ticket.status}`;
            message = `${actorName || "Support Team"} updated ticket "${ticket.subject || ticket.ticketNumber}"${oldStatus ? ` from "${oldStatus}"` : ""} to "${ticket.status}".`;
            recipients = filterOutActor(deduplicateUsers([requesterUsers, assigneeUsers, maintenanceUsers, adminUsers]), actorName);
            if (!recipients.length) {
                recipients = deduplicateUsers([requesterUsers, assigneeUsers, maintenanceUsers]);
            }
        } else if (eventType === "reply") {
            type = "ticket_reply";
            eyebrow = "TICKET REPLY";
            title = `New Reply on Ticket ${ticket.ticketNumber || ""}`;
            message = `${actorName || "Team Member"} posted a reply on "${ticket.subject || ticket.ticketNumber}":\n\n"${noteText}"`;
            recipients = filterOutActor(deduplicateUsers([requesterUsers, assigneeUsers, maintenanceUsers]), actorName);
        } else if (eventType === "assigned") {
            type = "ticket_assigned";
            eyebrow = "TICKET ASSIGNMENT";
            title = `Ticket Assigned: ${ticket.ticketNumber || ""} — ${ticket.subject || ""}`;
            message = `Ticket "${ticket.subject || ticket.ticketNumber}" has been assigned to ${ticket.assignee}.`;
            recipients = deduplicateUsers([assigneeUsers, requesterUsers, maintenanceUsers]);
        }

        const items =
            ticket.details?.demandItems ||
            ticket.details?.storeItems ||
            [];

        const d = ticket.details || {};
        const typeSpecificDetails = [];
        if (ticket.type === "hiring") {
            if (d.designation) typeSpecificDetails.push({ label: "Designation / Role", value: d.designation });
            if (d.hiringDepartment) typeSpecificDetails.push({ label: "Hiring Department", value: d.hiringDepartment });
            if (d.vacancies) typeSpecificDetails.push({ label: "Number of Vacancies", value: String(d.vacancies) });
            if (d.experience) typeSpecificDetails.push({ label: "Experience Required", value: d.experience });
            if (d.employmentType) typeSpecificDetails.push({ label: "Employment Type", value: d.employmentType });
            if (d.jobDescription) typeSpecificDetails.push({ label: "Job Description", value: d.jobDescription });
        } else if (ticket.type === "help") {
            if (d.helpSubject || d.helpNeeded) typeSpecificDetails.push({ label: "Help Needed", value: d.helpSubject || d.helpNeeded });
            if (d.helpRequiredFrom || d.helpFrom) typeSpecificDetails.push({ label: "Assistance From", value: d.helpRequiredFrom || d.helpFrom });
        } else if (ticket.type === "maintenance") {
            if (d.assetName) typeSpecificDetails.push({ label: "Machine / Asset", value: d.assetName });
            if (d.assetNumber) typeSpecificDetails.push({ label: "Asset Code / Serial No.", value: d.assetNumber });
            if (d.maintenanceLocation) typeSpecificDetails.push({ label: "Workshop Location", value: d.maintenanceLocation });
        } else if (ticket.type === "internalStoreIssue") {
            if (d.storePurpose) typeSpecificDetails.push({ label: "Requisition Purpose", value: d.storePurpose });
        } else if (ticket.type === "Inward") {
            if (d.inwardRemarks) typeSpecificDetails.push({ label: "Remarks", value: d.inwardRemarks });
        } else if (ticket.type === "outward") {
            if (d.outwardRemarks) typeSpecificDetails.push({ label: "Remarks", value: d.outwardRemarks });
        }

        const details = [
            { label: "Ticket Number", value: ticket.ticketNumber || String(ticket._id || "") },
            { label: "Type", value: String(ticket.type || "help").toUpperCase() },
            { label: "Subject", value: ticket.subject || "-" },
            { label: "Priority", value: ticket.priority || "Medium" },
            { label: "Status", value: ticket.status || "Open" },
            { label: "Requester", value: ticket.requester || "-" },
            ...(ticket.requesterEmail ? [{ label: "Requester Email", value: ticket.requesterEmail }] : []),
            { label: "From Department", value: ticket.department || "-" },
            { label: "Target Department", value: targetDept || "-" },
            ...(ticket.category ? [{ label: "Category", value: ticket.category }] : []),
            { label: "Assigned To", value: ticket.assignee || "Unassigned" },
            { label: "Required Date", value: formatDateValue(ticket.requiredDate) },
            ...typeSpecificDetails,
            ...(d.poNumber ? [{ label: "PO Reference", value: d.poNumber }] : []),
            ...(d.vendorName ? [{ label: "Vendor", value: d.vendorName }] : []),
            ...(d.grandTotal ? [{ label: "Estimated Total", value: `₹ ${d.grandTotal}` }] : []),
            ...(ticket.description ? [{ label: "Description", value: ticket.description }] : [])
        ];

        console.log(`[NotificationService] Ticket ${eventType} (${ticket.ticketNumber || ticket._id}) -> in-app users: ${recipients.length}, requesterEmail: ${extraEmails.join(", ") || "none"}`);
        return dispatchNotifications({
            recipients,
            // Always email the requester on create, status/approval updates, replies, and assignments.
            extraEmails,
            title,
            message,
            type,
            entityType: "ticket",
            entityId: ticket.ticketNumber || String(ticket._id || ""),
            route: "/tickets",
            emailEyebrow: eyebrow,
            emailSubject: `[MSJ CRM] ${title}`,
            emailDetails: details,
            emailItems: items,
            senderUserId
        });
    } catch (error) {
        console.error("[NotificationService] Ticket notification error:", error);
        return null;
    }
};

const notifyChecklistEvent = async ({
    checklist,
    eventType = "created", // 'created' | 'assigned' | 'due' | 'response' | 'completed'
    actorName = "",
    responseEntry = null,
    task = null,
    customRecipients = null,
    createInApp = true,
    senderUserId
}) => {
    try {
        if (!checklist) return null;

        let recipients = [];
        let type = "checklist_created";
        let eyebrow = "CHECKLIST NOTIFICATION";
        let title = `New Checklist Assigned: ${checklist.taskName}`;
        let message = `A checklist "${checklist.taskName}" has been created and assigned.`;

        if (eventType === "created" || eventType === "assigned" || eventType === "updated") {
            const ids = [
                checklist.assignedTo?._id || checklist.assignedTo,
                checklist.auditor?._id || checklist.auditor,
                checklist.assignPC?._id || checklist.assignPC
            ].filter(Boolean);
            recipients = await findUsersByIds(ids);
            type = eventType === "created" ? "checklist_created" : "checklist_assigned";
            title = eventType === "created"
                ? `New Checklist Created: ${checklist.taskName}`
                : eventType === "updated"
                    ? `Checklist Updated: ${checklist.taskName}`
                    : `Checklist Reassigned: ${checklist.taskName}`;
            message = eventType === "updated"
                ? `Checklist "${checklist.taskName}" (${checklist.frequency || "One Time"}) was updated by ${actorName || checklist.assignedBy || "Workspace Admin"}.`
                : `Checklist "${checklist.taskName}" (${checklist.frequency || "One Time"}) has been assigned by ${checklist.assignedBy || actorName || "Workspace Admin"}.`;
        } else if (eventType === "due") {
            const ids = [
                checklist.assignedTo?._id || checklist.assignedTo,
                checklist.assignPC?._id || checklist.assignPC,
                checklist.auditor?._id || checklist.auditor,
                ...(checklist.notifyMe ? (checklist.notifyPCTeamUsersWhenDue || []).map((u) => u._id || u) : [])
            ].filter(Boolean);
            recipients = await findUsersByIds(ids);
            type = "checklist_due";
            eyebrow = "RECURRING CHECKLIST DUE";
            title = `Checklist Task Due Today: ${checklist.taskName}`;
            message = `Today's scheduled checklist task "${checklist.taskName}" is ready for execution.`;
        } else if (eventType === "response") {
            recipients = Array.isArray(customRecipients) ? customRecipients : [];
            type = "checklist_created";
            eyebrow = "CHECKLIST RESPONSE SUBMITTED";
            title = `Checklist Response: ${checklist.taskName}`;
            message = `${responseEntry?.submittedBy || "A team member"} submitted a response for "${checklist.taskName}".\n\nResponse: ${responseEntry?.response || ""}${responseEntry?.details ? `\nDetails: ${responseEntry.details}` : ""}`;
        } else if (eventType === "completed") {
            const ids = [
                ...(checklist.notifyOnCompletionUsers || []).map((u) => u._id || u),
                checklist.auditor?._id || checklist.auditor,
                checklist.assignedTo?._id || checklist.assignedTo,
                ...(checklist.selectNotifyDoerWhenTaskDone && task?.assignedTo
                    ? [task.assignedTo?._id || task.assignedTo]
                    : [])
            ].filter(Boolean);
            const resolvedUsers = await findUsersByIds(ids);
            recipients = Array.isArray(customRecipients) && customRecipients.length
                ? deduplicateUsers([resolvedUsers, customRecipients])
                : resolvedUsers;
            type = "task_completed";
            eyebrow = "CHECKLIST COMPLETED";
            title = `Checklist Task Completed: ${task?.title || checklist.taskName}`;
            message = `The checklist task "${task?.title || checklist.taskName}" has been marked as Completed.`;
        }

        const assigneeName = checklist.assignedTo?.name || (recipients.find((r) => String(r._id) === String(checklist.assignedTo?._id || checklist.assignedTo))?.name) || "";
        const submittedAtFormatted = responseEntry?.submittedAt
            ? new Date(responseEntry.submittedAt).toLocaleString("en-IN", {
                day: "2-digit",
                month: "short",
                year: "numeric",
                hour: "2-digit",
                minute: "2-digit",
                second: "2-digit",
                hour12: true,
                timeZone: "Asia/Kolkata"
            })
            : "";
        const responseTimeliness = responseEntry?.timeliness || "";
        if ((eventType === "response" || eventType === "completed") && responseEntry) {
            if (eventType === "completed" && responseEntry.response) {
                message = `${responseEntry.submittedBy || "A team member"} marked checklist "${task?.title || checklist.taskName}" as Completed${responseTimeliness ? ` (${responseTimeliness})` : ""}.\n\nResponse: ${responseEntry.response}${responseEntry.details ? `\nDetails: ${responseEntry.details}` : ""}`;
            } else if (eventType === "response" && responseTimeliness) {
                title = `Checklist Response (${responseTimeliness}): ${checklist.taskName}`;
            }
        }
        const details = [
            { label: "Checklist Task", value: checklist.taskName || task?.title || "-" },
            { label: "Frequency", value: checklist.frequency || "One Time" },
            { label: "Priority", value: checklist.priority || "Medium" },
            { label: "Planned Date", value: formatDateValue(checklist.plannedDate || task?.dueDate) },
            { label: "Reminder Time", value: checklist.reminderStartingTime || task?.dueTime || "-" },
            { label: "Assigned By", value: checklist.assignedBy || "-" },
            ...(assigneeName ? [{ label: "Assigned To", value: assigneeName }] : []),
            ...(checklist.groupName ? [{ label: "Group", value: checklist.groupName }] : []),
            ...(responseEntry?.submittedBy ? [{ label: "Submitted By", value: responseEntry.submittedBy }] : []),
            ...(submittedAtFormatted ? [{ label: "Submitted At", value: submittedAtFormatted }] : []),
            ...(responseTimeliness ? [{ label: "Timeliness", value: responseTimeliness }] : []),
            ...(responseEntry?.status ? [{ label: "Response Status", value: responseEntry.status }] : []),
            ...(responseEntry?.response ? [{ label: "Response", value: responseEntry.response }] : []),
            ...(responseEntry?.details ? [{ label: "Remarks / Details", value: responseEntry.details }] : []),
            ...(responseEntry?.attachmentNote ? [{ label: "Attachment / Proof", value: responseEntry.attachmentNote }] : []),
            ...(checklist.message ? [{ label: "Instructions", value: checklist.message }] : [])
        ];

        return dispatchNotifications({
            recipients,
            title,
            message,
            type,
            entityType: "checklist",
            entityId: String(checklist._id || ""),
            route: "/checklists",
            emailEyebrow: eyebrow,
            emailSubject: `[MSJ CRM] ${title}`,
            emailDetails: details,
            createInApp,
            senderUserId
        });
    } catch (error) {
        console.error("[NotificationService] Checklist notification error:", error);
        return null;
    }
};

const notifyTaskEvent = async ({
    task,
    eventType = "assigned", // 'assigned' | 'completed' | 'reminder' | 'overdue'
    customRecipients = null,
    createInApp = true,
    senderUserId
}) => {
    try {
        if (!task) return null;

        let recipients = Array.isArray(customRecipients) ? customRecipients : [];
        let type = "task_assigned";
        let eyebrow = "TASK NOTIFICATION";
        let title = `New Task Assigned: ${task.title}`;
        let message = `You have been assigned a task "${task.title}" by ${task.assignedBy || "Manager"}.`;

        if (eventType === "assigned") {
            if (!recipients.length && task.assignedTo) {
                recipients = await findUsersByIds([task.assignedTo._id || task.assignedTo]);
            }
            type = "task_assigned";
            eyebrow = "TASK ASSIGNED";
            title = `New Task Assigned: ${task.title}`;
            message = `${task.assignedBy || "A manager"} assigned you a ${task.priority || "High"} priority task: "${task.title}".`;
        } else if (eventType === "completed") {
            if (!recipients.length && task.assignedBy) {
                recipients = await findUsersByIdentifier(task.assignedBy);
            }
            type = "task_completed";
            eyebrow = "TASK COMPLETED";
            title = `Task Completed: ${task.title}`;
            message = `The task "${task.title}" (${task.taskId || ""}) has been marked as Completed.${task.submission?.summary ? `\n\nWork Summary: ${task.submission.summary}` : ""}`;
        } else if (eventType === "reminder") {
            eyebrow = "TASK REMINDER";
            title = `Task Reminder: ${task.title}`;
            message = `Reminder: Your task "${task.title}" is due soon.`;
        } else if (eventType === "overdue") {
            eyebrow = "TASK OVERDUE ALERT";
            title = `Task Overdue: ${task.title}`;
            message = `Action required: The task "${task.title}" is overdue. Please complete it as soon as possible.`;
        }

        const details = [
            { label: "Task ID", value: task.taskId || String(task._id || "") },
            { label: "Title", value: task.title || "-" },
            { label: "Task Type", value: task.taskType || "-" },
            { label: "Priority", value: task.priority || "Medium" },
            { label: "Status", value: task.status || "Pending" },
            { label: "Due Date", value: formatDateValue(task.dueAt || task.dueDate) },
            { label: "Due Time", value: task.dueTime || "-" },
            { label: "Assigned By", value: task.assignedBy || "-" },
            ...(task.instructions ? [{ label: "Instructions", value: task.instructions }] : []),
            ...(task.description ? [{ label: "Description", value: task.description }] : [])
        ];

        return dispatchNotifications({
            recipients,
            title,
            message,
            type,
            entityType: "task",
            entityId: String(task._id || task.taskId || ""),
            route: task._id ? `/tasks/taskview/${task._id}` : "/tasks",
            emailEyebrow: eyebrow,
            emailSubject: `[MSJ CRM] ${title}`,
            emailDetails: details,
            createInApp,
            senderUserId
        });
    } catch (error) {
        console.error("[NotificationService] Task notification error:", error);
        return null;
    }
};

const notifyInterviewEvent = async ({
    candidate,
    eventType = "created", // 'created' | 'updated'
    senderUserId
}) => {
    try {
        if (!candidate) return null;

        const [hrUsers, adminUsers, interviewerUsers] = await Promise.all([
            findUsersByDepartment("HR"),
            findAdmins(),
            candidate.interview?.interviewer
                ? findUsersByIdentifier(candidate.interview.interviewer)
                : Promise.resolve([])
        ]);

        const internalRecipients = deduplicateUsers([hrUsers, adminUsers, interviewerUsers]);
        const isCreated = eventType === "created";
        const status = candidate.hiringStatus || "New";

        const title = isCreated
            ? `New Candidate Application: ${candidate.candidateName}`
            : `Candidate Update (${status}): ${candidate.candidateName}`;
        const message = isCreated
            ? `${candidate.candidateName} applied for "${candidate.candidatePosition}" (${candidate.department}) via ${candidate.source}.`
            : `Candidate ${candidate.candidateName} (${candidate.candidatePosition}) hiring status is now "${status}".`;

        const details = [
            { label: "Candidate", value: candidate.candidateName },
            { label: "Email", value: candidate.candidateEmail },
            { label: "Phone", value: candidate.candidatePhone },
            { label: "Department", value: candidate.department },
            { label: "Position", value: candidate.candidatePosition },
            { label: "Hiring Status", value: status },
            ...(candidate.interview?.interviewDate
                ? [{ label: "Interview Date", value: formatDateValue(candidate.interview.interviewDate) }]
                : []),
            ...(candidate.interview?.interviewMode
                ? [{ label: "Interview Mode", value: candidate.interview.interviewMode }]
                : [])
        ];

        const internalResult = await dispatchNotifications({
            recipients: internalRecipients,
            title,
            message,
            type: isCreated ? "interview_created" : "interview_updated",
            entityType: "interview",
            entityId: String(candidate._id || ""),
            route: candidate._id ? `/hr-onboarding/candidate/${candidate._id}` : "/hr-onboarding",
            emailEyebrow: "HR & HIRING NOTIFICATION",
            emailSubject: `[MSJ CRM] ${title}`,
            emailDetails: details,
            senderUserId
        });

        // Also send polite confirmation/schedule email to the candidate when registered or scheduled/selected/approved
        const shouldEmailCandidate =
            isValidEmail(candidate.candidateEmail) &&
            (isCreated || ["Interview Scheduled", "Selected", "Approved", "Joined"].includes(status));

        if (shouldEmailCandidate) {
            const candidateSubject = isCreated
                ? `Application Received — ${candidate.candidatePosition} | Maa Satti Jewels`
                : `Application Update (${status}) — ${candidate.candidatePosition} | Maa Satti Jewels`;
            const candidateMessage = isCreated
                ? `Dear ${candidate.candidateName},\n\nThank you for applying for the ${candidate.candidatePosition} position in our ${candidate.department} department. Our HR team has received your profile and will review it shortly.`
                : `Dear ${candidate.candidateName},\n\nYour application status for ${candidate.candidatePosition} at Maa Satti Jewels has been updated to "${status}".`;

            await sendNotificationEmail({
                to: candidate.candidateEmail,
                subject: candidateSubject,
                eyebrow: "MAA SATTI JEWELS CAREERS",
                title: isCreated ? "Application Received" : `Application Status: ${status}`,
                message: candidateMessage,
                details: [
                    { label: "Position", value: candidate.candidatePosition },
                    { label: "Department", value: candidate.department },
                    { label: "Status", value: status },
                    ...(candidate.interview?.interviewDate
                        ? [{ label: "Interview Date", value: formatDateValue(candidate.interview.interviewDate) }]
                        : []),
                    ...(candidate.interview?.interviewMode
                        ? [{ label: "Interview Mode", value: candidate.interview.interviewMode }]
                        : [])
                ],
                senderUserId
            });
        }

        return internalResult;
    } catch (error) {
        console.error("[NotificationService] Interview notification error:", error);
        return null;
    }
};

const notifyLeadEvent = async ({ lead, senderUserId }) => {
    try {
        if (!lead || !lead.assignedTo) return null;
        const recipients = await findUsersByIdentifier(lead.assignedTo);
        if (!recipients.length) return null;

        return dispatchNotifications({
            recipients,
            title: `Lead Assigned: ${lead.name}`,
            message: `A sales lead "${lead.name}" (${lead.interestedProduct || "Jewellery"}) has been assigned to you.`,
            type: "lead_assigned",
            entityType: "lead",
            entityId: String(lead._id || ""),
            route: lead._id ? `/leads/profile/${lead._id}` : "/leads",
            emailEyebrow: "CRM LEAD NOTIFICATION",
            emailSubject: `[MSJ CRM] Lead Assigned: ${lead.name}`,
            emailDetails: [
                { label: "Lead Name", value: lead.name },
                { label: "Phone", value: lead.phone },
                { label: "Email", value: lead.email },
                { label: "Source", value: lead.source },
                { label: "Interested Product", value: lead.interestedProduct },
                { label: "Status", value: lead.status },
                { label: "Notes", value: lead.notes }
            ],
            senderUserId
        });
    } catch (error) {
        console.error("[NotificationService] Lead notification error:", error);
        return null;
    }
};

// ─── Chat Message Notification ───────────────────────────────────────────────

const notifyChatMessage = async ({
    conversation,
    senderName = 'Team Member',
    senderUserId,
    messagePreview = ''
}) => {
    try {
        if (!conversation) return null;

        // Collect all recipient IDs: assignedTo, createdBy, participants
        const recipientIds = [
            conversation.assignedTo?._id || conversation.assignedTo,
            conversation.createdBy?._id || conversation.createdBy,
            ...(Array.isArray(conversation.participants)
                ? conversation.participants.map((p) => p._id || p)
                : [])
        ]
            .filter(Boolean)
            .map(String)
            // Remove the sender themselves so they don't get their own notification
            .filter((id) => id !== String(senderUserId || ''));

        if (!recipientIds.length) return null;

        const recipients = await findUsersByIds([...new Set(recipientIds)]);
        if (!recipients.length) return null;

        const chatName = conversation.clientName || 'Chat';
        const preview = messagePreview
            ? messagePreview.length > 80
                ? messagePreview.slice(0, 80) + '…'
                : messagePreview
            : 'New message received';

        const title = `New Message from ${senderName}`;
        const message = `${senderName} sent a message in "${chatName}":\n\n"${preview}"`;

        return dispatchNotifications({
            recipients,
            title,
            message,
            type: 'chat_message',
            entityType: 'conversation',
            entityId: String(conversation._id || ''),
            route: '/chats',
            emailEyebrow: 'CHAT NOTIFICATION',
            emailSubject: `[MSJ CRM] New message from ${senderName}`,
            emailDetails: [
                { label: 'Sender', value: senderName },
                { label: 'Conversation', value: chatName },
                { label: 'Message Preview', value: preview },
                {
                    label: 'Time',
                    value: new Date().toLocaleString('en-IN', { timeZone: 'Asia/Kolkata' })
                }
            ],
            senderUserId
        });
    } catch (error) {
        console.error('[NotificationService] Chat message notification error:', error);
        return null;
    }
};

const notifyUserWelcome = async ({ user }) => {
    try {
        if (!user || !isValidEmail(user.email)) return null;

        return sendNotificationEmail({
            to: user.email,
            subject: "Welcome to Maa Satti Jewels CRM",
            eyebrow: "TEAM ONBOARDING",
            title: `Welcome aboard, ${user.name}!`,
            message: "Your Maa Satti Jewels CRM account has been created. You can sign in using your registered work email and assigned role.",
            details: [
                { label: "Name", value: user.name },
                { label: "Work Email", value: user.email },
                { label: "Department", value: user.department },
                { label: "Designation", value: user.designation || "-" },
                { label: "Role", value: user.role }
            ]
        });
    } catch (error) {
        console.error("[NotificationService] Welcome email error:", error);
        return null;
    }
};

// ─── Order Notifications ───────────────────────────────────────────────────

const notifyOrderCreated = async ({ order, senderUserId }) => {
    try {
        if (!order) return null;
        const invCat = String(order.inventoryCategory || "").trim();
        const jcCat = String(order.jobCardCategory || "").trim();
        const crmEmail = String(order.crmEmail || "").trim().toLowerCase();
        const crmName = String(order.crmName || "").trim();

        const [inventoryUsers, adminUsers, crmUsers] = await Promise.all([
            findUsersByDepartmentAndCategory("Inventory & Stores", invCat),
            findAdmins(),
            crmEmail ? findUsersByIdentifier(crmEmail) : Promise.resolve([])
        ]);

        const orderIdStr = order.orderId || order._id;
        const clientName = order.customer || 'Customer';
        const productName = order.product || 'Jewellery Item';
        const title = `New Order Created: ${orderIdStr}`;
        const message = `New jewellery order #${orderIdStr} for "${clientName}" (${productName}) requires inventory verification and stock check.${invCat ? ` (Inventory Category: ${invCat})` : ''}`;

        const commonDetails = [
            { label: "Order ID", value: orderIdStr },
            { label: "Client Name", value: clientName },
            { label: "Product", value: productName },
            ...(invCat ? [{ label: "Inventory Category", value: invCat }] : []),
            ...(jcCat ? [{ label: "Job Card Category", value: jcCat }] : []),
            ...(crmName || crmEmail ? [{ label: "Assigned CRM", value: [crmName, crmEmail].filter(Boolean).join(" · ") }] : []),
            { label: "Amount", value: `₹${(Number(order.amount) || 0).toLocaleString('en-IN')}` },
            { label: "Status", value: order.status || 'Processing' },
            { label: "Date", value: formatDateValue(order.createdAt || order.date) }
        ];

        const inventoryRecipients = deduplicateUsers([inventoryUsers, adminUsers]);
        let invResult = null;
        if (inventoryRecipients.length) {
            invResult = await dispatchNotifications({
                recipients: inventoryRecipients,
                title,
                message,
                type: "order_created",
                entityType: "order",
                entityId: String(order._id || ""),
                route: `/orders/view/${order._id}`,
                emailEyebrow: "INVENTORY NOTIFICATION",
                emailSubject: `[MSJ CRM] ${title}`,
                emailDetails: commonDetails,
                senderUserId
            });
        }

        // Notify assigned CRM user (in-app for matching logged-in user + email to crmEmail)
        if (crmUsers.length || isValidEmail(crmEmail)) {
            await dispatchNotifications({
                recipients: crmUsers,
                extraEmails: isValidEmail(crmEmail) ? [crmEmail] : [],
                title: `Order Assigned (CRM): ${orderIdStr}`,
                message: `Order #${orderIdStr} for "${clientName}" (${productName}) has been created with you (${crmName || crmEmail}) as CRM and sent to Inventory${invCat ? ` (${invCat})` : ''}.`,
                type: "order_crm_assigned",
                entityType: "order",
                entityId: String(order._id || ""),
                route: `/orders/view/${order._id}`,
                emailEyebrow: "CRM ORDER NOTIFICATION",
                emailSubject: `[MSJ CRM] Order Assigned to You: ${orderIdStr}`,
                emailDetails: commonDetails,
                senderUserId
            });
        }

        return invResult;
    } catch (error) {
        console.error("[NotificationService] Order created notification error:", error);
        return null;
    }
};

const notifyInventoryVerified = async ({ order, inventoryDetails = {}, senderUserId, actorName = 'Inventory Team' }) => {
    try {
        if (!order) return null;
        const jobCardCat = String(order.jobCardCategory || inventoryDetails.jobCardCategory || "").trim();
        const crmEmail = String(order.crmEmail || "").trim().toLowerCase();

        const [pcUsers, productionUsers, creatorUsers, crmUsers, adminUsers] = await Promise.all([
            findUsersByDepartmentAndCategory("PC", jobCardCat),
            findUsersByDepartmentAndCategory("Production", jobCardCat),
            order.createdBy ? findUsersByIds([order.createdBy]) : Promise.resolve([]),
            crmEmail ? findUsersByIdentifier(crmEmail) : Promise.resolve([]),
            findAdmins()
        ]);
        const recipients = deduplicateUsers([pcUsers, productionUsers, creatorUsers, crmUsers, adminUsers]);
        const extraEmails = isValidEmail(crmEmail) ? [crmEmail] : [];
        if (!recipients.length && !extraEmails.length) return null;

        const orderIdStr = order.orderId || order._id;
        const clientName = order.customer || 'Customer';
        const status = inventoryDetails.status || 'Verified';
        const title = `Inventory Verified for Order: ${orderIdStr}`;
        const message = `${actorName} completed inventory verification for Order #${orderIdStr} (${clientName}). Status: "${status}". Ready for Job Card creation.${jobCardCat ? ` (Job Card Category: ${jobCardCat})` : ''}`;

        return dispatchNotifications({
            recipients,
            extraEmails,
            title,
            message,
            type: "order_inventory_verified",
            entityType: "order",
            entityId: String(order._id || ""),
            route: `/orders/view/${order._id}`,
            emailEyebrow: "PC & JOB CARD NOTIFICATION",
            emailSubject: `[MSJ CRM] ${title}`,
            emailDetails: [
                { label: "Order ID", value: orderIdStr },
                { label: "Client Name", value: clientName },
                { label: "Product", value: order.product || 'Jewellery' },
                ...(jobCardCat ? [{ label: "Job Card Category", value: jobCardCat }] : []),
                { label: "Inventory Status", value: status },
                { label: "Available Qty", value: String(inventoryDetails.availableQuantity || '—') },
                { label: "Shortage Qty", value: String(inventoryDetails.shortageQuantity || '0') },
                { label: "Inventory Remarks", value: inventoryDetails.remarks || 'No remarks entered' },
                { label: "Verified By", value: actorName }
            ],
            senderUserId
        });
    } catch (error) {
        console.error("[NotificationService] Inventory verified notification error:", error);
        return null;
    }
};

const notifyJobCardCreated = async ({ order, jobCardNo = '', jobCardDate = '', senderUserId, actorName = 'Job Card Department' }) => {
    try {
        if (!order) return null;
        const crmEmail = String(order.crmEmail || "").trim().toLowerCase();
        const verifiedBy = order.inventoryDetails?.verifiedBy || "";

        const [creatorUsers, crmUsers, inventoryUsers, adminUsers] = await Promise.all([
            order.createdBy ? findUsersByIds([order.createdBy]) : Promise.resolve([]),
            crmEmail ? findUsersByIdentifier(crmEmail) : Promise.resolve([]),
            verifiedBy ? findUsersByIdentifier(verifiedBy) : Promise.resolve([]),
            findAdmins()
        ]);

        const recipients = deduplicateUsers([creatorUsers, crmUsers, inventoryUsers, adminUsers]);
        const extraEmails = isValidEmail(crmEmail) ? [crmEmail] : [];
        if (!recipients.length && !extraEmails.length) return null;

        const orderIdStr = order.orderId || order._id;
        const clientName = order.customer || 'Customer';
        const title = `Job Card Created: ${orderIdStr}${jobCardNo ? ` (${jobCardNo})` : ''}`;
        const message = `${actorName} created Job Card${jobCardNo ? ` #${jobCardNo}` : ''} for Order #${orderIdStr} (${clientName}). The order is now visible in the main Orders table.`;

        return dispatchNotifications({
            recipients,
            extraEmails,
            title,
            message,
            type: "order_jobcard_created",
            entityType: "order",
            entityId: String(order._id || ""),
            route: `/orders/view/${order._id}`,
            emailEyebrow: "JOB CARD CREATED",
            emailSubject: `[MSJ CRM] ${title}`,
            emailDetails: [
                { label: "Order ID", value: orderIdStr },
                { label: "Job Card No.", value: jobCardNo || "-" },
                { label: "Job Card Date", value: formatDateValue(jobCardDate) || "-" },
                { label: "Client Name", value: clientName },
                { label: "Product", value: order.product || 'Jewellery' },
                { label: "Created By", value: actorName }
            ],
            senderUserId
        });
    } catch (error) {
        console.error("[NotificationService] Job card created notification error:", error);
        return null;
    }
};

const notifyFollowUpEvent = async ({ followUp, actorName = "", senderUserId }) => {
    try {
        if (!followUp) return null;

        const targetIdentifiers = [
            followUp.assignedTo,
            followUp.salesPersonName,
            followUp.organizer,
            ...(Array.isArray(followUp.participants) ? followUp.participants : [])
        ].filter(Boolean);

        const resolvedUsers = await Promise.all(
            targetIdentifiers.map((ident) => findUsersByIdentifier(ident))
        );
        const adminUsers = await findAdmins();
        const recipients = filterOutActor(
            deduplicateUsers([...resolvedUsers, adminUsers]),
            actorName || followUp.employeeName
        );
        if (!recipients.length) return null;

        const typeLabels = {
            client: "Client Follow-up",
            sales: "Sales Person Follow-up",
            excel: "Excel Working",
            meeting: "Office Meeting",
            daily: "Daily Working Log"
        };
        const typeLabel = typeLabels[followUp.followUpType] || "Follow-up";
        const subjectName =
            followUp.clientName ||
            followUp.salesPersonName ||
            followUp.workName ||
            followUp.meetingTitle ||
            followUp.employeeName ||
            "Activity";

        const title = `${typeLabel}: ${subjectName}`;
        const message = `${actorName || followUp.employeeName || "A team member"} logged a new ${typeLabel.toLowerCase()} in Maa Satti Jewels CRM.`;

        return dispatchNotifications({
            recipients,
            title,
            message,
            type: "followup_created",
            entityType: "followup",
            entityId: String(followUp._id || ""),
            route: "/crmsales",
            emailEyebrow: "FOLLOW-UP NOTIFICATION",
            emailSubject: `[MSJ CRM] ${title}`,
            emailDetails: [
                { label: "Follow-up Type", value: typeLabel },
                { label: "Logged By", value: followUp.employeeName || actorName || "-" },
                { label: "Department", value: followUp.department || "-" },
                { label: "Client / Subject", value: subjectName },
                { label: "Status", value: followUp.status || followUp.workStatus || followUp.performanceStatus || "Pending" },
                { label: "Follow-up Date", value: formatDateValue(followUp.followUpDate || followUp.meetingDate || followUp.workDate) },
                { label: "Next Follow-up", value: formatDateValue(followUp.nextFollowUpDate) },
                { label: "Remarks", value: followUp.remarks || followUp.agenda || followUp.description }
            ],
            senderUserId
        });
    } catch (error) {
        console.error("[NotificationService] Follow-up notification error:", error);
        return null;
    }
};

const notifyEmployeeOnboarded = async ({
    employee,
    eventType = "created",
    senderUserId
}) => {
    try {
        if (!employee) return null;

        const [hrUsers, adminUsers] = await Promise.all([
            findUsersByDepartment("HR"),
            findAdmins()
        ]);
        const internalRecipients = deduplicateUsers([hrUsers, adminUsers]);
        const isCreated = eventType === "created";

        const title = isCreated
            ? `New Employee Onboarded: ${employee.name} (${employee.employeeCode})`
            : `Employee Verification Updated: ${employee.name}`;
        const message = isCreated
            ? `${employee.name} has been onboarded as ${employee.designation} in ${employee.department}.`
            : `${employee.name} (${employee.employeeCode}) verification/status record was updated.`;

        const details = [
            { label: "Employee Name", value: employee.name },
            { label: "Employee Code", value: employee.employeeCode },
            { label: "Department", value: employee.department },
            { label: "Designation", value: employee.designation },
            { label: "Joining Date", value: formatDateValue(employee.dateOfJoining) || "-" },
            { label: "Police Verification", value: employee.policeVerificationStatus || "Pending" },
            { label: "Medical Check", value: employee.healthStatus || "Pending" },
            { label: "Documents Uploaded", value: `${employee.documentsUploaded || 0}/${employee.totalDocuments || 13}` }
        ];

        const internalResult = await dispatchNotifications({
            recipients: internalRecipients,
            title,
            message,
            type: isCreated ? "employee_onboarded" : "employee_updated",
            entityType: "employee",
            entityId: String(employee._id || ""),
            route: employee._id ? `/hr-onboarding/employee/${employee._id}` : "/hr-onboarding",
            emailEyebrow: "HR ONBOARDING NOTIFICATION",
            emailSubject: `[MSJ CRM] ${title}`,
            emailDetails: details,
            senderUserId
        });

        const welcomeEmail = isValidEmail(employee.personalEmail)
            ? employee.personalEmail
            : isValidEmail(employee.email)
                ? employee.email
                : "";

        if (isCreated && welcomeEmail) {
            await sendNotificationEmail({
                to: welcomeEmail,
                subject: `Welcome to Maa Satti Jewels — ${employee.employeeCode}`,
                eyebrow: "MAA SATTI JEWELS HR ONBOARDING",
                title: `Welcome aboard, ${employee.name}!`,
                message: `Your onboarding dossier with Maa Satti Jewels has been completed. Please keep your Employee Code (${employee.employeeCode}) handy for HR, attendance, and payroll queries.`,
                details: [
                    { label: "Employee Code", value: employee.employeeCode },
                    { label: "Department", value: employee.department },
                    { label: "Designation", value: employee.designation },
                    { label: "Date of Joining", value: formatDateValue(employee.dateOfJoining) || "-" },
                    { label: "Official Email", value: employee.email }
                ],
                senderUserId
            });
        }

        return internalResult;
    } catch (error) {
        console.error("[NotificationService] Employee onboarding notification error:", error);
        return null;
    }
};

module.exports = {
    findUsersByIdentifier,
    findUsersByIds,
    findUsersByDepartment,
    findUsersByDepartmentAndCategory,
    findAdmins,
    deduplicateUsers,
    dispatchNotifications,
    notifyTicketEvent,
    notifyChecklistEvent,
    notifyTaskEvent,
    notifyInterviewEvent,
    notifyEmployeeOnboarded,
    notifyLeadEvent,
    notifyUserWelcome,
    notifyChatMessage,
    notifyOrderCreated,
    notifyInventoryVerified,
    notifyJobCardCreated,
    notifyFollowUpEvent
};

