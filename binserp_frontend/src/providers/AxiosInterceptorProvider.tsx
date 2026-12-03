"use client";

import { useEffect } from "react";
import axios from "axios";
import Swal from "sweetalert2";
import { API_BASE_URL, getApiBaseUrl } from "@/src/utils/config";
import { clearSession, updateRefreshedTokens, COOKIE_AUTH_FLAG } from "@/src/lib/session";

let isRefreshing = false;
let failedQueue: any[] = [];
let isSessionAlertActive = false;
let isGlobalAuthPatched = false;

const isPlaceholderBearer = (val: unknown): boolean => {
  if (typeof val !== "string") return false;
  const trimmed = val.trim();
  return (
    trimmed === `Bearer ${COOKIE_AUTH_FLAG}` ||
    trimmed === "Bearer null" ||
    trimmed === "Bearer undefined" ||
    trimmed === "Bearer" ||
    trimmed === "Bearer "
  );
};

// Initialize global HttpOnly-cookie transport immediately at module load time (before any child useEffect fires)
if (typeof window !== "undefined" && !isGlobalAuthPatched) {
  isGlobalAuthPatched = true;
  localStorage.removeItem("token");
  localStorage.removeItem("refreshToken");

  axios.defaults.withCredentials = true;
  axios.interceptors.request.use((config) => {
    config.withCredentials = true;
    if (config.headers) {
      const authVal = (config.headers as any).Authorization || (config.headers as any).authorization;
      if (isPlaceholderBearer(authVal)) {
        delete (config.headers as any).Authorization;
        delete (config.headers as any).authorization;
      }
    }
    return config;
  });

  const originalFetch = window.fetch.bind(window);
  window.fetch = (input: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
    try {
      const urlStr = typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url;
      const activeApiBase = getApiBaseUrl();
      const isApiCall =
        urlStr.startsWith("/api/") ||
        urlStr.startsWith(API_BASE_URL) ||
        urlStr.startsWith(activeApiBase) ||
        urlStr.includes("/api/");

      if (isApiCall) {
        const nextInit: RequestInit = { ...(init || {}) };
        if (!nextInit.credentials) {
          nextInit.credentials = "include";
        }
        if (nextInit.headers) {
          const hdrs = new Headers(nextInit.headers);
          const authVal = hdrs.get("Authorization");
          if (authVal && isPlaceholderBearer(authVal)) {
            hdrs.delete("Authorization");
            nextInit.headers = hdrs;
          }
        }
        return originalFetch(input, nextInit);
      }
    } catch {
      // Fallback to original fetch
    }
    return originalFetch(input, init);
  };
}

const processQueue = (error: any, token: string | null = null) => {
  failedQueue.forEach(prom => {
    if (error) {
      prom.reject(error);
    } else {
      prom.resolve(token);
    }
  });
  failedQueue = [];
};

export default function AxiosInterceptorProvider({ children }: { children: React.ReactNode }) {
  useEffect(() => {
    // Ensure all axios requests send HttpOnly cookies
    axios.defaults.withCredentials = true;

    const interceptor = axios.interceptors.response.use(
      (response) => response,
      async (error) => {
        const originalRequest = error.config;

        if (error.response && error.response.status === 401 && !originalRequest._retry) {
          const isLoginRoute = originalRequest.url && originalRequest.url.includes('/login');
          const isRefreshRoute = originalRequest.url && originalRequest.url.includes('/refresh');

          if (!isLoginRoute && !isRefreshRoute) {
            const initialErrorData = error.response?.data;
            const initialMsg = String(initialErrorData?.message || "");
            const isAnotherDeviceImmediate = initialMsg.toLowerCase().includes("another device");
            const isForceTerminated = initialMsg.toLowerCase().includes("terminated or logged out");
            const isDeactivatedImmediate = initialMsg.toLowerCase().includes("deactivated") || initialMsg.toLowerCase().includes("inactive");

            // If already kicked out by another device, force-logged out, or deactivated, do not attempt refresh
            if (!isAnotherDeviceImmediate && !isForceTerminated && !isDeactivatedImmediate) {
              if (isRefreshing) {
                try {
                  await new Promise<string | null>((resolve, reject) => {
                    failedQueue.push({ resolve, reject });
                  });
                  return axios(originalRequest);
                } catch (err) {
                  return Promise.reject(err);
                }
              }

              originalRequest._retry = true;
              isRefreshing = true;

              try {
                const refreshUrl = `${getApiBaseUrl()}/api/auth/refresh`;
                const refreshRes = await axios.post(
                  refreshUrl,
                  {},
                  { withCredentials: true }
                );

                const accessMode = refreshRes.data?.accessMode;
                updateRefreshedTokens(undefined, undefined, accessMode);

                if (originalRequest.headers) {
                  delete originalRequest.headers.Authorization;
                  delete originalRequest.headers.authorization;
                }

                isRefreshing = false;
                processQueue(null, "success");
                return axios(originalRequest);
              } catch (refreshError: any) {
                isRefreshing = false;
                processQueue(refreshError, null);
              }
            }

            const errorData = error.response?.data;
            const rawMsg = String(errorData?.message || "");
            const isDeactivated = rawMsg.toLowerCase().includes("deactivated") || rawMsg.toLowerCase().includes("inactive");
            const isAnotherDevice = rawMsg.toLowerCase().includes("another device");

            // Clear client session and cookies
            await clearSession();

            if (!isSessionAlertActive) {
              isSessionAlertActive = true;

              let alertTitle = 'Session Expired';
              let alertText = rawMsg || 'Your session has expired or is invalid. Please log in again.';

              if (isDeactivated) {
                alertTitle = 'Account Deactivated';
                alertText = rawMsg || 'Your account has been deactivated. Please contact an administrator.';
              } else if (isAnotherDevice) {
                alertTitle = 'Logged in from another device';
                alertText = rawMsg || 'You have been logged out because your account was logged into from another device.';
              }

              await Swal.fire({
                icon: 'error',
                title: alertTitle,
                text: alertText,
                confirmButtonColor: '#4f46e5',
                confirmButtonText: 'Go to Login',
                allowOutsideClick: false,
                background: '#ffffff',
                customClass: {
                  title: 'text-xl font-bold text-gray-900',
                  popup: 'rounded-2xl shadow-2xl border border-gray-100',
                }
              });

              isSessionAlertActive = false;
              window.location.href = '/login?logout=1';
            }
            return Promise.reject(error);
          }
        }
        return Promise.reject(error);
      }
    );

    return () => {
      axios.interceptors.response.eject(interceptor);
    };
  }, []);

  return <>{children}</>;
}
