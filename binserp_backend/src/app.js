import express from "express";
import cors from "cors";
import cookieParser from "cookie-parser";
import fs from 'fs';
import path from 'path';
import passport from "passport";
import { configurePassport } from "./config/passport.js";
import helmet from "helmet";
import rateLimit from "express-rate-limit";
import mongoSanitize from "express-mongo-sanitize";

const app = express();

app.set('trust proxy', 1); // Trust first reverse proxy hop (Nginx/Cloudflare) to prevent IP spoofing

const frontendUrl = process.env.FRONTEND_URL || "http://localhost:3000";
// ✅ Fixed CORS configuration for credentials support & local network access
app.use(
    cors({
        origin: function (origin, callback) {
            // Allow requests with no origin (like mobile apps or curl requests)
            if (!origin) return callback(null, true);

            // Allow configured frontend URL, any binserp.com subdomain, Capacitor/Ionic mobile app, or local network IP
            if (origin === frontendUrl ||
                (origin && /^https?:\/\/([a-zA-Z0-9-]+\.)?binserp\.com(:\d+)?$/.test(origin)) ||
                origin === "capacitor://localhost" ||
                origin === "ionic://localhost" ||
                origin === "https://localhost" ||
                origin === "http://localhost" ||
                origin.startsWith("http://localhost:") ||
                origin.startsWith("http://127.0.0.1:") ||
                origin.startsWith("http://192.168.") ||
                origin.startsWith("http://10.") ||
                origin.startsWith("http://172.") ||
                origin.startsWith("https://localhost:") ||
                origin.startsWith("https://127.0.0.1:") ||
                origin.startsWith("https://192.168.") ||
                origin.startsWith("https://10.") ||
                origin.startsWith("https://172.")) {
                return callback(null, true);
            }

            // In local development, permit request origin
            if (process.env.NODE_ENV !== "production") {
                return callback(null, true);
            }

            // If none of the above, deny CORS
            callback(new Error('Not allowed by CORS'));
        },
        credentials: true,
        methods: ["GET", "POST", "PUT", "PATCH", "DELETE", "OPTIONS"],
        allowedHeaders: ["Content-Type", "Authorization", "x-refresh-token", "Accept", "Origin", "X-Requested-With"],
    })
);
// app.use(cors());


app.use(express.json({ limit: "16mb" }));
app.use(express.urlencoded({ extended: true, limit: "16mb" }));
app.use(express.static("public", {
    setHeaders: (res, filePath) => {
        res.setHeader("X-Content-Type-Options", "nosniff");
        // Sandbox uploaded static assets so browsers will not execute HTML/JS in application origin
        if (filePath.includes("temp") || filePath.includes("uploads")) {
            res.setHeader("Content-Security-Policy", "default-src 'none'; sandbox");
        }
    }
}));
app.use(cookieParser());

// Security Middlewares - allow cross-origin resource sharing between frontend and backend
app.use(
    helmet({
        crossOriginResourcePolicy: { policy: "cross-origin" },
    })
);

// Prevent stale browser/proxy HTTP caching on live API JSON responses (static assets remain cached)
// Also sanitize raw MongoDB/Mongoose error messages on 4xx/5xx responses across all controllers
app.use("/api", (_req, res, next) => {
    res.setHeader("Cache-Control", "no-store, no-cache, must-revalidate, proxy-revalidate");
    res.setHeader("Pragma", "no-cache");
    res.setHeader("Expires", "0");

    const originalJson = res.json.bind(res);
    res.json = (body) => {
        if (res.statusCode >= 400 && body && typeof body === "object" && !Array.isArray(body)) {
            const rawMessage = typeof body.message === "string" ? body.message : "";
            const rawError = typeof body.error === "string" ? body.error : "";

            if (isRawDatabaseErrorMessage(rawMessage) || isRawDatabaseErrorMessage(rawError)) {
                const sourceText = isRawDatabaseErrorMessage(rawMessage) ? rawMessage : rawError;
                const formatted = formatHumanReadableError(sourceText, res.statusCode);
                // Preserve full raw error in server console logs for debugging
                console.error(`[Sanitized ${res.statusCode} -> ${formatted.statusCode}]`, sourceText);

                if (res.statusCode >= 500 && formatted.statusCode < 500) {
                    res.status(formatted.statusCode);
                }
                const sanitizedBody = { ...body, message: formatted.message };
                if (typeof sanitizedBody.error === "string" && isRawDatabaseErrorMessage(sanitizedBody.error)) {
                    sanitizedBody.error = formatted.message;
                }
                return originalJson(sanitizedBody);
            }
        }
        return originalJson(body);
    };

    next();
});
// Fix for Express 5: req.query is a getter, so we must sanitize objects in-place instead of reassigning
app.use((req, res, next) => {
    ['body', 'params', 'headers', 'query'].forEach((key) => {
        if (req[key]) {
            mongoSanitize.sanitize(req[key]);
        }
    });
    next();
});

