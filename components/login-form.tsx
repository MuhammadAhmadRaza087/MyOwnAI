"use client";

import { useState, type FormEvent } from "react";
import { BRAND } from "@/lib/brand";
import { call, warm } from "@/lib/client";
import { Button, Credit, Field, inputClass, Mark, Notice } from "./ui";

export function LoginForm() {
  const [password, setPassword] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  async function submit(e: FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError("");
    try {
      await call("/api/auth/login", { body: { password } });
      window.location.href = "/";
    } catch (err) {
      setError((err as Error).message);
      setBusy(false);
    }
  }

  return (
    <main className="flex min-h-dvh flex-col items-center justify-center gap-4 bg-side p-4">
      <form onSubmit={submit} className="w-full max-w-sm space-y-5 rounded-2xl border border-line bg-bg p-6 shadow-sm sm:p-8">
        <div className="text-center">
          <Mark className={`mx-auto size-12 ${busy ? "spin" : ""}`} />
          <h1 className="mt-4 text-xl font-semibold tracking-tight">Sign in to MyOwnAI</h1>
          <p className="mt-1 text-muted">{BRAND.tagline}</p>
        </div>
        <Field label="Password">
          <input type="password" autoComplete="current-password" autoFocus required value={password} onChange={(e) => {
              setPassword(e.target.value);
              warm();
            }} className={inputClass} />
        </Field>
        {error && <Notice tone="bad">{error}</Notice>}
        <Button type="submit" look="primary" disabled={busy} className="w-full sm:min-h-10">
          {busy ? "Signing in..." : "Sign in"}
        </Button>
        <p className="text-center text-xs text-muted">Forgot it? Set a new one on the machine itself. The README shows the command.</p>
      </form>
      <Credit />
    </main>
  );
}
