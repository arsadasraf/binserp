import { API_BASE_URL, getApiBaseUrl } from "@/src/utils/config";
import { clearSession } from "@/src/lib/session";

interface FetchOptions extends RequestInit {
  token?: string | null;
  _retry?: boolean;
}

let isRefreshing = false;
let isRedirectingToLogin = false;
let failedQueue: Array<{ resolve: (token: string | null) => void; reject: (error: any) => void }> = [];

const processQueue = (error: any, token: string | null = null) => {
  failedQueue.forEach((prom) => {
    if (error) {
      prom.reject(error);
    } else {
      prom.resolve(token);
    }
  });
  failedQueue = [];
};

export const apiRequest = async (
  endpoint: string,
  options: FetchOptions = {}
): Promise<Response> => {
  const { token: _ignoredToken, _retry, ...fetchOptions } = options;

  const headers: Record<string, string> = {
    ...(fetchOptions.headers as Record<string, string>),
  };

  // Only set Content-Type to application/json if body is not FormData
  if (!(fetchOptions.body instanceof FormData)) {
    headers["Content-Type"] = "application/json";
  }

  // Authentication is strictly via server-set HttpOnly cookies sent automatically by credentials: "include"
  const baseUrl = typeof window !== "undefined" ? getApiBaseUrl() : API_BASE_URL;
  const url = endpoint.startsWith("http") ? endpoint : `${baseUrl}${endpoint}`;

  try {
    const response = await fetch(url, {
      credentials: "include", // Send HttpOnly cookies automatically
      ...fetchOptions,
      headers,
    });

    // Handle 401 Token Expiration with automated silent HttpOnly-cookie refresh
    if (
      response.status === 401 &&
      !_retry &&
      !endpoint.includes("/login") &&
      !endpoint.includes("/refresh")
    ) {
      if (isRefreshing) {
        return new Promise<string | null>((resolve, reject) => {
          failedQueue.push({ resolve, reject });
        }).then(() => {
          return apiRequest(endpoint, {
            ...options,
            _retry: true,
          });
        });
      }

      isRefreshing = true;
      try {
        const refreshUrl = `${baseUrl}/api/auth/refresh`;
        const refreshRes = await fetch(refreshUrl, {
          method: "POST",
          credentials: "include",
          headers: {
            "Content-Type": "application/json",
          },
        });

        if (refreshRes.ok) {
          isRefreshing = false;
          processQueue(null, "refreshed");

          return apiRequest(endpoint, {
            ...options,
            _retry: true,
          });
        } else {
          isRefreshing = false;
          processQueue(new Error("Session expired"), null);
          if (typeof window !== "undefined" && !isRedirectingToLogin && !window.location.pathname.startsWith("/login")) {
            isRedirectingToLogin = true;
            await clearSession();
            window.location.href = "/login";
          }
          return response;
        }
      } catch (refreshErr) {
        isRefreshing = false;
        processQueue(refreshErr, null);
        return response;
      }
    }

    return response;
  } catch (error: any) {
    console.warn("API Request Error:", error?.message || error);
    throw new Error(error?.message || "Network error. Please check your connection and try again.");
  }
};

const handleApiResponse = async (response: Response) => {
  const contentType = response.headers.get("content-type");
  const isJson = contentType && contentType.includes("application/json");

  if (!response.ok) {
    let errorMsg = `HTTP error! status: ${response.status}`;
    if (isJson) {
      try {
        const error = await response.json();
        if (error && error.message) errorMsg = error.message;
      } catch {}
    } else {
      try {
        const text = await response.text();
        if (text && text.length < 200 && !text.includes("<")) errorMsg = text;
      } catch {}
    }
    throw new Error(errorMsg);
  }

  if (isJson) {
    return response.json();
  }
  const text = await response.text();
  try {
    return JSON.parse(text);
  } catch {
    return { data: text, raw: text };
  }
};

export const apiGet = async (endpoint: string, token?: string | null) => {
  const response = await apiRequest(endpoint, {
    method: "GET",
    token,
  });

  return handleApiResponse(response);
};

export const apiPost = async (endpoint: string, data: any, token?: string | null) => {
  const isFormData = data instanceof FormData;
  const response = await apiRequest(endpoint, {
    method: "POST",
    body: isFormData ? data : JSON.stringify(data),
    token,
  });

  return handleApiResponse(response);
};

export const apiPut = async (endpoint: string, data: any, token?: string | null) => {
  const isFormData = data instanceof FormData;
  const response = await apiRequest(endpoint, {
    method: "PUT",
    body: isFormData ? data : JSON.stringify(data),
    token,
  });

  return handleApiResponse(response);
};

export const apiPatch = async (endpoint: string, data: any, token?: string | null) => {
  const isFormData = data instanceof FormData;
  const response = await apiRequest(endpoint, {
    method: "PATCH",
    body: isFormData ? data : JSON.stringify(data),
    token,
  });

  return handleApiResponse(response);
};

export const apiDelete = async (endpoint: string, token?: string | null) => {
  const response = await apiRequest(endpoint, {
    method: "DELETE",
    token,
  });

  return handleApiResponse(response);
};


