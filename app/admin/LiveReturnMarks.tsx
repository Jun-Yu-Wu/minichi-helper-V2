"use client";

import { useCallback, useEffect, useRef, useState } from "react";

import { cn } from "../../src/lib/utils";

type LiveUnreadCounts = { photos: number; quote: number };

export function useAdminLiveUnreadCounts(tripId: string) {
  const [state, setState] = useState<{ counts: LiveUnreadCounts; tripId: string }>({
    counts: { photos: 0, quote: 0 },
    tripId,
  });
  const requestId = useRef(0);
  const controller = useRef<AbortController | null>(null);

  const refresh = useCallback(async () => {
    if (!tripId) return undefined;
    const currentRequestId = ++requestId.current;
    controller.current?.abort();
    const nextController = new AbortController();
    controller.current = nextController;
    try {
      const response = await fetch(
        `/api/admin/live/unread-counts?tripId=${encodeURIComponent(tripId)}`,
        { cache: "no-store", signal: nextController.signal },
      );
      const body = await response.json();
      if (!response.ok) throw new Error(body.error || "即時回傳數量載入失敗。");
      const counts = body.counts as LiveUnreadCounts;
      if (requestId.current === currentRequestId) setState({ counts, tripId });
      return counts;
    } catch (error) {
      if ((error as { name?: string }).name !== "AbortError") return undefined;
      return undefined;
    }
  }, [tripId]);

  useEffect(() => {
    if (!tripId) return undefined;
    void refresh();
    const interval = window.setInterval(() => void refresh(), 8_000);
    return () => {
      requestId.current += 1;
      controller.current?.abort();
      window.clearInterval(interval);
    };
  }, [refresh, tripId]);

  return { data: state.tripId === tripId ? state.counts : { photos: 0, quote: 0 }, refresh };
}

export function NewPill({
  count,
  inverted,
  label,
}: {
  count?: number;
  inverted?: boolean;
  label?: string;
}) {
  if (!label && !count) return null;
  return (
    <span
      aria-label={label || `${count} 筆新回傳`}
      className={cn(
        "inline-flex shrink-0 items-center justify-center rounded-full text-xs font-semibold",
        label ? "min-h-7 px-2.5 py-1" : "h-5 min-w-5 px-1.5",
        inverted ? "bg-primary-foreground text-primary" : "bg-primary text-primary-foreground",
      )}
    >
      {label || count}
    </span>
  );
}
