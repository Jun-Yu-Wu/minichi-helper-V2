const assert = require("node:assert/strict");
const test = require("node:test");

const config = require("../src/server/config");
const invitations = require("../src/server/helper-invitations");

const helperInput = {
  bankAccountName: "小幫手",
  bankAccountNumber: "123456",
  bankCode: "001",
  compensationMode: "hourly",
  displayName: "東京小幫手",
  email: " Helper@Example.com ",
  helperFxRate: "0.22",
  hourlyRateTwd: "300",
  region: "Tokyo",
};

function fakeDatabase(queryHandler) {
  const calls = [];
  return {
    calls,
    async query(sql, values) {
      calls.push({ sql, values });
      return queryHandler(sql, values, calls.length);
    },
  };
}

async function withEnv(values, callback) {
  const previous = new Map(Object.keys(values).map((key) => [key, process.env[key]]));
  for (const [key, value] of Object.entries(values)) process.env[key] = value;
  try {
    return await callback();
  } finally {
    for (const [key, value] of previous) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
  }
}

test("invites a helper and inserts a profile linked to the returned Auth user", async () => {
  await withEnv({ MINICHI_HELPER_APP_URL: "https://helper.example.test///" }, async () => {
    const database = fakeDatabase((_sql, _values, index) => index === 1
      ? { rows: [] }
      : { rows: [{ auth_user_id: "auth-user-1", is_active: true }] });
    const inviteCalls = [];
    const authAdmin = {
      async inviteUserByEmail(email, options) {
        inviteCalls.push({ email, options });
        return { data: { user: { email, id: "auth-user-1" } }, error: null };
      },
    };

    const profile = await invitations.createHelperInvitation({ authAdmin, database, input: helperInput });

    assert.equal(profile.auth_user_id, "auth-user-1");
    assert.equal(database.calls.length, 2);
    assert.match(database.calls[0].sql, /lower\(email\) = lower\(\$1\)/);
    assert.equal(database.calls[1].values[0], "auth-user-1");
    assert.equal(database.calls[1].values[1], "東京小幫手");
    assert.equal(database.calls[1].values[2], "helper@example.com");
    assert.equal(database.calls[1].values[4], 300);
    assert.equal(database.calls[1].values[5], 0.22);
    assert.equal(inviteCalls[0].email, "helper@example.com");
    assert.deepEqual(inviteCalls[0].options, {
      redirectTo: "https://helper.example.test/auth/set-password",
    });
  });
});

test("rejects an active duplicate email before calling Supabase", async () => {
  const database = fakeDatabase(() => ({ rows: [{ id: "active-profile" }] }));
  let inviteCalls = 0;
  await assert.rejects(
    invitations.createHelperInvitation({
      authAdmin: { inviteUserByEmail: async () => { inviteCalls += 1; } },
      database,
      input: helperInput,
    }),
    (error) => error.code === "email_already_active",
  );
  assert.equal(database.calls.length, 1);
  assert.equal(inviteCalls, 0);
});

test("maps an Auth email-already-registered error to manual binding guidance", async () => {
  await withEnv({ MINICHI_HELPER_APP_URL: "https://helper.example.test" }, async () => {
    const database = fakeDatabase(() => ({ rows: [] }));
    await assert.rejects(
      invitations.createHelperInvitation({
        authAdmin: {
          inviteUserByEmail: async () => ({
            data: { user: null },
            error: { code: "email_exists", message: "User already registered" },
          }),
        },
        database,
        input: helperInput,
      }),
      (error) => {
        assert.equal(error.code, "auth_email_already_registered");
        assert.match(error.message, /手動綁定小幫手/);
        return true;
      },
    );
    assert.equal(database.calls.length, 1);
  });
});

