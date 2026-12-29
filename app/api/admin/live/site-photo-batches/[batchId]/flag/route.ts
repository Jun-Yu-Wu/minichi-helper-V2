import { NextResponse } from "next/server";

import { getCurrentAdmin } from "../../../../../../../src/server/current-session";
import database from "../../../../../../../src/server/database";
import service from "../../../../../../../src/server/helper-app-service";

const noStore = { "Cache-Control": "private, no-store" };

export async function POST(
  request: Request,
  { params }: { params: Promise<{ batchId: string }> },
) {
  let admin;
  try {
    admin = await getCurrentAdmin();
  } catch {
    return NextResponse.json({ error: "請先登入管理員帳號。" }, { status: 401, headers: noStore });
  }

  const { batchId } = await params;
  const tripId = String(new URL(request.url).searchParams.get("tripId") || "").trim();
  if (!batchId || !tripId) {
    return NextResponse.json({ error: "缺少照片批次資訊。" }, { status: 400, headers: noStore });
  }

  let body: { flagged?: unknown } | null;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ error: "旗標狀態格式不正確。" }, { status: 400, headers: noStore });
  }
  if (!body || typeof body !== "object" || typeof body.flagged !== "boolean") {
    return NextResponse.json({ error: "旗標狀態格式不正確。" }, { status: 400, headers: noStore });
  }

  try {
    const state = await service.setAdminSitePhotoBatchFlag(database.getDatabasePool(), {
      actorUserId: admin.user.id,
      batchId,
      flagged: body.flagged,
      tripId,
    });
    return NextResponse.json({ state }, { headers: noStore });
  } catch (error) {
    const code = (error as { code?: string }).code;
    const status = code === "batch_not_found" ? 404 : code === "invalid_input" ? 400 : 500;
    const message = status === 500 ? "照片批次旗標更新失敗。" : (error as Error).message;
    return NextResponse.json({ error: message }, { status, headers: noStore });
  }
}
