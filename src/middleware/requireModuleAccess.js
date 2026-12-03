const Access = require("../models/Access");

const requireModuleAccess = (resourceKeys, action = "view") => async (req, res, next) => {
    if (!req.authUser) {
        return res.status(401).json({ success: false, message: "Authentication required." });
    }

    if (req.authUser.role?.toLowerCase() === "admin") {
        return next();
    }

    try {
        const resolved = typeof resourceKeys === "function"
            ? await resourceKeys(req)
            : resourceKeys;
        const keys = (Array.isArray(resolved)
            ? resolved
            : Array.isArray(resolved?.keys)
                ? resolved.keys
                : [resolved]
        ).filter(Boolean);
        const requiredKeys = Array.isArray(resolved?.requiredKeys)
            ? resolved.requiredKeys
            : keys;
        const containerKey = resolved?.containerKey;
        const access = await Access.find({
            userId: req.authUser._id,
            resourceKey: { $in: keys },
        }).select("resourceKey permissions");
        const requiredActions = Array.isArray(action) ? action : [action];
        const hasRequiredPermission = access.some((record) =>
            requiredKeys.includes(record.resourceKey) &&
            record.permissions?.some((permission) => requiredActions.includes(permission))
        );
        const containerAccess = containerKey
            ? access.find((record) => record.resourceKey === containerKey)
            : null;
        const explicitRequiredAccess = containerKey && access.some((record) =>
            requiredKeys.includes(record.resourceKey)
        );
        const containerGrantsPermission =
            containerAccess?.permissions?.some((permission) => requiredActions.includes(permission)) &&
            !explicitRequiredAccess;

        if (hasRequiredPermission || containerGrantsPermission) {
            req.moduleAccessRecords = access;
            return next();
        }
        return res.status(403).json({
            success: false,
            message: `You do not have permission to ${requiredActions.join(" or ")} ${keys.join(" or ")}.`,
        });
    } catch (error) {
        console.error("[Permissions] Failed to verify module access:", error);
        return res.status(500).json({ success: false, message: "Unable to verify module permissions." });
    }
};

module.exports = requireModuleAccess;