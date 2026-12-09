import type React from "react";

import { SetPasswordForm } from "./SetPasswordForm";

const invalidInviteMessage = "連結已失效，請聯絡管理員重新寄送邀請";

type SetPasswordSearchParams = {
  token_hash?: string | string[];
  type?: string | string[];
};

export default async function SetPasswordPage({
  searchParams,
}: {
  searchParams?: Promise<SetPasswordSearchParams>;
}) {
  const params = searchParams ? await searchParams : {};
  const tokenHash = typeof params.token_hash === "string" ? params.token_hash : "";
  if (params.type !== "invite" || !tokenHash) {
    return (
      <SetPasswordPageFrame>
        <p className="rounded-md border border-destructive/25 bg-destructive/10 px-3 py-2 text-sm text-destructive" role="alert">
          {invalidInviteMessage}
        </p>
      </SetPasswordPageFrame>
    );
  }

  return (
    <SetPasswordPageFrame>
      <SetPasswordForm tokenHash={tokenHash} />
    </SetPasswordPageFrame>
  );
}

function SetPasswordPageFrame({ children }: { children: React.ReactNode }) {
  return (
    <main className="mx-auto flex min-h-svh w-full max-w-md flex-col justify-center px-5 py-10">
      <div className="grid gap-6 rounded-lg border bg-card p-6 shadow-sm">
        <div className="grid gap-2">
          <p className="text-sm font-semibold text-muted-foreground">MINICHI</p>
          <h1 className="text-2xl font-semibold">設定小幫手密碼</h1>
        </div>
        {children}
      </div>
    </main>
  );
}
