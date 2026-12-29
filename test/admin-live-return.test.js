const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const test = require("node:test");

const service = require("../src/server/helper-app-service");
const { createLongPressController } = require("../src/lib/admin-live-return-press");

function fakeDatabase(onQuery = () => ({ rows: [] })) {
  const queries = [];
  return {
    queries,
    async query(sql, params) {
      queries.push({ sql, params });
      return onQuery(sql, params, queries.length - 1);
    },
  };
}

function fakeTimers() {
  let now = 0;
  let id = 0;
  const timers = new Map();
  return {
    clearTimer(timerId) {
      timers.delete(timerId);
    },
    setTimer(callback, delay) {
      id += 1;
      timers.set(id, { callback, at: now + delay });
      return id;
    },
    advance(milliseconds) {
      const end = now + milliseconds;
      while (true) {
        const next = [...timers.entries()]
          .filter(([, timer]) => timer.at <= end)
          .sort((left, right) => left[1].at - right[1].at)[0];
        if (!next) break;
        now = next[1].at;
        timers.delete(next[0]);
        next[1].callback();
      }
      now = end;
    },
  };
}

const pointer = (pointerId, pointerType = "mouse", patch = {}) => ({
  button: 0,
  clientX: 10,
  clientY: 20,
  isPrimary: true,
  pointerId,
  pointerType,
  ...patch,
});

