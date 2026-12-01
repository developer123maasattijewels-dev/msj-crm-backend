const Access = require("../models/Access");

const requireModuleAccess = (resourceKey, action = "view") => async (req, res, next) => {
    if (!req.authUser) {
        return res.status(401).json({ success: false, message: "Authentication required." });
    }

    if (req.authUser.role?.toLowerCase() === "admin") {
        return next();
    }

    try {
        const access = await Access.findOne({
            userId: req.authUser._id,
            resourceKey,
        }).select("permissions");
        const requiredActions = Array.isArray(action) ? action : [action];
        if (access?.permissions?.some((permission) => requiredActions.includes(permission))) {
            return next();
        }
        return res.status(403).json({
            success: false,
            message: `You do not have permission to ${requiredActions.join(" or ")} ${resourceKey}.`,
        });
    } catch (error) {
        console.error("[Permissions] Failed to verify module access:", error);
        return res.status(500).json({ success: false, message: "Unable to verify module permissions." });
    }
};

module.exports = requireModuleAccess;