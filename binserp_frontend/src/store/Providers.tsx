"use client";

import { useEffect, useRef } from "react";
import { Provider } from "react-redux";
import { makeStore, type AppStore } from "./index";
import { binsApi } from "./services/binsApi";
import { DATA_MUTATED_EVENT, type DataMutatedDetail } from "@/src/lib/cacheBridge";

export default function StoreProvider({ children }: { children: React.ReactNode }) {
  const storeRef = useRef<AppStore | null>(null);
  if (!storeRef.current) {
    storeRef.current = makeStore();
  }

  // Bridge direct apiPost/apiPut/apiPatch/apiDelete mutations into RTK Query cache invalidation
  useEffect(() => {
    const handleDataMutated = (ev: Event) => {
      const detail = (ev as CustomEvent<DataMutatedDetail>).detail;
      if (!detail || !Array.isArray(detail.tags) || detail.tags.length === 0) return;
      storeRef.current?.dispatch(binsApi.util.invalidateTags(detail.tags as any));
    };

    window.addEventListener(DATA_MUTATED_EVENT, handleDataMutated);
    return () => window.removeEventListener(DATA_MUTATED_EVENT, handleDataMutated);
  }, []);

  return <Provider store={storeRef.current}>{children}</Provider>;
}


