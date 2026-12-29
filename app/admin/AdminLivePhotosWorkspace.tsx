"use client";

import { Check, Flag, Maximize2, RefreshCw, Share2 } from "lucide-react";
import Link from "next/link";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { PointerEvent as ReactPointerEvent } from "react";

import { Button } from "../components/ui/button";
import { PhotoLightbox } from "../components/PhotoAnnotationEditor";
import { RetryableError } from "../components/RetryableState";
import { cn } from "../../src/lib/utils";
import { useStaleResource } from "../../src/lib/client-resource-cache";
import { createLongPressController } from "../../src/lib/admin-live-return-press.js";
import { useAdminLiveTrips, type AdminLiveTrip } from "./useAdminLiveTrips";
import { NewPill, useAdminLiveUnreadCounts } from "./LiveReturnMarks";

type Trip = AdminLiveTrip;

type SitePhoto = {
  id: string;
  original_filename?: string | null;
  storage_key?: string | null;
  signed_url: string;
  sort_order: number;
};

type SitePhotoBatchSummary = {
  batch_number?: number;
  created_at: string;
  id: string;
  is_flagged?: boolean;
  is_unread?: boolean;
  note?: string | null;
  photo_count: number;
  admin_state_updated_at?: string | null;
};

type SitePhotoBatch = SitePhotoBatchSummary & { photos: SitePhoto[] };
type BatchStateOverride = {
  is_flagged?: boolean;
  flagUpdatedAt?: string | null;
  is_unread?: boolean;
  unreadUpdatedAt?: string | null;
};

