import { NextResponse } from "next/server";

import { getCurrentAdmin } from "../../../../../src/server/current-session";
import database from "../../../../../src/server/database";
import service from "../../../../../src/server/helper-app-service";

const noStore = { "Cache-Control": "private, no-store" };

export async function GET(request: Request) {
  try {
    await getCurrentAdmin();
  } catch {
    return NextResponse.json({ error: "請先登入管理員帳號。" }, { status: 401, headers: noStore });
  }

  const tripId = String(new URL(request.url).searchParams.get("tripId") || "").trim();
  if (!tripId) {
    return NextResponse.json({ error: "缺少行程資訊。" }, { status: 400, headers: noStore });
  }

  try {
    const counts = await service.getAdminLiveUnreadCounts(database.getDatabasePool(), { tripId });
    return NextResponse.json({ counts }, { headers: noStore });
  } catch (error) {
    const code = (error as { code?: string }).code;
    const status = code === "invalid_input" ? 400 : 500;
    const message = status === 400 ? (error as Error).message : "即時回傳數量載入失敗。";
    return NextResponse.json({ error: message }, { status, headers: noStore });
  }
}
