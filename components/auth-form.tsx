"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useState, type FormEvent } from "react";
import { Button } from "@/components/button";
import { useAuth } from "@/lib/auth";
import { supabase } from "@/lib/supabase";

type Mode = "login" | "signup";

const COPY = {
  login: {
    title: "Log in",
    subtitle: "Pick up your bucket list where you left off.",
    submit: "Log in",
    busy: "Logging in…",
    switchText: "New here?",
    switchLink: "Create an account",
    switchHref: "/signup",
  },
  signup: {
    title: "Create an account",
    subtitle: "Save your bucket list and get to it from any device.",
    submit: "Sign up",
    busy: "Creating account…",
    switchText: "Already have an account?",
    switchLink: "Log in",
    switchHref: "/login",
  },
} as const;

const inputClass =
  "w-full rounded-lg border-[1.5px] border-line-strong bg-surface px-4 py-3 text-base text-ink outline-none placeholder:text-muted focus:border-lake";

export function AuthForm({ mode }: { mode: Mode }) {
  const copy = COPY[mode];
  const router = useRouter();
  const { user } = useAuth();
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  // Already signed in (or just signed in): head to the list.
  useEffect(() => {
    if (user) router.replace("/my-list");
  }, [user, router]);

  async function onSubmit(e: FormEvent) {
    e.preventDefault();
    setError(null);
    setBusy(true);
    const { data, error } =
      mode === "login"
        ? await supabase.auth.signInWithPassword({ email, password })
        : await supabase.auth.signUp({ email, password });
    setBusy(false);
    if (error) {
      setError(error.message);
    } else if (!data.session) {
      // Happens only if "Confirm email" is still on in Supabase.
      setError("Check your email to confirm your account, then log in.");
    }
  }

  return (
    <div className="mx-auto flex w-full max-w-md flex-col gap-6 px-4 pt-16 pb-20">
      <div className="flex flex-col gap-2">
        <h1 className="text-[28px] font-bold tracking-tight text-ink sm:text-[32px]">{copy.title}</h1>
        <p className="text-ink-soft">{copy.subtitle}</p>
      </div>

      <form
        onSubmit={onSubmit}
        className="flex flex-col gap-4 rounded-xl border border-line bg-surface p-6 shadow-card"
      >
        <label className="flex flex-col gap-1.5 text-sm font-medium text-ink">
          Email
          <input
            type="email"
            required
            autoComplete="email"
            value={email}
            onChange={(e) => setEmail(e.target.value)}
            className={inputClass}
          />
        </label>
        <label className="flex flex-col gap-1.5 text-sm font-medium text-ink">
          Password
          <input
            type="password"
            required
            minLength={6}
            autoComplete={mode === "login" ? "current-password" : "new-password"}
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            className={inputClass}
          />
        </label>

        {error && (
          <p role="alert" className="rounded-lg bg-brand-soft px-4 py-3 text-sm text-brand">
            {error}
          </p>
        )}

        <Button type="submit" disabled={busy} className="mt-2 w-full">
          {busy ? copy.busy : copy.submit}
        </Button>
      </form>

      <p className="text-center text-ink-soft">
        {copy.switchText}{" "}
        <Link href={copy.switchHref} className="font-semibold text-lake hover:underline">
          {copy.switchLink}
        </Link>
      </p>
    </div>
  );
}
