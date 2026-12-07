import { NextResponse, type NextRequest } from "next/server";

const protectedRoutes = ["/dashboard"];

// Which departments can access each route prefix.
// Empty array = open to all authenticated users.
const departmentAccess: Record<string, string[]> = {
  "/dashboard/hr": ["HR", "HR EXECUTIVE", "HUMAN RESOURCES"],
  "/dashboard/store": [
    "STORE",
    "STORES",
    "STORE EXECUTIVE",
    "PURCHASE",
    "PURCHASE EXECUTIVE",
    "INVENTORY",
    "WAREHOUSE",
    "GENERAL STORE",
  ],
  "/dashboard/ppc": ["PPC", "PPC EXECUTIVE", "PRODUCTION", "MANUFACTURING"],
  "/dashboard/accounts": ["ACCOUNTS", "FINANCE", "ACCOUNTANT"],
  "/dashboard/reports": ["REPORTS"],
  "/dashboard/maintenance": ["MAINTENANCE", "ENGINEERING"],
  "/dashboard/quality": ["QUALITY", "QA", "QC", "QUALITY ASSURANCE", "QUALITY CONTROL"],
  "/dashboard/gate-entry": ["SECURITY", "GATE", "SECURITY GUARD"],
  "/dashboard/crm": ["CRM", "SALES", "MARKETING"],
  "/dashboard/material-requests": [], // open to all authenticated
};

// Departments with full access across all dashboards
const FULL_ACCESS_DEPTS = new Set([
  "CEO",
  "MD",
  "MANAGING DIRECTOR",
  "DIRECTOR",
  "GM",
  "GENERAL MANAGER",
  "MANAGER",
  "ADMIN",
  "SUPERADMIN",
  "ADMINISTRATOR",
]);

const routeToModuleKey: Record<string, string> = {
  "/dashboard/hr": "HR",
  "/dashboard/store": "STORE",
  "/dashboard/ppc": "PPC",
  "/dashboard/accounts": "ACCOUNTS",
  "/dashboard/reports": "REPORTS",
  "/dashboard/maintenance": "MAINTENANCE",
  "/dashboard/quality": "QUALITY",
  "/dashboard/gate-entry": "SECURITY",
  "/dashboard/crm": "CRM",
  "/dashboard/material-requests": "MATERIALREQUESTS",
};

export function proxy(request: NextRequest) {
  const { pathname } = request.nextUrl;
  const token = request.cookies.get("accessToken")?.value;
  const refreshToken =
    request.cookies.get("refreshToken")?.value ||
    request.cookies.get("saasAdminToken")?.value;
  const userType = request.cookies.get("userType")?.value;
  const department = decodeURIComponent(
    request.cookies.get("department")?.value || ""
  )
    .toUpperCase()
    .trim();
  const allowedModulesRaw = decodeURIComponent(
    request.cookies.get("allowedModules")?.value || ""
  )
    .toUpperCase()
    .trim();
  const allowedModulesSet = new Set(
    allowedModulesRaw ? allowedModulesRaw.split(",").map((m) => m.trim()).filter(Boolean) : []
  );

  const isProtected = protectedRoutes.some((route) =>
    pathname.startsWith(route)
  );

  // ── 1. Not authenticated → redirect to login ──────────────────────────────
  if (isProtected && !token && !refreshToken) {
    return NextResponse.redirect(new URL("/login", request.url));
  }

  if (isProtected) {
    // ── 2. Company admin / SaaS admin → admin section only ─────────────────
    if (userType === "company" || userType === "saasadmin") {
      if (
        pathname !== "/dashboard" &&
        !pathname.startsWith("/dashboard/admin")
      ) {
        return NextResponse.redirect(
          new URL("/dashboard/admin/overview", request.url)
        );
      }
      return NextResponse.next();
    }

    // ── 3. Employee type → allow all (dedicated employee section) ──────────
    if (userType === "employee") {
      return NextResponse.next();
    }

    // ── 4. Restrict /dashboard/admin to company/saasadmin only ─────────────
    if (pathname.startsWith("/dashboard/admin")) {
      return NextResponse.redirect(new URL("/dashboard", request.url));
    }

    // ── 5. Full-access roles or departments (GM, Admin, CEO…) → allow all ──
    if (
      allowedModulesSet.has("ALL") ||
      !department ||
      FULL_ACCESS_DEPTS.has(department)
    ) {
      return NextResponse.next();
    }

    // ── 6. Role & Department-based access control ──────────────────────────
    for (const [route, allowedDepts] of Object.entries(departmentAccess)) {
      if (!pathname.startsWith(route)) continue;
      // Empty array means open to all authenticated users
      if (allowedDepts.length === 0) break;

      // Allow if user's assigned RBAC role grants access to this module
      const requiredModule = routeToModuleKey[route];
      if (requiredModule && allowedModulesSet.has(requiredModule)) {
        break;
      }

      const isAllowed = allowedDepts.some(
        (allowed) =>
          department === allowed ||
          department.includes(allowed) ||
          allowed.includes(department)
      );
      if (!isAllowed) {
        return NextResponse.redirect(new URL("/dashboard", request.url));
      }
      break;
    }
  }

  // ── Handle /login ─────────────────────────────────────────────────────────
  if (pathname.startsWith("/login")) {
    const isLogoutAttempt = request.nextUrl.searchParams.has("logout");
    if (isLogoutAttempt) {
      const response = NextResponse.next();
      const host = (request.headers.get("host") || request.nextUrl.hostname || "").split(":")[0].toLowerCase();
      const isBinserpDomain = host === "binserp.com" || host.endsWith(".binserp.com");
      const cookieNames = [
        "accessToken",
        "refreshToken",
        "saasAdminToken",
        "userType",
        "department",
        "allowedModules",
        "displayName",
      ];
      cookieNames.forEach((name) => {
        response.cookies.delete(name);
        if (isBinserpDomain) {
          response.cookies.set(name, "", { path: "/", domain: ".binserp.com", maxAge: 0 });
        }
      });
      return response;
    }

    if (token && !isLogoutAttempt) {
      return NextResponse.redirect(new URL("/dashboard", request.url));
    }

    return NextResponse.next();
  }

  return NextResponse.next();
}

export const config = {
  matcher: ["/dashboard/:path*", "/login"],
};
