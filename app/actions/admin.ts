"use server";

import { revalidatePath } from "next/cache";

import adminAuthorization from "../../src/server/admin-authorization";
import database from "../../src/server/database";
import service from "../../src/server/helper-app-service";
import helperInvitations from "../../src/server/helper-invitations";
import { createR2ObjectStore } from "../../src/server/r2-object-store";
import { createPrivilegedSupabaseClient, createServerSupabaseClient } from "../../src/server/supabase";

export type AdminActionResult = {
  approvalRevoked?: boolean;
  changedCount?: number;
  error?: string;
  ok?: true;
  settlement?: any;
};

async function requireAdmin() {
  return adminAuthorization.authorizeAdminByAllowlist(
    await createServerSupabaseClient(),
  );
}

function formText(formData: FormData, name: string) {
  return String(formData.get(name) || "").trim();
}

function formVersion(formData: FormData) {
  return Number(formData.get("expectedVersion"));
}

function actionError(error: unknown): AdminActionResult {
  console.error("Admin action failed", error);
  return { error: error instanceof Error ? error.message : "操作失敗，請稍後再試。" };
}

export async function createHelperAction(
  _previousState: AdminActionResult,
  formData: FormData,
): Promise<AdminActionResult> {
  try {
    await requireAdmin();
    await service.createHelperProfile(database.getDatabasePool(), {
      authUserId: formText(formData, "authUserId"),
      bankAccountName: formText(formData, "bankAccountName"),
      bankAccountNumber: formText(formData, "bankAccountNumber"),
      bankCode: formText(formData, "bankCode"),
      compensationMode: formText(formData, "compensationMode") || "hourly",
      displayName: formText(formData, "displayName"),
      email: formText(formData, "email"),
      helperFxRate: formText(formData, "helperFxRate"),
      hourlyRateTwd: formText(formData, "hourlyRateTwd"),
      region: formText(formData, "region"),
    });
    revalidatePath("/admin");
    return { ok: true };
  } catch (error) {
    return actionError(error);
  }
}

export async function createHelperInvitationAction(
  _previousState: AdminActionResult,
  formData: FormData,
): Promise<AdminActionResult> {
  try {
    await requireAdmin();
    const supabase = createPrivilegedSupabaseClient();
    await helperInvitations.createHelperInvitation({
      authAdmin: supabase.auth.admin,
      database: database.getDatabasePool(),
      input: {
        bankAccountName: formText(formData, "bankAccountName"),
        bankAccountNumber: formText(formData, "bankAccountNumber"),
        bankCode: formText(formData, "bankCode"),
        compensationMode: formText(formData, "compensationMode") || "hourly",
        displayName: formText(formData, "displayName"),
        email: formText(formData, "email"),
        helperFxRate: formText(formData, "helperFxRate"),
        hourlyRateTwd: formText(formData, "hourlyRateTwd"),
        region: formText(formData, "region"),
      },
    });
    revalidatePath("/admin");
    return { ok: true };
  } catch (error) {
    return actionError(error);
  }
}

export async function resendHelperInvitationAction(formData: FormData): Promise<AdminActionResult> {
  try {
    await requireAdmin();
    const result = await database.getDatabasePool().query(
      `select *
       from helper_app.helper_profiles
       where id = $1 and is_active = true
       limit 1`,
      [formText(formData, "helperId")],
    );
    const helper = result.rows[0];
    if (!helper) throw new Error("找不到啟用中的小幫手資料。");
    const supabase = createPrivilegedSupabaseClient();
    await helperInvitations.resendHelperInvitation({
      authAdmin: supabase.auth.admin,
      helper,
    });
    revalidatePath("/admin");
    return { ok: true };
  } catch (error) {
    return actionError(error);
  }
}

export async function deactivateHelperAction(formData: FormData) {
  try {
    await requireAdmin();
    await service.deactivateHelperProfile(
      database.getDatabasePool(),
      formText(formData, "helperId"),
    );
    revalidatePath("/admin");
  } catch (error) {
    console.error("Deactivate helper action failed", error);
  }
}

