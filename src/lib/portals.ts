// Portal and sidebar definitions, taken from the Mini-SAP blueprint (Parts 4-7).
// `phase` is the blueprint build phase that delivers the screen; `ready` marks
// screens that exist in this build. Unbuilt screens show a placeholder page.

export type PortalRole = "VENDOR" | "MRP" | "CHIEF_MRP" | "ADMIN" | "PLANNING";

export type NavItem = { label: string; slug: string; phase: number; ready?: boolean; also?: string[] }; // also: other slugs that highlight this item

export type Portal = {
  role: PortalRole;
  base: string;
  title: string;
  nav: NavItem[];
};

export const PORTALS: Record<PortalRole, Portal> = {
  VENDOR: {
    role: "VENDOR",
    base: "/vendor",
    title: "Vendor Portal",
    nav: [
      { label: "Dashboard", slug: "", phase: 4, ready: true },
      { label: "Production Plan", slug: "production-plan", phase: 3, ready: true },
      { label: "FG Stock Details", slug: "fg-stock", phase: 4, ready: true },
      { label: "FG Stock Coverage Report", slug: "fg-coverage-report", phase: 5, ready: true },
      { label: "L2 Sub-Part Stock Availability", slug: "l2-stock", phase: 4, ready: true },
      { label: "KD Part Stock Availability (Weekly)", slug: "kd-stock", phase: 4, ready: true },
      { label: "Daily Material Requirement Plan", slug: "material-requirement", phase: 4, ready: true },
      { label: "Daily Checklist", slug: "checklist", phase: 4, ready: true },
      { label: "Alerts & Submission History", slug: "alerts", phase: 4, ready: true, also: ["history"] },
      { label: "My Profile", slug: "profile", phase: 2, ready: true },
    ],
  },
  MRP: {
    role: "MRP",
    base: "/mrp",
    title: "MRP Portal",
    nav: [
      { label: "Dashboard", slug: "", phase: 5, ready: true },
      { label: "Production Plan", slug: "production-plan", phase: 3, ready: true },
      { label: "Plan Feasibility", slug: "plan-feasibility", phase: 5, ready: true },
      { label: "Vendor Stock Details", slug: "coverage-status", phase: 5, ready: true },
      { label: "FG Stock Coverage Monitoring Report", slug: "fg-monitoring", phase: 5, ready: true },
      { label: "L2 Sub-Part Monitoring", slug: "l2-monitoring", phase: 5, ready: true },
      { label: "KD Part Monitoring", slug: "kd-monitoring", phase: 5, ready: true },
      { label: "Vendor Monitoring", slug: "vendors", phase: 2, ready: true },
      { label: "Daily Checklist Monitoring", slug: "checklist", phase: 5, ready: true },
      { label: "Alerts & Escalations", slug: "alerts", phase: 6, ready: true },
      { label: "Vendor Follow-up", slug: "followups", phase: 5, ready: true },
      { label: "Daily Reports", slug: "reports", phase: 5, ready: true },
      { label: "History & Analytics", slug: "history", phase: 5, ready: true },
      { label: "My Profile", slug: "profile", phase: 2, ready: true },
    ],
  },
  CHIEF_MRP: {
    role: "CHIEF_MRP",
    base: "/chief",
    title: "Chief MRP Portal",
    nav: [
      { label: "Dashboard", slug: "", phase: 7, ready: true },
      { label: "Individual MRP Reports", slug: "mrp-reports", phase: 7, ready: true },
      { label: "Consolidated MRP Reports", slug: "consolidated", phase: 7, ready: true },
      { label: "Consolidated FG Coverage Report", slug: "fg-coverage", phase: 7, ready: true },
      { label: "15-Parameter Checklist Alerts", slug: "checklist-alerts", phase: 7, ready: true },
      { label: "Consolidated Risk Heatmap", slug: "heatmap", phase: 7, ready: true },
      { label: "Production Plan Feasibility", slug: "plan-changes", phase: 7, ready: true },
      { label: "Analytics Report", slug: "power-bi", phase: 8, ready: true },
      { label: "Day-wise Management Reports", slug: "management-reports", phase: 7, ready: true },
      { label: "Vendor Performance Analysis", slug: "vendor-analysis", phase: 7, ready: true },
      { label: "Report History & Archive", slug: "archive", phase: 7, ready: true },
      { label: "My Profile", slug: "profile", phase: 2, ready: true },
    ],
  },
  ADMIN: {
    role: "ADMIN",
    base: "/admin",
    title: "Admin Portal",
    nav: [
      { label: "Dashboard", slug: "", phase: 9, ready: true },
      { label: "User Management", slug: "users", phase: 2, ready: true },
      { label: "MRP Management", slug: "mrps", phase: 2, ready: true },
      { label: "Roles & Permission Management", slug: "roles", phase: 9, ready: true },
      { label: "Audit Logs", slug: "audit", phase: 9, ready: true },
      { label: "System Settings", slug: "settings", phase: 2, ready: true },
      { label: "My Profile", slug: "profile", phase: 2, ready: true },
    ],
  },
  // The V5.1 schema adds a PLANNING role: the "authorised operational process"
  // that owns master data and production plans (blueprint 5.3, 5.4, 6).
  PLANNING: {
    role: "PLANNING",
    base: "/planning",
    title: "Planning & Master Data",
    nav: [
      { label: "Dashboard", slug: "", phase: 2, ready: true },
      { label: "Vendors", slug: "vendors", phase: 2, ready: true },
      { label: "Materials", slug: "materials", phase: 2, ready: true },
      { label: "Plants & Shops", slug: "plants", phase: 2, ready: true },
      { label: "Vendor-Material Allocations", slug: "allocations", phase: 2, ready: true },
      { label: "MRP-Vendor Assignments", slug: "assignments", phase: 2, ready: true },
      { label: "Production Plans", slug: "production-plan", phase: 3, ready: true },
      { label: "Plan Change Upload", slug: "plan-change", phase: 3, ready: true },
      { label: "My Profile", slug: "profile", phase: 2, ready: true },
    ],
  },
};

export function portalFor(role: PortalRole) {
  return PORTALS[role];
}

export function isPortalRole(v: string): v is PortalRole {
  return v in PORTALS;
}
