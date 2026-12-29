import { NextResponse } from "next/server";

import { getCurrentAdmin } from "../../../../../../../src/server/current-session";
import database from "../../../../../../../src/server/database";
import service from "../../../../../../../src/server/helper-app-service";

const noStore = { "Cache-Control": "private, no-store" };

export async function POST(
  request: Request,
  { params }: { params: Promise<{ taskId: string }> },
) {
  let admin;
  try {
    admin = await getCurrentAdmin();
  } catch {
    return NextResponse.json({ error: "請先登入管理員帳號。" }, { status: 401, headers: noStore });
  }

  const { taskId } = await params;
  const tripId = String(new URL(request.url).searchParams.get("tripId") || "").trim();
  if (!taskId || !tripId) {
    return NextResponse.json({ error: "缺少詢價任務資訊。" }, { status: 400, headers: noStore });
  }

  let body: { replyIds?: unknown } | null;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ error: "新回覆資訊格式不正確。" }, { status: 400, headers: noStore });
  }
  if (!body || typeof body !== "object" || !Array.isArray(body.replyIds) || body.replyIds.some((id) => typeof id !== "string")) {
    return NextResponse.json({ error: "新回覆資訊格式不正確。" }, { status: 400, headers: noStore });
  }

  try {
    const state = await service.markAdminQuoteRepliesViewed(database.getDatabasePool(), {
      actorUserId: admin.user.id,
      replyIds: body.replyIds,
      taskId,
      tripId,
    });
    return NextResponse.json({ state }, { headers: noStore });
  } catch (error) {
    const code = (error as { code?: string }).code;
    const status = code === "quote_task_not_found" ? 404 : code === "invalid_input" ? 400 : 500;
    const message = status === 500 ? "詢價新回覆已讀狀態更新失敗。" : (error as Error).message;
    return NextResponse.json({ error: message }, { status, headers: noStore });
  }
}