export async function updateHelperAction(
  _previousState: AdminActionResult,
  formData: FormData,
): Promise<AdminActionResult> {
  try {
    await requireAdmin();
    await service.updateHelperProfile(
      database.getDatabasePool(),
      formText(formData, "helperId"),
      {
        authUserId: formText(formData, "authUserId"),
        bankAccountName: formText(formData, "bankAccountName"),
        bankAccountNumber: formText(formData, "bankAccountNumber"),
        bankCode: formText(formData, "bankCode"),
        compensationMode: formText(formData, "compensationMode") || "hourly",
        displayName: formText(formData, "displayName"),
        email: formText(formData, "email"),
        helperFxRate: formText(formData, "helperFxRate"),
        hourlyRateTwd: formText(formData, "hourlyRateTwd"),
        region: formText(formData, "region"),
      },
    );
    revalidatePath("/admin");
    return { ok: true };
  } catch (error) {
    return actionError(error);
  }
}

export async function createTripAction(
  _previousState: AdminActionResult,
  formData: FormData,
): Promise<AdminActionResult> {
  try {
    await requireAdmin();
    await service.createTrip(database.getDatabasePool(), {
      assignedHelperId: formText(formData, "assignedHelperId"),
      businessDate: formText(formData, "businessDate"),
      location: formText(formData, "location"),
      scheduledTime: formText(formData, "scheduledTime"),
      timezone: formText(formData, "timezone") || "Asia/Tokyo",
      tripName: formText(formData, "tripName"),
    });
    revalidatePath("/admin");
    return { ok: true };
  } catch (error) {
    return actionError(error);
  }
}

export async function createQuoteTaskAction(
  _previousState: AdminActionResult,
  formData: FormData,
): Promise<AdminActionResult> {
  const startedAt = performance.now();
  try {
    const admin = await requireAdmin();
    const authenticatedAt = performance.now();
    const uploadedPhotosJson = formText(formData, "uploadedPhotosJson");
    await service.createQuoteTask(database.getDatabasePool(), {
      actorUserId: admin.user.id,
      instruction: formText(formData, "instruction"),
      photoIds: formData.getAll("photoIds").map((value) => String(value)),
      productName: formText(formData, "productName"),
      taskType: formText(formData, "taskType"),
      tripId: formText(formData, "tripId"),
      uploadedPhotos: uploadedPhotosJson ? JSON.parse(uploadedPhotosJson) : [],
    });
    const completedAt = performance.now();
    console.info(JSON.stringify({
      event: "admin_quote_task_created",
      authMs: Math.round(authenticatedAt - startedAt),
      databaseMs: Math.round(completedAt - authenticatedAt),
      totalMs: Math.round(completedAt - startedAt),
    }));
    return { ok: true };
  } catch (error) {
    return actionError(error);
  }
}

export async function createPurchaseTaskAction(
  _previousState: AdminActionResult,
  formData: FormData,
): Promise<AdminActionResult> {
  const startedAt = performance.now();
  try {
    const admin = await requireAdmin();
    const authenticatedAt = performance.now();
    const referencePhotosJson = formText(formData, "referencePhotosJson");
    await service.createPurchaseTask(database.getDatabasePool(), {
      actorUserId: admin.user.id,
      lineCommunityName: formText(formData, "lineCommunityName"),
      note: formText(formData, "note"),
      originalPriceJpy: formText(formData, "originalPriceJpy"),
      productType: formText(formData, "productType"),
      productName: formText(formData, "productName"),
      quantity: formText(formData, "quantity"),
      referencePhotos: referencePhotosJson ? JSON.parse(referencePhotosJson) : [],
      requiresFaceCheck: formData.get("requiresFaceCheck") === "on",
      reuseSourceTaskId: formText(formData, "reuseSourceTaskId"),
      reuseSourceTemplateId: formText(formData, "reuseSourceTemplateId"),
      salePriceTwd: formText(formData, "salePriceTwd"),
      tripId: formText(formData, "tripId"),
    });
    const completedAt = performance.now();
    console.info(JSON.stringify({
      event: "admin_purchase_task_created",
      authMs: Math.round(authenticatedAt - startedAt),
      databaseMs: Math.round(completedAt - authenticatedAt),
      totalMs: Math.round(completedAt - startedAt),
    }));
    return { ok: true };
  } catch (error) {
    return actionError(error);
  }
}

