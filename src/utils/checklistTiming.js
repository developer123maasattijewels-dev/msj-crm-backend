const CHECKLIST_TIMEZONE = "Asia/Kolkata";
const WORKING_HOURS_START = "09:00";
const WORKING_HOURS_END = "18:00";
const WORKING_START_MINUTES = 9 * 60; // 540 (09:00 AM IST)
const WORKING_END_MINUTES = 18 * 60; // 1080 (06:00 PM IST)
const IST_OFFSET_MINUTES = 330; // UTC+05:30

const istPartsFormatter = new Intl.DateTimeFormat("en-GB", {
    timeZone: CHECKLIST_TIMEZONE,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
    hourCycle: "h23"
});

const getIstParts = (value = new Date()) => {
    const date = value instanceof Date ? value : new Date(value);
    if (Number.isNaN(date.getTime())) return null;

    const parts = istPartsFormatter.formatToParts(date);
    const map = {};
    for (const part of parts) {
        if (part.type !== "literal") map[part.type] = part.value;
    }

    const year = Number(map.year);
    const month = Number(map.month);
    const day = Number(map.day);
    const hour = Number(map.hour) % 24;
    const minute = Number(map.minute);
    const second = Number(map.second);

    return {
        year,
        month,
        day,
        hour,
        minute,
        second,
        totalMinutes: hour * 60 + minute,
        dateKey: `${map.year}-${map.month}-${map.day}`
    };
};

const getIstDateKey = (value = new Date()) => {
    const parts = getIstParts(value);
    return parts ? parts.dateKey : null;
};

const parseTimeToMinutes = (timeStr, fallbackMinutes = WORKING_START_MINUTES) => {
    if (typeof timeStr !== "string") return fallbackMinutes;
    const match = timeStr.trim().match(/^([01]?\d|2[0-3]):([0-5]\d)$/);
    if (!match) return fallbackMinutes;
    return Number(match[1]) * 60 + Number(match[2]);
};

const minutesToTimeString = (minutes) => {
    const safe = Math.max(0, Math.min(23 * 60 + 59, Math.round(Number(minutes) || 0)));
    const hh = String(Math.floor(safe / 60)).padStart(2, "0");
    const mm = String(safe % 60).padStart(2, "0");
    return `${hh}:${mm}`;
};

const clampTimeToWorkingHours = (timeStr) => {
    const parsed = parseTimeToMinutes(timeStr, WORKING_START_MINUTES);
    const clamped = Math.max(WORKING_START_MINUTES, Math.min(WORKING_END_MINUTES, parsed));
    return minutesToTimeString(clamped);
};

const isWithinWorkingHours = (value = new Date()) => {
    const parts = getIstParts(value);
    if (!parts) return false;
    return parts.totalMinutes >= WORKING_START_MINUTES && parts.totalMinutes <= WORKING_END_MINUTES;
};

const hasReachedConfiguredTime = (timeStr, now = new Date()) => {
    const parts = getIstParts(now);
    if (!parts) return false;
    const targetMinutes = parseTimeToMinutes(clampTimeToWorkingHours(timeStr), WORKING_START_MINUTES);
    return parts.totalMinutes >= targetMinutes;
};

const getCutoffDateForIstDay = (value = new Date()) => {
    const parts = getIstParts(value);
    if (!parts) return null;
    // 18:00:00.000 IST converted to UTC instant
    return new Date(Date.UTC(parts.year, parts.month - 1, parts.day, 18, 0, 0, 0) - IST_OFFSET_MINUTES * 60000);
};

const evaluateSubmissionTimeliness = (submittedAt = new Date()) => {
    const date = submittedAt instanceof Date ? submittedAt : new Date(submittedAt);
    const parts = getIstParts(date);
    if (!parts) {
        return {
            timeliness: "",
            cutoffAt: null,
            minutesAfterCutoff: 0
        };
    }

    const cutoffAt = new Date(
        Date.UTC(parts.year, parts.month - 1, parts.day, 18, 0, 0, 0) - IST_OFFSET_MINUTES * 60000
    );
    const isDelayed = parts.hour >= 18;
    const minutesAfterCutoff = isDelayed
        ? Math.max(0, parts.totalMinutes - WORKING_END_MINUTES)
        : 0;

    return {
        timeliness: isDelayed ? "Delayed" : "On Time",
        cutoffAt,
        minutesAfterCutoff
    };
};

const formatIstDateTime = (value) => {
    if (!value) return "—";
    const date = value instanceof Date ? value : new Date(value);
    if (Number.isNaN(date.getTime())) return "—";
    return date.toLocaleString("en-IN", {
        day: "2-digit",
        month: "short",
        year: "numeric",
        hour: "2-digit",
        minute: "2-digit",
        second: "2-digit",
        hour12: true,
        timeZone: CHECKLIST_TIMEZONE
    });
};

const enrichResponseForRead = (resp) => {
    if (!resp || typeof resp !== "object") return resp;
    const hasStoredTimeliness = resp.timeliness === "On Time" || resp.timeliness === "Delayed";
    const computed = !hasStoredTimeliness && resp.submittedAt
        ? evaluateSubmissionTimeliness(resp.submittedAt)
        : null;

    const timeliness = hasStoredTimeliness
        ? resp.timeliness
        : (computed?.timeliness || "");
    const cutoffAt = resp.cutoffAt || computed?.cutoffAt || null;
    const minutesAfterCutoff =
        typeof resp.minutesAfterCutoff === "number" && resp.minutesAfterCutoff > 0
            ? resp.minutesAfterCutoff
            : (computed?.minutesAfterCutoff || 0);

    return {
        ...resp,
        timeliness,
        cutoffAt,
        minutesAfterCutoff,
        followUpTrackedAt: resp.followUpTrackedAt || resp.submittedAt || null,
        followUpStatus: resp.followUpStatus || timeliness
    };
};

const enrichFollowUpForRead = (entry) => {
    if (!entry || typeof entry !== "object") return entry;
    const hasStoredTimeliness = entry.timeliness === "On Time" || entry.timeliness === "Delayed";
    const computed = !hasStoredTimeliness && entry.followedUpAt
        ? evaluateSubmissionTimeliness(entry.followedUpAt)
        : null;

    return {
        ...entry,
        timeliness: hasStoredTimeliness ? entry.timeliness : (computed?.timeliness || ""),
        minutesAfterCutoff: typeof entry.minutesAfterCutoff === "number" && entry.minutesAfterCutoff > 0
            ? entry.minutesAfterCutoff
            : (computed?.minutesAfterCutoff || 0)
    };
};

module.exports = {
    CHECKLIST_TIMEZONE,
    WORKING_HOURS_START,
    WORKING_HOURS_END,
    WORKING_START_MINUTES,
    WORKING_END_MINUTES,
    getIstParts,
    getIstDateKey,
    parseTimeToMinutes,
    minutesToTimeString,
    clampTimeToWorkingHours,
    isWithinWorkingHours,
    hasReachedConfiguredTime,
    getCutoffDateForIstDay,
    evaluateSubmissionTimeliness,
    formatIstDateTime,
    enrichResponseForRead,
    enrichFollowUpForRead
};
