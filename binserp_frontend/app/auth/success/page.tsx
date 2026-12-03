"use client";

import { useEffect } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import { persistSession } from "@/src/lib/session";
import LoadingSpinner from "@/src/components/LoadingSpinner";
import { Suspense } from "react";

function AuthSuccessContent() {
  const router = useRouter();
  const searchParams = useSearchParams();

  useEffect(() => {
    const userType = searchParams.get("type");
    const encodedData = searchParams.get("data");

    if (userType && encodedData) {
      try {
        const decodedData = JSON.parse(atob(encodedData));

        // Clear query params from browser URL and history
        if (typeof window !== "undefined") {
          window.history.replaceState({}, document.title, window.location.pathname);
        }

        // JWT tokens are already set as HttpOnly cookies by the backend OAuth callback
        persistSession({
          accessMode: decodedData?.deviceInfo?.accessMode,
          userType: userType as any,
          user: decodedData
        });

        if (userType === "saasadmin") {
          router.push("/binssaas/dashboard");
        } else {
          router.push("/dashboard");
        }
      } catch (error) {
        console.error("Failed to parse auth data", error);
        router.push("/login?error=Invalid_Auth_Data");
      }
    } else {
      router.push("/login?error=Missing_Auth_Data");
    }
  }, [router, searchParams]);

  return (
    <div className="min-h-screen bg-gray-50 dark:bg-gray-900 flex flex-col justify-center items-center">
      <LoadingSpinner size="lg" />
      <h2 className="mt-4 text-xl font-semibold text-gray-700 dark:text-gray-300">
        Completing login...
      </h2>
    </div>
  );
}

export default function AuthSuccessPage() {
  return (
    <Suspense fallback={
      <div className="min-h-screen bg-gray-50 dark:bg-gray-900 flex justify-center items-center">
        <LoadingSpinner size="lg" />
      </div>
    }>
      <AuthSuccessContent />
    </Suspense>
  );
}