export async function editPurchaseTaskAction(formData: FormData): Promise<AdminActionResult> {
  try {
    const admin = await requireAdmin();
    await service.editPurchaseTask(database.getDatabasePool(), {
      actorUserId: admin.user.id,
      expectedVersion: formVersion(formData),
      note: formText(formData, "note"),
      originalPriceJpy: formText(formData, "originalPriceJpy"),
      productType: formText(formData, "productType"),
      productName: formText(formData, "productName"),
      purchaseTaskId: formText(formData, "purchaseTaskId"),
      quantity: formText(formData, "quantity"),
      salePriceTwd: formText(formData, "salePriceTwd"),
    });
    revalidatePath("/admin");
    revalidatePath("/helper");
    return { ok: true };
  } catch (error) {
    return actionError(error);
  }
}

export async function createRebuyTaskAction(
  _previousState: AdminActionResult,
  formData: FormData,
): Promise<AdminActionResult> {
  try {
    const admin = await requireAdmin();
    const referencePhotosJson = formText(formData, "referencePhotosJson");
    await service.createRebuyTask(database.getDatabasePool(), {
      actorUserId: admin.user.id,
      assignedHelperId: formText(formData, "assignedHelperId"),
      instructions: formText(formData, "instructions"),
      lineCommunityName: formText(formData, "lineCommunityName"),
      originalPriceJpy: formText(formData, "originalPriceJpy"),
      productType: formText(formData, "productType"),
      productName: formText(formData, "productName"),
      quantity: formText(formData, "quantity"),
      referencePhotos: referencePhotosJson ? JSON.parse(referencePhotosJson) : [],
      salePriceTwd: formText(formData, "salePriceTwd"),
      sourcePurchaseTaskId: formText(formData, "sourcePurchaseTaskId"),
      visibility: formText(formData, "visibility") || "private",
    });
    revalidatePath("/admin");
    return { ok: true };
  } catch (error) {
    return actionError(error);
  }
}

export async function quickPublishPurchaseTaskAction(
  _previousState: AdminActionResult,
  formData: FormData,
): Promise<AdminActionResult> {
  const startedAt = performance.now();
  try {
    const admin = await requireAdmin();
    const authenticatedAt = performance.now();
    await service.quickPublishPurchaseTask(database.getDatabasePool(), {
      actorUserId: admin.user.id,
      lineCommunityName: formText(formData, "lineCommunityName"),
      note: formText(formData, "note"),
      originalPriceJpy: formText(formData, "originalPriceJpy"),
      productType: formText(formData, "productType"),
      productName: formText(formData, "productName"),
      quantity: formText(formData, "quantity"),
      quoteTaskPhotoId: formText(formData, "quoteTaskPhotoId"),
      requiresFaceCheck: formData.get("requiresFaceCheck") === "on",
      salePriceTwd: formText(formData, "salePriceTwd"),
      tripId: formText(formData, "tripId"),
    });
    const completedAt = performance.now();
    console.info(JSON.stringify({
      event: "admin_quick_purchase_task_created",
      authMs: Math.round(authenticatedAt - startedAt),
      databaseMs: Math.round(completedAt - authenticatedAt),
      totalMs: Math.round(completedAt - startedAt),
    }));
    return { ok: true };
  } catch (error) {
    return actionError(error);
  }
}

export async function reviewFaceCheckPurchaseAction(formData: FormData) {
  try {
    const admin = await requireAdmin();
    await service.reviewFaceCheckPurchaseTask(database.getDatabasePool(), {
      action: formText(formData, "reviewAction"),
      actorUserId: admin.user.id,
      adminReviewNote: formText(formData, "adminReviewNote"),
      purchaseTaskId: formText(formData, "purchaseTaskId"),
    });
    revalidatePath("/admin");
  } catch (error) {
    console.error("Face-check review action failed", error);
  }
}