test("deletes the invited Auth user when profile insertion fails", async () => {
  await withEnv({ MINICHI_HELPER_APP_URL: "https://helper.example.test" }, async () => {
    const database = fakeDatabase((_sql, _values, index) => {
      if (index === 1) return { rows: [] };
      throw new Error("database insert failed");
    });
    const deletedUsers = [];
    await assert.rejects(
      invitations.createHelperInvitation({
        authAdmin: {
          inviteUserByEmail: async () => ({ data: { user: { id: "auth-user-2" } }, error: null }),
          deleteUser: async (id) => { deletedUsers.push(id); return { error: null }; },
        },
        database,
        input: helperInput,
      }),
      (error) => error.code === "profile_insert_failed",
    );
    assert.deepEqual(deletedUsers, ["auth-user-2"]);
  });
});

test("refuses to resend an invite for an Auth user who has signed in", async () => {
  let inviteCalls = 0;
  await assert.rejects(
    invitations.resendHelperInvitation({
      authAdmin: {
        getUserById: async () => ({
          data: { user: { email: "helper@example.com", last_sign_in_at: "2026-12-01T00:00:00Z" } },
          error: null,
        }),
        inviteUserByEmail: async () => { inviteCalls += 1; },
      },
      helper: { auth_user_id: "auth-user-3" },
    }),
    (error) => error.code === "invite_already_activated",
  );
  assert.equal(inviteCalls, 0);
});

test("resends an invite for an unconfirmed Auth user", async () => {
  await withEnv({ MINICHI_HELPER_APP_URL: "https://helper.example.test/" }, async () => {
    const inviteCalls = [];
    await invitations.resendHelperInvitation({
      authAdmin: {
        getUserById: async () => ({
          data: { user: { email: "helper@example.com", id: "auth-user-4" } },
          error: null,
        }),
        inviteUserByEmail: async (email, options) => {
          inviteCalls.push({ email, options });
          return { data: { user: { email, id: "auth-user-4" } }, error: null };
        },
      },
      helper: { auth_user_id: "auth-user-4" },
    });
    assert.deepEqual(inviteCalls, [{
      email: "helper@example.com",
      options: { redirectTo: "https://helper.example.test/auth/set-password" },
    }]);
  });
});

test("set-password rejects non-invite links before verifying a token", async () => {
  let verifyCalls = 0;
  await assert.rejects(
    invitations.setHelperPassword({
      auth: { verifyOtp: async () => { verifyCalls += 1; } },
      authAdmin: {},
      cookieStore: {},
      database: fakeDatabase(() => ({ rows: [] })),
      input: { confirmPassword: "long-enough-password", password: "long-enough-password", token_hash: "secret", type: "recovery" },
      setAuthCookies: () => true,
    }),
    (error) => error.code === "invalid_invite_type",
  );
  assert.equal(verifyCalls, 0);
});

test("set-password rejects short passwords and mismatched confirmation", async (t) => {
  const base = {
    auth: { verifyOtp: async () => { throw new Error("must not verify"); } },
    authAdmin: {},
    cookieStore: {},
    database: fakeDatabase(() => ({ rows: [] })),
    setAuthCookies: () => true,
  };
  await t.test("short password", async () => {
    await assert.rejects(
      invitations.setHelperPassword({
        ...base,
        input: { confirmPassword: "short", password: "short", token_hash: "token", type: "invite" },
      }),
      (error) => error.code === "password_too_short",
    );
  });
  await t.test("mismatched confirmation", async () => {
    await assert.rejects(
      invitations.setHelperPassword({
        ...base,
        input: { confirmPassword: "different-password", password: "long-enough-password", token_hash: "token", type: "invite" },
      }),
      (error) => error.code === "password_mismatch",
    );
  });
});

test("set-password reports invalid tokens generically without issuing a session", async () => {
  let updateCalls = 0;
  let databaseCalls = 0;
  let cookieCalls = 0;
  await assert.rejects(
    invitations.setHelperPassword({
      auth: { verifyOtp: async () => ({ error: { message: "expired token secret-value" }, data: null }) },
      authAdmin: { updateUserById: async () => { updateCalls += 1; } },
      cookieStore: {},
      database: fakeDatabase(() => { databaseCalls += 1; return { rows: [] }; }),
      input: { confirmPassword: "long-enough-password", password: "long-enough-password", token_hash: "secret-value", type: "invite" },
      setAuthCookies: () => { cookieCalls += 1; return true; },
    }),
    (error) => {
      assert.equal(error.code, "invalid_invite_token");
      assert.equal(error.message, "連結已失效，請聯絡管理員重新寄送邀請");
      assert.equal(error.message.includes("secret-value"), false);
      return true;
    },
  );
  assert.equal(updateCalls, 0);
  assert.equal(databaseCalls, 0);
  assert.equal(cookieCalls, 0);
});