test("site photo batch admin state is opt-in and does not fan out photos", async () => {
  const database = fakeDatabase();
  await service.listSitePhotoBatches(database, { tripIds: ["trip-1"], includePhotos: false });
  assert.doesNotMatch(database.queries[0].sql, /site_photo_batch_admin_states|is_unread|is_flagged/);

  await service.listSitePhotoBatches(database, {
    includeAdminState: true,
    includePhotos: false,
    tripIds: ["trip-1"],
  });
  const adminQuery = database.queries[1].sql;
  assert.match(adminQuery, /left join helper_app\.site_photo_batch_admin_states/);
  assert.match(adminQuery, /bool_or\(admin_state\.viewed_at is null\) as is_unread/);
  assert.match(adminQuery, /bool_or\(admin_state\.flagged_at is not null\) as is_flagged/);
  assert.match(adminQuery, /to_char\(max\(admin_state\.updated_at\) at time zone 'UTC'/);
  assert.match(adminQuery, /count\(p\.id\)::int as photo_count/);
});

test("quote reply admin state is opt-in on shared detail queries", async () => {
  const database = fakeDatabase();
  await service.listQuoteTasks(database, { tripIds: ["trip-1"] });
  assert.doesNotMatch(database.queries[0].sql, /quote_reply_admin_views|is_new/);

  await service.listQuoteTasks(database, { includeAdminReplyViews: true, tripIds: ["trip-1"] });
  assert.match(database.queries[1].sql, /left join helper_app\.quote_reply_admin_views qrav/);
  assert.match(database.queries[1].sql, /'is_new', qrav\.reply_id is null/);

  await service.listAuthorizedHelperQuoteTaskSummaries(database, {
    authUserId: "helper-user",
    tripId: "trip-1",
  });
  assert.doesNotMatch(database.queries[2].sql, /quote_reply_admin_views|unread_reply_count|latest_reply_at/);
});

test("admin quote summary counts latest replies without multiplying photo counts", async () => {
  const database = fakeDatabase();
  await service.listAdminQuoteTaskSummaries(database, { tripId: "trip-1" });
  const { sql, params } = database.queries[0];
  assert.deepEqual(params, ["trip-1"]);
  assert.match(sql, /unread_reply_count/);
  assert.match(sql, /latest_reply_at/);
  assert.match(sql, /unread_reply_ids/);
  assert.match(sql, /order by qpr\.updated_at desc, qpr\.id desc/);
  assert.match(sql, /count\(qtp\.id\)::int as photo_count/);
  assert.match(sql, /left join lateral/);
  const groupBy = sql.match(/group by([\s\S]*?)order by qt\.created_at/i)?.[1] || "";
  assert.match(groupBy, /reply_stats\.unread_reply_count/);
  assert.match(groupBy, /reply_stats\.latest_reply_at/);
  assert.match(groupBy, /reply_stats\.unread_reply_ids/);
});

test("admin unread counts are scoped to one trip and count quote tasks once", async () => {
  const database = fakeDatabase(() => ({ rows: [{ photos: 2, quote: 3 }] }));
  const tripId = "22222222-2222-4222-8222-222222222222";
  const counts = await service.getAdminLiveUnreadCounts(database, { tripId });
  assert.deepEqual(counts, { photos: 2, quote: 3 });
  assert.deepEqual(database.queries[0].params, [tripId]);
  assert.match(database.queries[0].sql, /count\(distinct qt\.id\)::int/);
  assert.match(database.queries[0].sql, /state\.viewed_at is null/);
  await assert.rejects(
    service.getAdminLiveUnreadCounts(fakeDatabase(), { tripId: "not-a-uuid" }),
    (error) => error.code === "invalid_input",
  );
});

test("marking a photo batch viewed is trip-scoped, first-write-only, and preserves flags", async () => {
  const batchId = "11111111-1111-4111-8111-111111111111";
  const tripId = "22222222-2222-4222-8222-222222222222";
  const database = fakeDatabase(() => ({
    rows: [{ batch_id: batchId, viewed_at: "2026-12-29T00:00:00Z", admin_state_updated_at: "2026-12-29T00:00:00Z" }],
  }));
  await service.markAdminSitePhotoBatchViewed(database, {
    actorUserId: "admin-1",
    batchId,
    tripId,
  });
  const { sql, params } = database.queries[0];
  assert.deepEqual(params, [batchId, tripId, "admin-1"]);
  assert.match(sql, /where b\.id = \$1 and b\.trip_id = \$2/);
  assert.match(sql, /viewed_at = coalesce\(current_state\.viewed_at/);
  assert.match(sql, /to_char\(updated_at at time zone 'UTC'/);
  assert.match(sql, /viewed_by = case[\s\S]*current_state\.viewed_at is null[\s\S]*else current_state\.viewed_by/);
  assert.doesNotMatch(sql, /set[\s\S]*flagged_at\s*=/i);

  await assert.rejects(
    service.markAdminSitePhotoBatchViewed(fakeDatabase(), {
      actorUserId: "admin-1",
      batchId,
      tripId: "33333333-3333-4333-8333-333333333333",
    }),
    (error) => error.code === "batch_not_found",
  );
});

test("batch flag writes require an explicit boolean and leave viewed fields alone", async () => {
  const batchId = "11111111-1111-4111-8111-111111111111";
  const tripId = "22222222-2222-4222-8222-222222222222";
  const database = fakeDatabase(() => ({
    rows: [{ batch_id: batchId, is_flagged: false, admin_state_updated_at: "2026-12-29T00:00:00Z" }],
  }));
  await assert.rejects(
    service.setAdminSitePhotoBatchFlag(database, {
      actorUserId: "admin-1",
      batchId,
      flagged: "toggle",
      tripId,
    }),
    (error) => error.code === "invalid_input",
  );
  assert.equal(database.queries.length, 0);

  await service.setAdminSitePhotoBatchFlag(database, {
    actorUserId: "admin-1",
    batchId,
    flagged: false,
    tripId,
  });
  assert.deepEqual(database.queries[0].params, [batchId, tripId, false, "admin-1"]);
  assert.match(database.queries[0].sql, /where b\.id = \$1 and b\.trip_id = \$2/);
  assert.match(database.queries[0].sql, /set flagged_at = excluded\.flagged_at/);
  assert.match(database.queries[0].sql, /to_char\(updated_at at time zone 'UTC'/);
  assert.doesNotMatch(database.queries[0].sql, /set[\s\S]*viewed_at\s*=/i);
});

test("viewed quote reply ids are validated, scoped, and idempotent", async () => {
  const replyId = "11111111-1111-4111-8111-111111111111";
  const taskId = "33333333-3333-4333-8333-333333333333";
  const tripId = "22222222-2222-4222-8222-222222222222";
  const database = fakeDatabase(() => ({
    rows: [{ task_exists: true, valid_reply_count: 1, inserted_reply_count: 1 }],
  }));
  const result = await service.markAdminQuoteRepliesViewed(database, {
    actorUserId: "admin-1",
    replyIds: [replyId, replyId],
    taskId,
    tripId,
  });
  assert.deepEqual(result, { reply_ids: [replyId], viewed_reply_count: 1 });
  assert.deepEqual(database.queries[0].params, [taskId, tripId, [replyId], "admin-1"]);
  assert.match(database.queries[0].sql, /where id = \$1 and trip_id = \$2/);
  assert.match(database.queries[0].sql, /qpr\.trip_id = \$2/);
  assert.match(database.queries[0].sql, /where \(select count\(\*\) from valid_replies\) = cardinality/);
  assert.match(database.queries[0].sql, /on conflict \(reply_id\) do nothing/);

  await assert.rejects(
    service.markAdminQuoteRepliesViewed(fakeDatabase(() => ({
      rows: [{ task_exists: true, valid_reply_count: 0, inserted_reply_count: 0 }],
    })), {
      actorUserId: "admin-1",
      replyIds: [replyId],
      taskId,
      tripId,
    }),
    (error) => error.code === "invalid_input",
  );
  await assert.rejects(
    service.markAdminQuoteRepliesViewed(fakeDatabase(() => ({
      rows: [{ task_exists: false, valid_reply_count: 0, inserted_reply_count: 0 }],
    })), {
      actorUserId: "admin-1",
      replyIds: [replyId],
      taskId,
      tripId,
    }),
    (error) => error.code === "quote_task_not_found",
  );
  await assert.rejects(
    service.markAdminQuoteRepliesViewed(fakeDatabase(), {
      actorUserId: "admin-1",
      replyIds: ["not-a-uuid"],
      taskId,
      tripId,
    }),
    (error) => error.code === "invalid_input",
  );
});

test("migration backfill runs only when each state table is first created and both tables have RLS", () => {
  const migrationPath = path.join(__dirname, "..", "supabase", "migrations", "0020_helper_app_admin_live_return_states.sql");
  const migration = fs.readFileSync(migrationPath, "utf8");
  assert.match(migration, /if to_regclass\('helper_app\.site_photo_batch_admin_states'\) is null then/i);
  assert.match(migration, /if to_regclass\('helper_app\.quote_reply_admin_views'\) is null then/i);
  assert.match(migration, /insert into helper_app\.site_photo_batch_admin_states[\s\S]*from helper_app\.site_photo_batches/i);
  assert.match(migration, /insert into helper_app\.quote_reply_admin_views[\s\S]*from helper_app\.quote_photo_replies/i);
  assert.match(migration, /alter table helper_app\.site_photo_batch_admin_states enable row level security/i);
  assert.match(migration, /alter table helper_app\.quote_reply_admin_views enable row level security/i);
  assert.doesNotMatch(migration, /create policy/i);

  const checker = fs.readFileSync(path.join(__dirname, "..", "scripts", "check-schema.js"), "utf8");
  assert.match(checker, /"site_photo_batch_admin_states"/);
  assert.match(checker, /"quote_reply_admin_views"/);
});

test("long press swallows its completed click but leaves the next genuine tap intact", () => {
  const clock = fakeTimers();
  let toggles = 0;
  const press = createLongPressController({
    onLongPress: () => { toggles += 1; },
    setTimer: clock.setTimer,
    clearTimer: clock.clearTimer,
  });
  press.pointerDown(pointer(1));
  clock.advance(500);
  press.pointerUp(pointer(1));
  assert.equal(toggles, 1);
  assert.equal(press.shouldSwallowClick(1), true);

  press.pointerDown(pointer(2));
  assert.equal(press.shouldSwallowClick(1), false);
  press.pointerUp(pointer(2));
});

test("movement past ten pixels cancels a pending long press", () => {
  const clock = fakeTimers();
  let toggles = 0;
  const press = createLongPressController({
    onLongPress: () => { toggles += 1; },
    setTimer: clock.setTimer,
    clearTimer: clock.clearTimer,
  });
  press.pointerDown(pointer(1, "touch"));
  press.pointerMove(pointer(1, "touch", { clientY: 31 }));
  clock.advance(600);
  assert.equal(toggles, 0);
});

test("pointercancel, pointerleave, and scroll cancellation stop the timer", () => {
  for (const cancel of ["pointerCancel", "pointerLeave", "cancel"]) {
    const clock = fakeTimers();
    let toggles = 0;
    const press = createLongPressController({
      onLongPress: () => { toggles += 1; },
      setTimer: clock.setTimer,
      clearTimer: clock.clearTimer,
    });
    press.pointerDown(pointer(1, "touch"));
    if (cancel === "cancel") press.cancel();
    else press[cancel](pointer(1, "touch"));
    clock.advance(600);
    assert.equal(toggles, 0, `${cancel} should cancel the timer`);
  }
});

test("Android touch contextmenu after long press does not toggle twice", () => {
  const clock = fakeTimers();
  let toggles = 0;
  const press = createLongPressController({
    onLongPress: () => { toggles += 1; },
    setTimer: clock.setTimer,
    clearTimer: clock.clearTimer,
  });
  press.pointerDown(pointer(1, "touch"));
  clock.advance(500);
  press.pointerUp(pointer(1, "touch"));
  press.contextMenu();
  assert.equal(toggles, 1);
  assert.equal(press.shouldSwallowClick(1), true);
});

test("mouse contextmenu cancels its active timer, toggles once, and swallows the following click", () => {
  const clock = fakeTimers();
  let toggles = 0;
  const press = createLongPressController({
    clearTimer: clock.clearTimer,
    onLongPress: () => { toggles += 1; },
    setTimer: clock.setTimer,
  });

  press.pointerDown(pointer(1, "mouse"));
  press.contextMenu();
  assert.equal(toggles, 1);
  assert.equal(press.isActive(), false);

  clock.advance(500);
  assert.equal(toggles, 1);
  assert.equal(press.shouldSwallowClick(1), true);

  press.pointerDown(pointer(2, "mouse"));
  assert.equal(press.shouldSwallowClick(1), false);
});

test("mouse contextmenu does not retoggle a press completed by its timer", () => {
  const clock = fakeTimers();
  let toggles = 0;
  const press = createLongPressController({
    clearTimer: clock.clearTimer,
    onLongPress: () => { toggles += 1; },
    setTimer: clock.setTimer,
  });

  press.pointerDown(pointer(1, "mouse"));
  clock.advance(500);
  assert.equal(toggles, 1);
  press.contextMenu();
  assert.equal(toggles, 1);
  assert.equal(press.isActive(), false);
  assert.equal(press.shouldSwallowClick(1), true);
});

test("desktop and keyboard context menus toggle once and prevent click swallowing", () => {
  let toggles = 0;
  const press = createLongPressController({ onLongPress: () => { toggles += 1; } });
  press.contextMenu();
  assert.equal(toggles, 1);
  assert.equal(press.shouldSwallowClick(0), false);
});