export async function reopenPurchaseBatchAction(formData: FormData): Promise<AdminActionResult> {
  try {
    const admin = await requireAdmin();
    await service.reopenPurchaseBatch(database.getDatabasePool(), {
      actorUserId: admin.user.id,
      purchaseBatchId: formText(formData, "purchaseBatchId"),
    });
    revalidatePath("/admin");
    revalidatePath("/helper");
    return { ok: true };
  } catch (error) {
    return actionError(error);
  }
}

export async function reviewSettlementAction(formData: FormData) {
  const admin = await requireAdmin();
  await service.reviewSettlement(database.getDatabasePool(), {
    action: formText(formData, "reviewAction"),
    actorUserId: admin.user.id,
    adminReviewNote: formText(formData, "adminReviewNote"),
    jpyToTwdRate: formText(formData, "jpyToTwdRate"),
    settlementId: formText(formData, "settlementId"),
    transportDecision: formText(formData, "transportDecision"),
  });
  revalidatePath("/admin");
}

export async function setSettlementExchangeRateAction(
  _previousState: AdminActionResult,
  formData: FormData,
): Promise<AdminActionResult> {
  const startedAt = performance.now();
  try {
    const admin = await requireAdmin();
    const authorizedAt = performance.now();
    const settlement = await service.setSettlementExchangeRate(database.getDatabasePool(), {
      actorUserId: admin.user.id,
      jpyToTwdRate: formText(formData, "jpyToTwdRate"),
      settlementId: formText(formData, "settlementId"),
    });
    const completedAt = performance.now();
    console.info("admin_settlement_exchange_rate_saved", JSON.stringify({
      authMs: Math.round(authorizedAt - startedAt),
      dbMs: Math.round(completedAt - authorizedAt),
      totalMs: Math.round(completedAt - startedAt),
    }));
    return { ok: true, settlement };
  } catch (error) {
    return actionError(error);
  }
}

export async function recordSettlementPaymentAction(formData: FormData) {
  const admin = await requireAdmin();
  await service.recordSettlementPayment(database.getDatabasePool(), {
    actorUserId: admin.user.id,
    settlementId: formText(formData, "settlementId"),
    transferNotification: formText(formData, "transferNotification"),
  });
  revalidatePath("/admin");
}

export async function reviewWarehouseProofAction(formData: FormData) {
  const admin = await requireAdmin();
  await service.reviewWarehouseProof(database.getDatabasePool(), {
    actorUserId: admin.user.id,
    settlementId: formText(formData, "settlementId"),
  });
  revalidatePath("/admin");
}

export async function prepareStagingReviewAction(formData: FormData): Promise<AdminActionResult> {
  const startedAt = performance.now();
  try {
    const admin = await requireAdmin();
    const authenticatedAt = performance.now();
    await service.prepareStagingReview(database.getDatabasePool(), {
      actorUserId: admin.user.id,
      tripId: formText(formData, "tripId"),
    });
    const completedAt = performance.now();
    console.info("admin_staging_review_prepared", JSON.stringify({
      authMs: Math.round(authenticatedAt - startedAt),
      dbMs: Math.round(completedAt - authenticatedAt),
      totalMs: Math.round(completedAt - startedAt),
    }));
    revalidatePath("/admin");
    return { ok: true };
  } catch (error) {
    return actionError(error);
  }
}

export async function editReviewedStagingOrderAction(formData: FormData): Promise<AdminActionResult> {
  try {
    const admin = await requireAdmin();
    await service.editReviewedStagingOrder(database.getDatabasePool(), {
      actorUserId: admin.user.id,
      appearanceNotes: formText(formData, "appearanceNotes"),
      customerConfirmed: formData.get("customerConfirmed") === "on",
      exclusionReason: formText(formData, "exclusionReason"),
      isExcluded: formData.get("isExcluded") === "on",
      gachaItemsJson: formText(formData, "gachaItemsJson"),
      lineCommunityName: formText(formData, "lineCommunityName"),
      originalPriceJpy: formText(formData, "originalPriceJpy"),
      productType: formText(formData, "productType"),
      productName: formText(formData, "productName"),
      quantity: formText(formData, "quantity"),
      reviewedOrderId: formText(formData, "reviewedOrderId"),
      salePriceTwd: formText(formData, "salePriceTwd"),
    });
    revalidatePath("/admin");
    return { ok: true };
  } catch (error) {
    return actionError(error);
  }
}