test("set-password does not update the password or issue a session without an active helper profile", async () => {
  const calls = [];
  const database = fakeDatabase((_sql, values) => {
    calls.push("active_helper_lookup");
    assert.deepEqual(values, ["auth-user-5"]);
    return { rows: [] };
  });
  const updateCalls = [];
  const cookieCalls = [];
  await assert.rejects(
    invitations.setHelperPassword({
      auth: {
        verifyOtp: async () => {
          calls.push("verify_otp");
          return {
            data: { session: { access_token: "access", refresh_token: "refresh" }, user: { id: "auth-user-5" } },
            error: null,
          };
        },
      },
      authAdmin: {
        updateUserById: async (...args) => {
          calls.push("update_password");
          updateCalls.push(args);
          return { error: null };
        },
      },
      cookieStore: {},
      database,
      input: { confirmPassword: "long-enough-password", password: "long-enough-password", token_hash: "token", type: "invite" },
      setAuthCookies: () => { calls.push("set_cookies"); cookieCalls.push(true); return true; },
    }),
    (error) => error.code === "active_helper_required",
  );
  assert.deepEqual(calls, ["verify_otp", "active_helper_lookup"]);
  assert.deepEqual(updateCalls, []);
  assert.equal(database.calls.length, 1);
  assert.match(database.calls[0].sql, /is_active = true/);
  assert.deepEqual(cookieCalls, []);
});

test("set-password verifies the invite, checks the profile, updates the password, and issues cookies in order", async () => {
  const calls = [];
  const database = fakeDatabase((_sql, values) => {
    calls.push("active_helper_lookup");
    assert.deepEqual(values, ["auth-user-6"]);
    return { rows: [{ id: "helper-1" }] };
  });
  const verifyCalls = [];
  const updateCalls = [];
  const cookieCalls = [];
  await invitations.setHelperPassword({
    auth: {
      verifyOtp: async (options) => {
        calls.push("verify_otp");
        verifyCalls.push(options);
        return {
          data: { session: { access_token: "access", refresh_token: "refresh" }, user: { id: "auth-user-6" } },
          error: null,
        };
      },
    },
    authAdmin: {
      updateUserById: async (...args) => {
        calls.push("update_password");
        updateCalls.push(args);
        return { error: null };
      },
    },
    cookieStore: { name: "fake-cookie-store" },
    database,
    input: { confirmPassword: "long-enough-password", password: "long-enough-password", token_hash: "token-hash", type: "invite" },
    setAuthCookies: (cookieStore, session) => {
      calls.push("set_cookies");
      cookieCalls.push({ cookieStore, session });
      return true;
    },
  });
  assert.deepEqual(verifyCalls, [{ token_hash: "token-hash", type: "invite" }]);
  assert.deepEqual(calls, ["verify_otp", "active_helper_lookup", "update_password", "set_cookies"]);
  assert.deepEqual(updateCalls, [["auth-user-6", { password: "long-enough-password" }]]);
  assert.equal(database.calls.length, 1);
  assert.deepEqual(cookieCalls, [{
    cookieStore: { name: "fake-cookie-store" },
    session: { access_token: "access", refresh_token: "refresh" },
  }]);
});

test("invite redirect uses configured URL and requires HTTPS in production", async () => {
  await withEnv({ MINICHI_HELPER_APP_URL: "https://helper.example.test///", NODE_ENV: "test" }, async () => {
    assert.equal(config.helperInviteRedirectTo(), "https://helper.example.test/auth/set-password");
  });
  await withEnv({ MINICHI_HELPER_APP_URL: "http://helper.example.test/", NODE_ENV: "production" }, async () => {
    assert.throws(config.helperInviteRedirectTo, /must use HTTPS in production/);
  });
});
