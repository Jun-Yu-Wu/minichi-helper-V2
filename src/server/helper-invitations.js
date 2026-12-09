const config = require("./config");
const service = require("./helper-app-service");

const INVALID_INVITE_LINK_MESSAGE = "連結已失效，請聯絡管理員重新寄送邀請";
const EMAIL_ALREADY_REGISTERED_MESSAGE = "這個 Email 已註冊，請改用下方的「手動綁定小幫手」表單。";

class HelperInvitationError extends Error {
  constructor(code, message, cause) {
    super(message, cause ? { cause } : undefined);
    this.name = "HelperInvitationError";
    this.code = code;
  }
}

async function createHelperInvitation({ authAdmin, database, input }) {
  const normalized = service.normalizeHelperInput(input);
  let existing;
  try {
    existing = await database.query(
      `select id
       from helper_app.helper_profiles
       where is_active = true and lower(email) = lower($1)
       limit 1`,
      [normalized.email],
    );
  } catch (error) {
    throw new HelperInvitationError("duplicate_check_failed", "目前無法檢查小幫手 Email，請稍後再試。", error);
  }
  if (existing.rows?.length) {
    throw new HelperInvitationError("email_already_active", "這個 Email 已有啟用中的小幫手資料，請確認管理員清單。");
  }

  const invitedUser = await inviteUser(authAdmin, normalized.email, config.helperInviteRedirectTo());
  try {
    const profile = await service.createHelperProfile(database, {
      ...input,
      authUserId: invitedUser.id,
    });
    if (!profile) throw new Error("Helper profile insert returned no row.");
    return profile;
  } catch (error) {
    let compensationError;
    try {
      const result = await authAdmin.deleteUser(invitedUser.id);
      compensationError = result?.error;
    } catch (deleteError) {
      compensationError = deleteError;
    }
    throw new HelperInvitationError(
      "profile_insert_failed",
      compensationError
        ? "建立小幫手資料失敗，且邀請帳號無法自動取消，請聯絡管理員。"
        : "建立小幫手資料失敗，邀請已取消，請稍後重試。",
      error,
    );
  }
}

async function resendHelperInvitation({ authAdmin, helper }) {
  if (!helper?.auth_user_id) {
    throw new HelperInvitationError("auth_user_missing", "此小幫手尚未綁定登入帳號，請使用手動綁定表單。");
  }

  let user;
  try {
    const result = await authAdmin.getUserById(helper.auth_user_id);
    if (result?.error || !result?.data?.user) throw result?.error || new Error("Auth user not found.");
    user = result.data.user;
  } catch (error) {
    throw new HelperInvitationError("auth_user_lookup_failed", "目前無法讀取登入帳號資料，請稍後再試。", error);
  }
  if (user.last_sign_in_at || user.email_confirmed_at) {
    throw new HelperInvitationError("invite_already_activated", "此帳號已完成啟用，無法重新寄送邀請。");
  }
  if (!user.email) {
    throw new HelperInvitationError("auth_email_missing", "登入帳號沒有可用的 Email，請聯絡管理員。");
  }
  return inviteUser(authAdmin, user.email, config.helperInviteRedirectTo());
}

async function setHelperPassword({ auth, authAdmin, cookieStore, database, input, setAuthCookies }) {
  if (input.type !== "invite") {
    throw new HelperInvitationError("invalid_invite_type", INVALID_INVITE_LINK_MESSAGE);
  }
  const tokenHash = String(input.token_hash || "");
  if (!tokenHash) throw new HelperInvitationError("invalid_invite_token", INVALID_INVITE_LINK_MESSAGE);

  const password = String(input.password || "");
  const confirmPassword = String(input.confirmPassword || "");
  if (password.length < 10) {
    throw new HelperInvitationError("password_too_short", "密碼至少需要 10 個字元。");
  }
  if (password !== confirmPassword) {
    throw new HelperInvitationError("password_mismatch", "兩次輸入的密碼不一致。");
  }

  let verification;
  try {
    verification = await auth.verifyOtp({ token_hash: tokenHash, type: "invite" });
  } catch (error) {
    throw new HelperInvitationError("invalid_invite_token", INVALID_INVITE_LINK_MESSAGE, error);
  }
  const user = verification?.data?.user;
  const session = verification?.data?.session;
  if (verification?.error || !user?.id || !session) {
    throw new HelperInvitationError("invalid_invite_token", INVALID_INVITE_LINK_MESSAGE, verification?.error);
  }

  let profileResult;
  try {
    profileResult = await database.query(
      `select id
       from helper_app.helper_profiles
       where auth_user_id = $1 and is_active = true
       limit 1`,
      [user.id],
    );
  } catch (error) {
    throw new HelperInvitationError("helper_profile_lookup_failed", "目前無法確認小幫手帳號，請稍後再試。", error);
  }
  if (!profileResult.rows?.length) {
    throw new HelperInvitationError("active_helper_required", "找不到啟用中的小幫手資料，請聯絡管理員。");
  }

  try {
    const result = await authAdmin.updateUserById(user.id, { password });
    if (result?.error) throw result.error;
  } catch (error) {
    throw new HelperInvitationError("password_update_failed", "設定密碼失敗，請稍後再試。", error);
  }

  if (!setAuthCookies(cookieStore, session)) {
    throw new HelperInvitationError("session_cookie_failed", "密碼已設定，但登入未完成，請返回登入頁。");
  }
}

async function inviteUser(authAdmin, email, redirectTo) {
  let result;
  try {
    result = await authAdmin.inviteUserByEmail(email, { redirectTo });
  } catch (error) {
    throw mapInviteError(error);
  }
  if (result?.error) throw mapInviteError(result.error);
  const user = result?.data?.user;
  if (!user?.id) {
    throw new HelperInvitationError("invite_failed", "寄送邀請失敗，請稍後再試。");
  }
  return user;
}

function mapInviteError(error) {
  if (isAlreadyRegistered(error)) {
    return new HelperInvitationError("auth_email_already_registered", EMAIL_ALREADY_REGISTERED_MESSAGE, error);
  }
  return new HelperInvitationError("invite_failed", "寄送邀請失敗，請稍後再試。", error);
}

function isAlreadyRegistered(error) {
  const code = String(error?.code || "").toLowerCase();
  const message = String(error?.message || "").toLowerCase();
  return ["email_exists", "user_already_exists"].includes(code)
    || message.includes("already registered")
    || message.includes("already exists");
}

function publicErrorMessage(error) {
  return error instanceof HelperInvitationError
    ? error.message
    : "邀請連結處理失敗，請稍後再試。";
}

module.exports = {
  EMAIL_ALREADY_REGISTERED_MESSAGE,
  HelperInvitationError,
  INVALID_INVITE_LINK_MESSAGE,
  createHelperInvitation,
  publicErrorMessage,
  resendHelperInvitation,
  setHelperPassword,
};