export async function editReviewedStagingOrderPhotosAction(formData: FormData): Promise<AdminActionResult> {
  try {
    const admin = await requireAdmin();
    const photoIds = formData.getAll("photoId").map((value) => String(value));
    const included = new Set(formData.getAll("includePhoto").map((value) => String(value)));
    await service.editReviewedStagingOrderPhotos(database.getDatabasePool(), {
      actorUserId: admin.user.id,
      photos: photoIds.map((id) => ({
        id,
        includeInMerge: included.has(id),
        label: formText(formData, `photoLabel:${id}`),
      })),
      reviewedOrderId: formText(formData, "reviewedOrderId"),
    });
    revalidatePath("/admin");
    return { ok: true };
  } catch (error) {
    return actionError(error);
  }
}

export async function approveStagingMergeJobAction(formData: FormData): Promise<AdminActionResult> {
  const startedAt = performance.now();
  try {
    const admin = await requireAdmin();
    const authenticatedAt = performance.now();
    await service.approveStagingMergeJob(database.getDatabasePool(), {
      actorUserId: admin.user.id,
      expectedVersion: formVersion(formData),
      mergeJobId: formText(formData, "mergeJobId"),
    });
    const completedAt = performance.now();
    console.info("admin_staging_merge_approved", JSON.stringify({
      authMs: Math.round(authenticatedAt - startedAt),
      dbMs: Math.round(completedAt - authenticatedAt),
      totalMs: Math.round(completedAt - startedAt),
    }));
    revalidatePath("/admin");
    return { ok: true };
  } catch (error) {
    return actionError(error);
  }
}

export async function rejectStagingMergeJobAction(formData: FormData): Promise<AdminActionResult> {
  try {
    const admin = await requireAdmin();
    await service.rejectStagingMergeJob(database.getDatabasePool(), {
      actorUserId: admin.user.id,
      mergeJobId: formText(formData, "mergeJobId"),
      rejectionNote: formText(formData, "rejectionNote"),
    });
    revalidatePath("/admin");
    return { ok: true };
  } catch (error) {
    return actionError(error);
  }
}

export async function mergeApprovedStagingJobAction(formData: FormData): Promise<AdminActionResult> {
  const startedAt = performance.now();
  try {
    const admin = await requireAdmin();
    const authenticatedAt = performance.now();
    await service.mergeApprovedStagingJob(database.getDatabasePool(), {
      actorUserId: admin.user.id,
      expectedVersion: formVersion(formData),
      idempotencyKey: formText(formData, "idempotencyKey"),
      mergeJobId: formText(formData, "mergeJobId"),
      r2Store: createR2ObjectStore(),
    });
    const completedAt = performance.now();
    console.info("admin_staging_merge_completed", JSON.stringify({
      authMs: Math.round(authenticatedAt - startedAt),
      dbMs: Math.round(completedAt - authenticatedAt),
      totalMs: Math.round(completedAt - startedAt),
    }));
    revalidatePath("/admin");
    return { ok: true };
  } catch (error) {
    return actionError(error);
  }
}

export async function setReviewedStagingOrderSelectionAction(
  formData: FormData,
): Promise<AdminActionResult> {
  const startedAt = performance.now();
  try {
    const admin = await requireAdmin();
    const authenticatedAt = performance.now();
    const result = await service.setReviewedStagingOrderSelection(database.getDatabasePool(), {
      actorUserId: admin.user.id,
      exclusionReason: formText(formData, "exclusionReason"),
      expectedVersion: formVersion(formData),
      mergeJobId: formText(formData, "mergeJobId"),
      selectedOrderIds: formData.getAll("selectedOrderId").map((value) => String(value)),
    });
    const completedAt = performance.now();
    console.info("admin_staging_order_selection_saved", JSON.stringify({
      authMs: Math.round(authenticatedAt - startedAt),
      changedCount: result.changedCount,
      dbMs: Math.round(completedAt - authenticatedAt),
      mergeJobId: result.mergeJobId,
      totalMs: Math.round(completedAt - startedAt),
    }));
    revalidatePath("/admin");
    return {
      approvalRevoked: result.approvalRevoked,
      changedCount: result.changedCount,
      ok: true,
    };
  } catch (error) {
    return actionError(error);
  }
}

