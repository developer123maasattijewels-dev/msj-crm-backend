const sidebarModules = [

    // DASHBOARD
    {
        key: "dashboard",
        name: "Dashboard",
        route: "/dashboard",
        group: "Dashboard",
        showInSidebar: true,
        actions: ["view", "export"],
        description: "Overview metrics, revenue insights, quick stats and recent activity"
    },

    // SALES & CRM
    {
        key: "crm-sales",
        name: "CRM & Sales",
        route: "/crmsales",
        group: "Sales & CRM",
        showInSidebar: true,
        isParent: true,
        actions: ["view"],
        description: "Sales workspace hub, overview and pipeline navigation"
    },
    {
        key: "leads",
        name: "Leads",
        route: "/leads",
        parentKey: "crm-sales",
        group: "Sales & CRM",
        showInSidebar: false,
        actions: ["view", "create", "edit", "delete", "export"],
        description: "View, capture, update status, assign, export and delete sales leads"
    },
    {
        key: "customers",
        name: "Customers & Contacts",
        route: "/customers",
        parentKey: "crm-sales",
        group: "Sales & CRM",
        showInSidebar: false,
        actions: ["view", "create", "edit", "delete", "export"],
        description: "Customer directory, client purchase profiles and contact history"
    },
    {
        key: "deals",
        name: "Deals & Pipeline",
        route: "/deals",
        parentKey: "crm-sales",
        group: "Sales & CRM",
        showInSidebar: false,
        actions: ["view", "create", "edit", "delete", "export"],
        description: "Sales deal stages, quotes, negotiations and revenue projections"
    },
    {
        key: "followups",
        name: "Follow-ups & Meetings",
        route: "/followups",
        parentKey: "crm-sales",
        group: "Sales & CRM",
        showInSidebar: false,
        actions: ["view", "create", "edit", "delete", "export"],
        description: "Client appointments, reminder schedules, calls and interaction logs"
    },
    {
        key: "parties",
        name: "Parties",
        route: "/parties",
        parentKey: "crm-sales",
        group: "Sales & CRM",
        showInSidebar: false,
        actions: ["view", "create", "edit", "delete", "export"],
        description: "View, add, edit and manage party and accountant contact details"
    },
    {
        key: "followups-client",
        name: "Client Follow-ups",
        route: "/followups",
        parentKey: "followups",
        group: "Sales & CRM",
        showInSidebar: false,
        actions: ["view", "create", "edit", "delete", "export"],
        description: "Client calls, new order follow-ups, payment reminders and complaints"
    },
    {
        key: "followups-sales",
        name: "Sales Person Follow-ups",
        route: "/followups",
        parentKey: "followups",
        group: "Sales & CRM",
        showInSidebar: false,
        actions: ["view", "create", "edit", "delete", "export"],
        description: "Sales team activity tracking, targets and performance status"
    },
    {
        key: "followups-excel",
        name: "Excel Based Working",
        route: "/followups",
        parentKey: "followups",
        group: "Sales & CRM",
        showInSidebar: false,
        actions: ["view", "create", "edit", "delete", "export"],
        description: "Excel data entry, cleaning, import/export and report preparation tasks"
    },
    {
        key: "followups-meeting",
        name: "Office Meetings",
        route: "/followups",
        parentKey: "followups",
        group: "Sales & CRM",
        showInSidebar: false,
        actions: ["view", "create", "edit", "delete", "export"],
        description: "Daily, weekly and management meetings, agendas and action points"
    },
    {
        key: "followups-daily",
        name: "Daily Working Logs",
        route: "/followups",
        parentKey: "followups",
        group: "Sales & CRM",
        showInSidebar: false,
        actions: ["view", "create", "edit", "delete", "export"],
        description: "Private daily work logs (visible only to Admin and the creator)"
    },
    {
        key: "followups-all",
        name: "View All Follow-ups",
        route: "/followups",
        parentKey: "followups",
        group: "Sales & CRM",
        showInSidebar: false,
        actions: ["view"],
        description: "Allow user to view all team follow-ups instead of only their own created follow-ups"
    },

    // ORDERS
    {
        key: "orders",
        name: "Orders Management",
        route: "/orders",
        group: "Sales & CRM",
        showInSidebar: true,
        actions: ["view", "create", "edit", "approve", "delete", "export", "import"],
        description: "Jewellery orders, custom manufacturing jobs, dispatch, billing and CSV/Excel import. Delete moves orders to Ex Orders (not permanent)"
    },
    {
        key: "orders-view",
        name: "Order Details",
        route: "/orders/view/:id",
        parentKey: "orders",
        group: "Sales & CRM",
        showInSidebar: false,
        actions: ["view", "edit", "delete", "export"],
        description: "View order specifications, edit details, delete from details, and print/export order slips"
    },
    {
        key: "orders-all",
        name: "View All Orders",
        route: "/orders",
        parentKey: "orders",
        group: "Sales & CRM",
        showInSidebar: false,
        actions: ["view"],
        description: "Allow user to view all orders across all users and departments instead of only their own or assigned orders"
    },
    {
        key: "receipts",
        name: "Receipts & Job Slips",
        route: "/orders",
        parentKey: "orders",
        group: "Sales & CRM",
        showInSidebar: false,
        actions: ["view", "create", "edit", "delete", "export"],
        description: "Generate official receipts, CAD job slips, view receipt registry and print"
    },
    {
        key: "order-forms",
        name: "Order Form Templates",
        route: "/orders",
        parentKey: "orders",
        group: "Sales & CRM",
        showInSidebar: false,
        actions: ["view", "create", "edit", "delete"],
        description: "View templates; create templates; add, edit or remove dynamic order fields. Delete moves templates to Ex Orders (not permanent)"
    },
    {
        key: "ex-orders",
        name: "Ex Orders (Retrieve)",
        route: "/orders",
        parentKey: "orders",
        group: "Sales & CRM",
        showInSidebar: false,
        actions: ["view", "approve", "delete"],
        description: "Admin-only recovery bin: view, retrieve, or permanently delete orders and form templates. Do not grant to staff unless explicitly required"
    },
    {
        key: "order-inventory",
        name: "Inventory Verification",
        route: "/orders",
        parentKey: "orders",
        group: "Sales & CRM",
        showInSidebar: false,
        actions: ["view", "edit", "approve"],
        description: "Verify jewellery stock, gold/diamond availability, update shortage and notify PC Department"
    },
    {
        key: "job-card",
        name: "Job Card",
        route: "/orders/view/:id",
        parentKey: "orders",
        group: "Sales & CRM",
        showInSidebar: false,
        actions: ["view", "create", "edit", "delete", "approve"],
        description: "View, create, edit, soft-delete (move to Retrieve / Ex Orders), and retrieve deleted job cards on Order Details"
    },
    {
        key: "inventory",
        name: "Order Inventory",
        route: "/orders",
        parentKey: "orders",
        group: "Sales & CRM",
        showInSidebar: false,
        actions: ["view", "edit", "approve"],
        description: "Order inventory check, verification and material allocation"
    },
    {
        key: "payment",
        name: "Payment & Dispatch",
        route: "/payment",
        group: "Sales & CRM",
        showInSidebar: false,
        isParent: true,
        actions: ["view"],
        description: "Client accounts, payment receipts and dispatch follow-up controls"
    },
    {
        key: "payment-accounts",
        name: "Accounts & Receipts",
        route: "/payment",
        parentKey: "payment",
        group: "Sales & CRM",
        showInSidebar: false,
        actions: ["view", "create", "delete", "export"],
        description: "View client balances and article accounts, receive payments and export receipt history"
    },
    {
        key: "payment-dispatch",
        name: "Dispatch Tracking & Follow-ups",
        route: "/payment",
        parentKey: "payment",
        group: "Sales & CRM",
        showInSidebar: false,
        actions: ["view", "create", "edit", "delete", "export"],
        description: "Create order dispatch tracking and update courier details, client feedback, issues and follow-ups"
    },

    // PRODUCTS
    {
        key: "products",
        name: "Products & Inventory",
        route: "/products",
        group: "Sales & CRM",
        showInSidebar: true,
        actions: ["view", "create", "edit", "delete", "export"],
        description: "Jewellery product catalogue, categories, gross/net weight and pricing"
    },

    // TASKS
    {
        key: "tasks",
        name: "Tasks & Workflow",
        route: "/tasks",
        group: "Management",
        showInSidebar: true,
        actions: ["view", "create", "edit", "delete", "approve", "export"],
        description: "Internal staff task delegation, deadlines, status and priority tracking"
    },
    {
        key: "tasks-all",
        name: "View All Tasks",
        route: "/tasks",
        parentKey: "tasks",
        group: "Management",
        showInSidebar: false,
        actions: ["view"],
        description: "Allow user to view all team tasks instead of only tasks assigned to them"
    },

    // CHECKLISTS
    {
        key: "checklists",
        name: "Checklists & SOPs",
        route: "/checklists",
        group: "Management",
        showInSidebar: true,
        actions: ["view", "create", "edit", "delete", "export"],
        description: "Store opening/closing procedures, security checks and daily audits"
    },

    // PC & PRODUCTION FOLLOW-UPS
    {
        key: "pcfollowups",
        name: "Follow Ups (PC & Production)",
        route: "/pcfollowups",
        group: "Management",
        showInSidebar: true,
        isParent: true,
        actions: ["view", "export"],
        description: "Centralized CRM, PC and Production follow-up system with daily tracking and email alerts"
    },
    {
        key: "pcfollowups-requests",
        name: "CRM → PC Requests",
        route: "/pcfollowups",
        parentKey: "pcfollowups",
        group: "Management",
        showInSidebar: false,
        actions: ["view", "create", "approve"],
        description: "View CRM-to-PC request queue; assign urgent/job articles to PC; accept incoming requests"
    },
    {
        key: "pcfollowups-active",
        name: "Active Follow-ups & Direct Add",
        route: "/pcfollowups",
        parentKey: "pcfollowups",
        group: "Management",
        showInSidebar: false,
        actions: ["view", "create", "edit", "delete"],
        description: "View active floor follow-ups; add direct records; edit order/stage details; soft-delete records"
    },
    {
        key: "pcfollowups-daily",
        name: "Daily Follow-up Updates",
        route: "/pcfollowups",
        parentKey: "pcfollowups",
        group: "Management",
        showInSidebar: false,
        actions: ["view", "create", "approve"],
        description: "View daily PC update logs; post daily status/delay/commitment updates; advance to next stage"
    },
    {
        key: "pcfollowups-pipeline",
        name: "Process Pipeline (20 Stages)",
        route: "/pcfollowups",
        parentKey: "pcfollowups",
        group: "Management",
        showInSidebar: false,
        actions: ["view"],
        description: "View 20-stage jewellery manufacturing progress board"
    },
    {
        key: "pcfollowups-reminders",
        name: "Reminders & Completed Archive",
        route: "/pcfollowups",
        parentKey: "pcfollowups",
        group: "Management",
        showInSidebar: false,
        actions: ["view", "edit"],
        description: "View overdue/today reminders and completed archive; send pings, snooze & acknowledge"
    },
    {
        key: "pcfollowups-all",
        name: "View All Departments' Follow-ups",
        route: "/pcfollowups",
        parentKey: "pcfollowups",
        group: "Management",
        showInSidebar: false,
        actions: ["view"],
        description: "Allow user to view follow-ups across all CRM and PC members instead of only own assigned/requested records"
    },
    {
        key: "pcfollowups-client-code",
        name: "View Client Codes & CRM Notes",
        route: "/pcfollowups",
        parentKey: "pcfollowups",
        group: "Management",
        showInSidebar: false,
        actions: ["view"],
        description: "Allow viewing Client Codes and internal CRM request notes (keep unchecked for floor Production staff)"
    },

    // USERS
    {
        key: "users",
        name: "Users & Staff",
        route: "/users",
        group: "Management",
        showInSidebar: true,
        actions: ["view", "create", "edit", "delete"],
        description: "Employee user accounts, designations, roles and security credentials"
    },

    // HR ONBOARDING & DEPARTMENT
    {
        key: "hr-onboarding",
        name: "HR & Onboarding",
        route: "/hr-onboarding",
        group: "Management",
        showInSidebar: true,
        isParent: true,
        actions: ["view", "create", "edit", "delete", "export"],
        description: "Employee verification, KYC documentation and candidate onboarding"
    },
    {
        key: "hr-hiring",
        name: "Hiring & Candidates",
        route: "/hr-onboarding",
        parentKey: "hr-onboarding",
        group: "Management",
        showInSidebar: false,
        actions: ["view", "create", "edit", "delete", "export"],
        description: "Recruitment pipeline, job candidates, interviews and offer management"
    },
    {
        key: "hr-leaves",
        name: "Leaves & Attendance",
        route: "/hr-onboarding",
        parentKey: "hr-onboarding",
        group: "Management",
        showInSidebar: false,
        actions: ["view", "create", "edit", "approve"],
        description: "Staff attendance tracking, leave applications and manager approvals"
    },
    {
        key: "hr-payroll",
        name: "Payroll & Compensation",
        route: "/hr-onboarding",
        parentKey: "hr-onboarding",
        group: "Management",
        showInSidebar: false,
        actions: ["view", "create", "edit", "export"],
        description: "Monthly staff salary calculations, deductions, bonuses and payslips"
    },
    {
        key: "hr-resignation",
        name: "Resignations & Clearance",
        route: "/hr-onboarding",
        parentKey: "hr-onboarding",
        group: "Management",
        showInSidebar: false,
        actions: ["view", "create", "edit", "approve"],
        description: "Employee exit requests, notice periods, handovers and no-dues clearance"
    },

    // REPORTS
    {
        key: "reports",
        name: "Reports & Analytics",
        route: "/reports",
        group: "Management",
        showInSidebar: true,
        actions: ["view", "export"],
        description: "Sales analytics, financial turnover, stock reports and audit logs"
    },
    {
        key: "user-activity",
        name: "User Activity",
        route: "/activity",
        group: "System",
        showInSidebar: true,
        actions: ["view", "export"],
        description: "View team page activity and export daily activity reports"
    },

    // TICKETS
    {
        key: "tickets",
        name: "Tickets & Demands",
        route: "/tickets",
        group: "Management",
        showInSidebar: true,
        actions: ["view", "create", "edit", "delete", "export"],
        description: "Stock demand slips, vendor tickets, support issues and purchase orders"
    },

    // CHATS & MESSAGING
    {
        key: "chats",
        name: "Chats & Messaging",
        route: "/chats",
        group: "Management",
        showInSidebar: true,
        actions: ["view", "create", "edit", "delete", "export"],
        description: "Client conversations, team internal messaging, quotations and document sharing"
    },

    // CATEGORIES
    {
        key: "categories",
        name: "Categories Master",
        route: "/category",
        group: "Management",
        showInSidebar: true,
        actions: ["view", "create", "edit", "delete"],
        description: "Product categories, gold purity karats (18k/22k/24k) and collections"
    },

    // PERMISSIONS
    {
        key: "permissions",
        name: "Roles & Permissions",
        route: "/permissions",
        group: "Management",
        showInSidebar: true,
        actions: ["view", "edit"],
        description: "Role-based access matrix, subpage privileges and user authorizations"
    },

    // SETTINGS
    {
        key: "settings",
        name: "System Settings",
        route: "/settings",
        group: "Management",
        showInSidebar: true,
        actions: ["view", "edit"],
        description: "Workspace configuration, company profile and general preferences"
    },

    // BACKWARD COMPATIBILITY / LEGACY ACTION KEYS
    { key: "leads-add", name: "Add Leads", route: "/leads/add", parentKey: "crm-sales", group: "Sales & CRM", showInSidebar: false, isLegacy: true },
    { key: "leads-profile", name: "Leads Profile", route: "/leads/profile/:id", parentKey: "crm-sales", group: "Sales & CRM", showInSidebar: false, isLegacy: true },
    { key: "customers-add", name: "Add Customers", route: "/customers/add", parentKey: "crm-sales", group: "Sales & CRM", showInSidebar: false, isLegacy: true },
    { key: "deals-add", name: "Add Deals", route: "/deals/add", parentKey: "crm-sales", group: "Sales & CRM", showInSidebar: false, isLegacy: true },
    { key: "followups-add", name: "Add Followup", route: "/followups/add", parentKey: "crm-sales", group: "Sales & CRM", showInSidebar: false, isLegacy: true },
    { key: "followups-view", name: "View Followup", route: "/followups/view/:id", parentKey: "crm-sales", group: "Sales & CRM", showInSidebar: false, isLegacy: true },
    { key: "tasks-add", name: "Add Task", route: "/tasks/addtask", parentKey: "tasks", group: "Management", showInSidebar: false, isLegacy: true },
    { key: "tasks-view", name: "Task Details", route: "/tasks/taskview/:id", parentKey: "tasks", group: "Management", showInSidebar: false, isLegacy: true },
    { key: "checklists-add", name: "Add Checklist", route: "/checklists/add", parentKey: "checklists", group: "Management", showInSidebar: false, isLegacy: true },
    { key: "checklists-edit", name: "Edit Checklist", route: "/checklists/edit/:id", parentKey: "checklists", group: "Management", showInSidebar: false, isLegacy: true },
    { key: "users-add", name: "Add User", route: "/users/add-user", parentKey: "users", group: "Management", showInSidebar: false, isLegacy: true },
    { key: "users-profile", name: "User Profile", route: "/users/profile/:id", parentKey: "users", group: "Management", showInSidebar: false, isLegacy: true },
    { key: "admin-permissions", name: "Admin Permissions", route: "/adminpermission", parentKey: "permissions", group: "Management", showInSidebar: false, isLegacy: true },
    { key: "hr-onboarding-add", name: "Add Employee Documents", route: "/hr-onboarding/add", parentKey: "hr-onboarding", group: "Management", showInSidebar: false, isLegacy: true },
    { key: "hr-candidate-profile", name: "Candidate Profile", route: "/hr-onboarding/candidate/:id", parentKey: "hr-onboarding", group: "Management", showInSidebar: false, isLegacy: true }
];

module.exports = sidebarModules;