export function AdminLivePhotosWorkspace({
  initialTripId,
  initialTrips,
}: {
  initialTripId?: string;
  initialTrips?: Trip[];
}) {
  const { loadTrips: refreshTrips, loadingTrips, trips, tripsError } = useAdminLiveTrips(initialTrips);
  const [selectedTripId, setSelectedTripId] = useState(initialTripId || "");
  const [selectedBatchId, setSelectedBatchId] = useState("");
  const [selectedPhotoIds, setSelectedPhotoIds] = useState<Set<string>>(new Set());
  const [previewPhoto, setPreviewPhoto] = useState<SitePhoto | null>(null);
  const [message, setMessage] = useState("");
  const [batchStateOverrides, setBatchStateOverrides] = useState<Map<string, BatchStateOverride>>(
    () => new Map(),
  );
  const viewRequests = useRef(new Set<string>());
  const unreadCounts = useAdminLiveUnreadCounts(selectedTripId);

  const loadBatchSummaries = useCallback(async (signal: AbortSignal) => {
    const response = await fetch(
      `/api/admin/live/site-photo-batches?tripId=${encodeURIComponent(selectedTripId)}`,
      { cache: "no-store", signal },
    );
    const body = await response.json();
    if (!response.ok) throw new Error(body.error || "現場照片批次載入失敗。");
    return (body.batches || []) as SitePhotoBatchSummary[];
  }, [selectedTripId]);
  const batchList = useStaleResource<SitePhotoBatchSummary[]>({
    enabled: Boolean(selectedTripId),
    fetcher: loadBatchSummaries,
    key: `admin:live-photo-batches:${selectedTripId || "none"}`,
    protectLocalWrites: true,
    refreshIntervalMs: 8_000,
    staleTimeMs: 5_000,
  });

  const loadBatchDetail = useCallback(async (signal: AbortSignal) => {
    const response = await fetch(
      `/api/admin/live/site-photo-batches/${encodeURIComponent(selectedBatchId)}?tripId=${encodeURIComponent(selectedTripId)}`,
      { cache: "no-store", signal },
    );
    const body = await response.json();
    if (!response.ok) throw new Error(body.error || "現場照片載入失敗。");
    return body.batch as SitePhotoBatch;
  }, [selectedBatchId, selectedTripId]);
  const batchDetail = useStaleResource<SitePhotoBatch | null>({
    enabled: Boolean(selectedTripId && selectedBatchId),
    fetcher: loadBatchDetail,
    key: `admin:live-photo-batch:${selectedTripId || "none"}:${selectedBatchId || "none"}`,
    staleTimeMs: 30_000,
  });

  const serverBatches = batchList.data || [];
  const batches = useMemo(
    () => serverBatches.map((batch) => {
      const override = batchStateOverrides.get(batch.id);
      if (!override) return batch;
      const unreadConfirmed = hasReachedStateVersion(batch.admin_state_updated_at, override.unreadUpdatedAt);
      const flagConfirmed = hasReachedStateVersion(batch.admin_state_updated_at, override.flagUpdatedAt);
      return {
        ...batch,
        is_unread: override.is_unread !== undefined && !unreadConfirmed
          ? override.is_unread
          : batch.is_unread,
        is_flagged: override.is_flagged !== undefined && !flagConfirmed
          ? override.is_flagged
          : batch.is_flagged,
      };
    }),
    [batchStateOverrides, serverBatches],
  );
  const unreadBatches = useMemo(
    () => batches.filter((batch) => batch.is_unread).sort(sortNewestBatches),
    [batches],
  );
  const seenBatches = useMemo(
    () => batches.filter((batch) => !batch.is_unread).sort(sortNewestBatches),
    [batches],
  );
  const activeBatch = batchDetail.data;
  const allPhotos = activeBatch?.photos || [];
  const selectedPhotos = useMemo(
    () => allPhotos.filter((photo) => selectedPhotoIds.has(photo.id)),
    [allPhotos, selectedPhotoIds],
  );
  const batchNames = useMemo(() => buildBatchNames(batches), [batches]);
  const loadError = batchList.error || batchDetail.error || tripsError;

  useEffect(() => {
    if (!serverBatches.length) return;
    setBatchStateOverrides((current) => {
      let next: Map<string, BatchStateOverride> | null = null;
      for (const batch of serverBatches) {
        const override = current.get(batch.id);
        if (!override || !batch.admin_state_updated_at) continue;
        const cleared: BatchStateOverride = { ...override };
        if (hasReachedStateVersion(batch.admin_state_updated_at, override.unreadUpdatedAt)) {
          delete cleared.is_unread;
          delete cleared.unreadUpdatedAt;
        }
        if (hasReachedStateVersion(batch.admin_state_updated_at, override.flagUpdatedAt)) {
          delete cleared.is_flagged;
          delete cleared.flagUpdatedAt;
        }
        if (cleared.is_unread === undefined && cleared.is_flagged === undefined) {
          next ??= new Map(current);
          next.delete(batch.id);
        } else if (cleared !== override && (
          cleared.is_unread !== override.is_unread || cleared.is_flagged !== override.is_flagged
        )) {
          next ??= new Map(current);
          next.set(batch.id, cleared);
        }
      }
      return next || current;
    });
  }, [serverBatches]);

  useEffect(() => {
    if (!selectedBatchId || activeBatch?.id !== selectedBatchId) return;
    const batch = batches.find((item) => item.id === selectedBatchId);
    const requestKey = `${selectedTripId}:${selectedBatchId}`;
    if (!batch?.is_unread || viewRequests.current.has(requestKey)) return;
    viewRequests.current.add(requestKey);
    updateBatchOverride(selectedBatchId, { is_unread: false, unreadUpdatedAt: null });
    void (async () => {
      try {
        const response = await fetch(
          `/api/admin/live/site-photo-batches/${encodeURIComponent(selectedBatchId)}/viewed?tripId=${encodeURIComponent(selectedTripId)}`,
          { method: "POST" },
        );
        const body = await response.json();
        if (!response.ok) throw new Error(body.error || "標記新照片失敗。");
        updateBatchOverride(selectedBatchId, {
          is_unread: false,
          unreadUpdatedAt: body.state?.admin_state_updated_at || null,
        });
        batchList.setData((current = []) => current.map((batch) => (
          batch.id === selectedBatchId
            ? {
                ...batch,
                is_unread: false,
                ...(body.state?.admin_state_updated_at
                  ? { admin_state_updated_at: body.state.admin_state_updated_at }
                  : {}),
              }
            : batch
        )));
        await unreadCounts.refresh();
      } catch {
        clearBatchOverride(selectedBatchId, "is_unread");
        setMessage("照片已載入；新回傳仍會保留在未讀區。稍後可再試。");
      }
    })();
  }, [activeBatch?.id, batches, selectedBatchId, selectedTripId, unreadCounts.refresh]);

  function updateBatchOverride(batchId: string, patch: BatchStateOverride) {
    setBatchStateOverrides((current) => {
      const next = new Map(current);
      next.set(batchId, { ...next.get(batchId), ...patch });
      return next;
    });
  }

  function clearBatchOverride(batchId: string, field: "is_flagged" | "is_unread") {
    setBatchStateOverrides((current) => {
      const existing = current.get(batchId);
      if (!existing) return current;
      const next = new Map(current);
      const cleared = { ...existing };
      delete cleared[field];
      delete cleared[field === "is_unread" ? "unreadUpdatedAt" : "flagUpdatedAt"];
      if (cleared.is_flagged === undefined && cleared.is_unread === undefined) next.delete(batchId);
      else next.set(batchId, cleared);
      return next;
    });
  }

  function toggleBatchFlag(batch: SitePhotoBatchSummary) {
    const flagged = !batch.is_flagged;
    updateBatchOverride(batch.id, { is_flagged: flagged, flagUpdatedAt: null });
    void (async () => {
      try {
        const response = await fetch(
          `/api/admin/live/site-photo-batches/${encodeURIComponent(batch.id)}/flag?tripId=${encodeURIComponent(selectedTripId)}`,
          {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ flagged }),
          },
        );
        const body = await response.json();
        if (!response.ok) throw new Error(body.error || "旗標更新失敗。");
        updateBatchOverride(batch.id, {
          is_flagged: body.state?.is_flagged === true,
          flagUpdatedAt: body.state?.admin_state_updated_at || null,
        });
        batchList.setData((current = []) => current.map((item) => (
          item.id === batch.id
            ? {
                ...item,
                is_flagged: body.state?.is_flagged === true,
                ...(body.state?.admin_state_updated_at
                  ? { admin_state_updated_at: body.state.admin_state_updated_at }
                  : {}),
              }
            : item
        )));
        void batchList.refresh();
      } catch (error) {
        clearBatchOverride(batch.id, "is_flagged");
        setMessage(error instanceof Error ? error.message : "旗標更新失敗，請再試一次。");
      }
    })();
  }

  function selectTrip(tripId: string) {
    setSelectedTripId(tripId);
    setSelectedBatchId("");
    setSelectedPhotoIds(new Set());
    setPreviewPhoto(null);
    setBatchStateOverrides(new Map());
    viewRequests.current.clear();
    const url = new URL(window.location.href);
    url.searchParams.set("view", "live");
    url.searchParams.set("liveTripId", tripId);
    url.searchParams.set("liveSection", "photos");
    window.history.replaceState(window.history.state, "", url.toString());
  }

  function selectBatch(batchId: string) {
    if (!batchId && selectedBatchId) {
      viewRequests.current.delete(`${selectedTripId}:${selectedBatchId}`);
    }
    setSelectedBatchId(batchId);
    setSelectedPhotoIds(new Set());
    setPreviewPhoto(null);
  }

  function togglePhoto(photoId: string) {
    setSelectedPhotoIds((current) => {
      const next = new Set(current);
      if (next.has(photoId)) next.delete(photoId);
      else next.add(photoId);
      return next;
    });
  }

  function selectAllPhotos() {
    setSelectedPhotoIds(new Set(allPhotos.map((photo) => photo.id)));
  }

  async function sharePhotos(photos: SitePhoto[]) {
    if (!photos.length) return;
    const nav = navigator as Navigator & {
      canShare?: (data: ShareData) => boolean;
      share?: (data: ShareData) => Promise<void>;
    };
    if (!nav.share) {
      await navigator.clipboard?.writeText(photos.map((photo) => photo.signed_url).join("\n"));
      setMessage("已複製分享連結。");
      return;
    }
    try {
      const files = await Promise.all(
        photos.map(async (photo, index) => {
          const response = await fetch(photo.signed_url);
          const blob = await response.blob();
          return new File([blob], photo.original_filename || `site-photo-${index + 1}.jpg`, {
            type: blob.type || "image/jpeg",
          });
        }),
      );
      if (nav.canShare?.({ files })) {
        await nav.share({ files });
        return;
      }
    } catch {
      // Fall through to URL sharing when the browser blocks file sharing.
    }
    await nav.share({ text: photos.map((photo) => photo.signed_url).join("\n"), title: "現場照片" });
  }

  return (
    <section className="grid gap-4">
      <div className="grid gap-3">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <h3 className="text-lg font-semibold">選擇要監聽的行程</h3>
          <Button
            disabled={batchList.isRefreshing || loadingTrips}
            onClick={() => {
              if (selectedTripId) void batchList.refresh();
              else void refreshTrips();
              if (selectedBatchId) void batchDetail.refresh();
            }}
            size="sm"
            type="button"
            variant="outline"
          >
            <RefreshCw className={cn("size-4", batchList.isRefreshing ? "animate-spin" : "")} />
            刷新
          </Button>
        </div>
        {loadingTrips ? (
          <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-3">
            {[0, 1, 2].map((item) => <div className="h-20 rounded-lg border bg-muted/60" key={item} />)}
          </div>
        ) : trips.length ? (
          <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-3">
            {trips.map((trip) => (
              <button
                className={cn(
                  "rounded-lg border bg-card p-3 text-left shadow-sm transition",
                  selectedTripId === trip.id ? "border-primary ring-2 ring-primary/20" : "hover:border-primary/50",
                )}
                key={trip.id}
                onClick={() => selectTrip(trip.id)}
                type="button"
              >
                <p className="font-semibold">{trip.trip_name}</p>
                <p className="mt-1 text-sm text-muted-foreground">{trip.helper_display_name || "未指派"}</p>
              </button>
            ))}
          </div>
        ) : (
          <div className="rounded-lg border border-dashed bg-card p-4 text-sm text-muted-foreground">目前沒有進行中的行程。</div>
        )}
      </div>

      {selectedTripId ? (
        <nav aria-label="即時回傳工作區" className="grid grid-cols-2 gap-2 lg:grid-cols-4">
          <Button type="button">現場照片<NewPill count={unreadCounts.data.photos} inverted /></Button>
          <Button asChild variant="outline"><Link href={`/admin?view=live&liveTripId=${encodeURIComponent(selectedTripId)}&liveSection=quote`}>詢價回覆<NewPill count={unreadCounts.data.quote} /></Link></Button>
          <Button asChild variant="outline"><Link href={`/admin?view=live&liveTripId=${encodeURIComponent(selectedTripId)}&liveSection=purchase`}>採買任務</Link></Button>
          <Button asChild variant="outline"><Link href={`/admin?view=live&liveTripId=${encodeURIComponent(selectedTripId)}&liveSection=staging`}>暫存訂單</Link></Button>
        </nav>
      ) : null}

      {loadError ? (
        <RetryableError
          message={loadError}
          onRetry={() => {
            if (selectedTripId) void batchList.refresh();
            else void refreshTrips();
            if (selectedBatchId) void batchDetail.refresh();
          }}
        />
      ) : null}
      {message ? <p aria-live="polite" className="text-sm text-muted-foreground" role="status">{message}</p> : null}

      {selectedTripId ? (
        selectedBatchId ? (
          <div className="grid gap-4">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div>
                <Button className="mb-2" onClick={() => selectBatch("")} size="sm" type="button" variant="outline">返回批次列表</Button>
                <h4 className="font-semibold">{activeBatch ? batchNames.get(activeBatch.id) || activeBatch.note || "現場照片" : "現場照片"}</h4>
                {activeBatch ? <p className="mt-1 text-sm text-muted-foreground">{activeBatch.photos.length} 張照片</p> : null}
              </div>
              {activeBatch ? (
                <div className="flex flex-wrap items-center gap-2">
                  <Button disabled={!allPhotos.length} onClick={selectAllPhotos} size="sm" type="button" variant="outline">全選</Button>
                  <Button disabled={!selectedPhotoIds.size} onClick={() => setSelectedPhotoIds(new Set())} size="sm" type="button" variant="outline">取消</Button>
                  <Button disabled={!selectedPhotos.length} onClick={() => void sharePhotos(selectedPhotos)} size="sm" type="button" variant="secondary"><Share2 className="size-4" />分享</Button>
                  <span className="text-sm text-muted-foreground">{selectedPhotoIds.size ? `${selectedPhotoIds.size} / ${allPhotos.length}` : `${allPhotos.length} 張`}</span>
                </div>
              ) : null}
            </div>
            {batchDetail.isLoading && !activeBatch ? (
              <div className="grid grid-cols-3 gap-2 sm:grid-cols-4 lg:grid-cols-6">{Array.from({ length: 12 }).map((_, index) => <div className="aspect-square rounded-md bg-muted" key={index} />)}</div>
            ) : activeBatch?.photos.length ? (
              <div className="grid grid-cols-3 gap-1.5 sm:grid-cols-4 md:grid-cols-5 lg:grid-cols-6">
                {activeBatch.photos.map((photo) => {
                  const selected = selectedPhotoIds.has(photo.id);
                  return (
                    <button className="group relative aspect-square overflow-hidden rounded-md bg-muted" key={photo.id} onClick={() => selectedPhotoIds.size ? togglePhoto(photo.id) : setPreviewPhoto(photo)} type="button">
                      <img alt={photo.original_filename || "現場照片"} className="size-full object-cover transition group-hover:scale-[1.02]" loading="lazy" src={photo.signed_url} />
                      <span className={cn("absolute right-2 top-2 grid size-7 place-items-center rounded-full border text-xs", selected ? "border-primary bg-primary text-primary-foreground" : "border-white/80 bg-black/35 text-white")} onClick={(event) => { event.stopPropagation(); togglePhoto(photo.id); }}>{selected ? <Check className="size-4" /> : ""}</span>
                      <span className="absolute bottom-2 right-2 grid size-7 place-items-center rounded-full bg-black/45 text-white opacity-0 transition group-hover:opacity-100"><Maximize2 className="size-4" /></span>
                    </button>
                  );
                })}
              </div>
            ) : batchDetail.isLoading ? null : (
              <div className="rounded-lg border border-dashed bg-card p-4 text-sm text-muted-foreground">尚未收到現場照片。</div>
            )}
          </div>
        ) : batchList.isLoading && !batches.length ? (
          <div className="grid gap-3">{Array.from({ length: 3 }).map((_, index) => <div className="h-20 animate-pulse rounded-lg border bg-muted" key={index} />)}</div>
        ) : batches.length ? (
          <div className="grid gap-5">
            {unreadBatches.length ? (
              <div className="grid gap-2">
                <h4 className="font-semibold">新回傳</h4>
                {unreadBatches.map((batch) => (
                  <LivePhotoBatchCard
                    batch={batch}
                    flagged={batch.is_flagged === true}
                    key={batch.id}
                    label={batchNames.get(batch.id) || batch.note || "照片批次"}
                    onFlag={() => toggleBatchFlag(batch)}
                    onOpen={() => selectBatch(batch.id)}
                  />
                ))}
              </div>
            ) : null}
            {seenBatches.length ? (
              <div className="grid gap-2">
                <h4 className="font-semibold">照片批次</h4>
                {seenBatches.map((batch) => (
                  <LivePhotoBatchCard
                    batch={batch}
                    flagged={batch.is_flagged === true}
                    key={batch.id}
                    label={batchNames.get(batch.id) || batch.note || "照片批次"}
                    onFlag={() => toggleBatchFlag(batch)}
                    onOpen={() => selectBatch(batch.id)}
                  />
                ))}
              </div>
            ) : null}
          </div>
        ) : (
          <div className="rounded-lg border border-dashed bg-card p-4 text-sm text-muted-foreground">尚未收到現場照片。</div>
        )
      ) : null}

      {previewPhoto ? (
        <PhotoLightbox
          alt={previewPhoto.original_filename || "現場照片"}
          onClose={() => setPreviewPhoto(null)}
          photo={previewPhoto}
        />
      ) : null}
    </section>
  );
}

