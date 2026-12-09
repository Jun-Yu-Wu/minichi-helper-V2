"use client";

import { useActionState } from "react";

import { setHelperPasswordAction, type SetHelperPasswordActionResult } from "../../actions/auth";
import { Button } from "../../components/ui/button";

const initialState: SetHelperPasswordActionResult = {};

export function SetPasswordForm({ tokenHash }: { tokenHash: string }) {
  const [state, action, pending] = useActionState(setHelperPasswordAction, initialState);
  return (
    <form action={action} className="grid gap-4">
      <input name="token_hash" type="hidden" value={tokenHash} />
      <input name="type" type="hidden" value="invite" />
      <div className="grid gap-2">
        <label htmlFor="password">新密碼</label>
        <input autoComplete="new-password" id="password" minLength={10} name="password" required type="password" />
      </div>
      <div className="grid gap-2">
        <label htmlFor="confirmPassword">確認新密碼</label>
        <input autoComplete="new-password" id="confirmPassword" minLength={10} name="confirmPassword" required type="password" />
      </div>
      {state.error ? (
        <p
          className="rounded-md border border-destructive/25 bg-destructive/10 px-3 py-2 text-sm text-destructive"
          id="set-password-error"
          role="alert"
        >
          {state.error}
        </p>
      ) : null}
      <Button
        aria-describedby={state.error ? "set-password-error" : undefined}
        disabled={pending}
        size="lg"
        type="submit"
      >
        {pending ? "正在設定…" : "設定密碼"}
      </Button>
    </form>
  );
}
