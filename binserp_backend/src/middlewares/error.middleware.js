import { ApiError } from "../utils/ApiError.js";
import { formatHumanReadableError } from "../utils/humanReadableError.js";

export const globalErrorHandler = (err, req, res, next) => {
  // Always log full raw details on the backend server console for debugging
  if (err instanceof ApiError && err.statusCode < 500) {
    console.warn(`[Client ${err.statusCode}] ${err.message}`);
  } else if (err?.name === "JsonWebTokenError" || err?.name === "TokenExpiredError") {
    console.warn(`[Auth ${err.name}] ${err.message}`);
  } else {
    console.error("🔥 Global Error Handler:", err);
  }

  // Handle custom ApiError (still sanitize if a raw DB error message was wrapped inside ApiError)
  if (err instanceof ApiError) {
    const formatted = formatHumanReadableError(err.message, err.statusCode);
    return res.status(err.statusCode).json({
      success: false,
      message: formatted.message,
    });
  }

  // Translate MongoDB E11000, Mongoose ValidationError/CastError, Multer, JWT, network, or unhandled errors
  const formatted = formatHumanReadableError(err, err?.statusCode || 500);
  return res.status(formatted.statusCode).json({
    success: false,
    message: formatted.message,
  });
};