function buildBatchNames(batches: SitePhotoBatchSummary[]) {
  const chronological = [...batches].sort((a, b) => `${a.created_at}-${a.id}`.localeCompare(`${b.created_at}-${b.id}`));
  return new Map(chronological.map((batch, index) => [batch.id, batch.note?.trim() || `批次${chineseBatchNumber(batch.batch_number || index + 1)}`]));
}

function chineseBatchNumber(value: number) {
  const digits = ["零", "一", "二", "三", "四", "五", "六", "七", "八", "九"];
  if (value <= 10) return value === 10 ? "十" : digits[value];
  if (value < 20) return `十${digits[value - 10]}`;
  const tens = Math.floor(value / 10);
  const ones = value % 10;
  return `${digits[tens]}十${ones ? digits[ones] : ""}`;
}

function formatBatchTime(value: string) {
  return new Date(value).toLocaleString("zh-TW", { timeZone: "Asia/Taipei" });
}

function sortNewestBatches(left: SitePhotoBatchSummary, right: SitePhotoBatchSummary) {
  return right.created_at.localeCompare(left.created_at) || right.id.localeCompare(left.id);
}

function hasReachedStateVersion(stateVersion?: string | null, targetVersion?: string | null) {
  return Boolean(stateVersion && targetVersion && stateVersion >= targetVersion);
}