const apiLimiter = rateLimit({
    windowMs: 15 * 60 * 1000, // 15 minutes
    max: 2000, // Limit each IP to 2000 requests per window
    standardHeaders: true,
    legacyHeaders: false,
    message: { success: false, message: "Too many requests from this IP, please try again later." }
});

const authLimiter = rateLimit({
    windowMs: 15 * 60 * 1000, // 15 minutes
    max: 50, // Limit each IP to 50 failed auth attempts per window (safe for shared office/factory NAT)
    skipSuccessfulRequests: true,
    standardHeaders: true,
    legacyHeaders: false,
    message: { success: false, message: "Too many login attempts from this IP, please try again later." }
});

app.use("/api/", apiLimiter);
app.use("/api/user/login", authLimiter);
app.use("/api/company/login", authLimiter);
app.use("/api/auth/login", authLimiter);
app.use("/api/user/forgot-password", authLimiter);
app.use("/api/company/forgot-password", authLimiter);
app.use("/api/user/reset-password", authLimiter);
app.use("/api/company/reset-password", authLimiter);

// Passport Initialization
configurePassport();
app.use(passport.initialize());

// Global Request Logger

//routes import
import { globalErrorHandler } from "./middlewares/error.middleware.js";
import { formatHumanReadableError, isRawDatabaseErrorMessage } from "./utils/humanReadableError.js";
import companyRoutes from "./routes/company.routes.js";
import userRoutes from "./routes/user.routes.js";
import storeRoutes from "./routes/store.routes.js";
import salesRoutes from "./routes/sales.routes.js";
import hrRoutes from "./routes/hr.routes.js";
import ppcRoutes from "./routes/ppc.routes.js";
import saasAdminRoutes from "./routes/saasadmin.routes.js";
import visitorRoutes from "./routes/visitor.routes.js";
import vehicleRoutes from "./routes/vehicle.routes.js";
import employeeMovementRoutes from "./routes/employeeMovement.routes.js";
import hrPrefixRoutes from "./routes/hrPrefix.routes.js";
import maintenanceRoutes from "./routes/maintenance.routes.js";
import qualityRoutes from "./routes/quality.routes.js";
import crmRoutes from "./routes/crm.routes.js";
import authRoutes from "./routes/auth.routes.js";
import accountsRoutes from "./routes/accounts.routes.js";
import documentRoutes from "./routes/document.routes.js";
import purchaseRoutes from "./routes/purchase.routes.js";
import mrpRoutes from "./routes/mrp.routes.js";
import roleRoutes from "./routes/role.routes.js";
import reportsRoutes from "./routes/reports.routes.js";

//routes declaration
app.use("/api/company", companyRoutes);
app.use("/api/user", userRoutes);
app.use("/api/store", storeRoutes);
app.use("/api/sales", salesRoutes);
app.use("/api/hr", hrRoutes);
app.use("/api/ppc", ppcRoutes);
app.use("/api/saasadmin", saasAdminRoutes);
app.use("/saasadmin", saasAdminRoutes);
app.use("/api/visitor", visitorRoutes);
app.use("/api/vehicle", vehicleRoutes);
app.use("/api/employee-movement", employeeMovementRoutes);
app.use("/api/hr-prefix", hrPrefixRoutes);
app.use("/api/maintenance", maintenanceRoutes);
app.use("/api/quality", qualityRoutes);
app.use("/api/crm", crmRoutes);
app.use("/api/auth", authRoutes);
app.use("/auth", authRoutes);
app.use("/api/accounts", accountsRoutes);
app.use("/api/documents", documentRoutes);
app.use("/api/purchase", purchaseRoutes);
app.use("/api/mrp", mrpRoutes);
app.use("/api/roles", roleRoutes);
app.use("/api/reports", reportsRoutes);

app.use(globalErrorHandler);
// http://localhost:8000/api/v1/users/register

export { app };