export async function activateTripAction(formData: FormData) {
  try {
    const admin = await requireAdmin();
    await service.activateTrip(database.getDatabasePool(), {
      actorUserId: admin.user.id,
      expectedVersion: formVersion(formData),
      tripId: formText(formData, "tripId"),
    });
    revalidatePath("/admin");
  } catch (error) {
    console.error("Activate trip action failed", error);
  }
}

export async function pauseTripConnectionAction(formData: FormData): Promise<AdminActionResult> {
  try {
    const admin = await requireAdmin();
    await service.pauseTripConnection(database.getDatabasePool(), {
      actorUserId: admin.user.id,
      expectedVersion: formVersion(formData),
      reason: formText(formData, "reason"),
      tripId: formText(formData, "tripId"),
    });
    revalidatePath("/admin");
    revalidatePath("/helper");
    return { ok: true };
  } catch (error) {
    return actionError(error);
  }
}

export async function resumeTripConnectionAction(formData: FormData): Promise<AdminActionResult> {
  try {
    const admin = await requireAdmin();
    await service.resumeTripConnection(database.getDatabasePool(), {
      actorUserId: admin.user.id,
      expectedVersion: formVersion(formData),
      reason: formText(formData, "reason"),
      tripId: formText(formData, "tripId"),
    });
    revalidatePath("/admin");
    revalidatePath("/helper");
    return { ok: true };
  } catch (error) {
    return actionError(error);
  }
}

export async function cancelTripAction(formData: FormData) {
  try {
    const admin = await requireAdmin();
    await service.cancelTrip(database.getDatabasePool(), {
      actorUserId: admin.user.id,
      expectedVersion: formVersion(formData),
      reason: formText(formData, "reason"),
      tripId: formText(formData, "tripId"),
    });
    revalidatePath("/admin");
  } catch (error) {
    console.error("Cancel trip action failed", error);
  }
}

export async function repairTripAction(
  _previousState: AdminActionResult,
  formData: FormData,
): Promise<AdminActionResult> {
  try {
    const admin = await requireAdmin();
    await service.repairTrip(database.getDatabasePool(), {
      actorUserId: admin.user.id,
      expectedVersion: formVersion(formData),
      patch: {
        admin_activated_at: formText(formData, "adminActivatedAt"),
        arrived_at: formText(formData, "arrivedAt"),
        canceled_at: formText(formData, "canceledAt"),
        departed_at: formText(formData, "departedAt"),
        ended_at: formText(formData, "endedAt"),
        status: formText(formData, "status"),
      },
      reason: formText(formData, "reason"),
      tripId: formText(formData, "tripId"),
    });
    revalidatePath("/admin");
    return { ok: true };
  } catch (error) {
    return actionError(error);
  }
}

export async function rebuildEndedTripSettlementAction(formData: FormData) {
  try {
    const admin = await requireAdmin();
    await service.ensureEndedTripSettlement(database.getDatabasePool(), {
      actorUserId: admin.user.id,
      expectedVersion: formVersion(formData),
      reason: formText(formData, "reason"),
      tripId: formText(formData, "tripId"),
    });
    revalidatePath("/admin");
  } catch (error) {
    console.error("Rebuild ended trip settlement action failed", error);
    throw error;
  }
}

export async function saveSitePhotoAction(formData: FormData) {
  try {
    const admin = await requireAdmin();
    await service.markSitePhotoSaved(database.getDatabasePool(), {
      actorUserId: admin.user.id,
      photoId: formText(formData, "photoId"),
    });
    revalidatePath("/admin");
  } catch (error) {
    console.error("Save site photo action failed", error);
  }
}