function LivePhotoBatchCard({
  batch,
  flagged,
  label,
  onFlag,
  onOpen,
}: {
  batch: SitePhotoBatchSummary;
  flagged: boolean;
  label: string;
  onFlag: () => void;
  onOpen: () => void;
}) {
  const onFlagRef = useRef(onFlag);
  onFlagRef.current = onFlag;
  const pressRef = useRef<ReturnType<typeof createLongPressController> | null>(null);
  const scrollCancelRef = useRef<(() => void) | null>(null);
  if (!pressRef.current) {
    pressRef.current = createLongPressController({ onLongPress: () => onFlagRef.current() });
  }
  const press = pressRef.current;

  function stopScrollTracking() {
    if (!scrollCancelRef.current) return;
    window.removeEventListener("scroll", scrollCancelRef.current, true);
    scrollCancelRef.current = null;
  }

  useEffect(() => () => {
    press.cancel();
    stopScrollTracking();
  }, [press]);

  function onPointerDown(event: ReactPointerEvent<HTMLButtonElement>) {
    stopScrollTracking();
    press.pointerDown(event.nativeEvent);
    if (!press.isActive()) return;
    const cancelOnScroll = () => {
      press.cancel();
      stopScrollTracking();
    };
    scrollCancelRef.current = cancelOnScroll;
    window.addEventListener("scroll", cancelOnScroll, true);
  }

  function onPointerEnd(
    action: "pointerCancel" | "pointerLeave" | "pointerUp",
    event: ReactPointerEvent<HTMLButtonElement>,
  ) {
    press[action](event.nativeEvent);
    stopScrollTracking();
  }

  return (
    <button
      className={cn(
        "flex touch-pan-y select-none items-center justify-between gap-3 rounded-lg border bg-card p-3 text-left transition [-webkit-touch-callout:none]",
        batch.is_unread ? "border-primary ring-1 ring-primary" : "hover:border-primary/50",
      )}
      key={batch.id}
      onClick={(event) => {
        if (press.shouldSwallowClick(event.detail)) {
          event.preventDefault();
          event.stopPropagation();
          return;
        }
        onOpen();
      }}
      onContextMenu={(event) => {
        event.preventDefault();
        press.contextMenu();
      }}
      onPointerCancel={(event) => onPointerEnd("pointerCancel", event)}
      onPointerDown={onPointerDown}
      onPointerLeave={(event) => onPointerEnd("pointerLeave", event)}
      onPointerMove={(event) => press.pointerMove(event.nativeEvent)}
      onPointerUp={(event) => onPointerEnd("pointerUp", event)}
      onScrollCapture={() => {
        press.cancel();
        stopScrollTracking();
      }}
      type="button"
    >
      <span className="min-w-0">
        <span className="flex min-w-0 items-center gap-1.5">
          <span className="truncate font-semibold">{label}</span>
          {flagged ? <Flag aria-hidden="true" className="size-4 shrink-0 fill-amber-400 text-amber-700" /> : null}
          <span className="sr-only">{flagged ? "已加旗標" : "未加旗標"}</span>
        </span>
        <span className="mt-1 block text-xs text-muted-foreground">{formatBatchTime(batch.created_at)}</span>
      </span>
      {batch.is_unread ? (
        <NewPill label={`${batch.photo_count} 張新照片`} />
      ) : (
        <span className="shrink-0 text-sm text-muted-foreground">{batch.photo_count} 張照片</span>
      )}
    </button>
  );
}
