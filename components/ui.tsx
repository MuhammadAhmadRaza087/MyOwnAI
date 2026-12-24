"use client";

import { X } from "lucide-react";
import { useEffect, useRef, type ButtonHTMLAttributes, type ReactNode } from "react";
import { BRAND } from "@/lib/brand";

const looks = {
  primary: "bg-ink text-bg hover:opacity-85",
  plain: "border border-line bg-panel hover:bg-soft dark:border-transparent dark:bg-soft dark:hover:brightness-115",
  quiet: "text-muted hover:bg-soft hover:text-ink",
  danger: "border border-line bg-panel text-bad hover:bg-soft dark:border-transparent dark:bg-soft dark:hover:brightness-115",
};

export function Button({ look = "plain", className = "", ...rest }: ButtonHTMLAttributes<HTMLButtonElement> & { look?: keyof typeof looks }) {
  return (
    <button
      type="button"
      className={`inline-flex min-h-10 items-center justify-center gap-1.5 rounded-lg px-3 text-sm font-medium whitespace-nowrap sm:min-h-8 transition-colors disabled:opacity-50 ${looks[look]} ${className}`}
      {...rest}
    />
  );
}

export function IconButton({ label, className = "", ...rest }: ButtonHTMLAttributes<HTMLButtonElement> & { label: string }) {
  return (
    <button
      type="button"
      aria-label={label}
      title={label}
      className={`inline-flex size-10 shrink-0 items-center justify-center rounded-lg text-muted transition-colors hover:bg-soft hover:text-ink disabled:opacity-50 sm:size-8 ${className}`}
      {...rest}
    />
  );
}

export const inputClass = "w-full rounded-lg border border-line bg-field px-3 py-2 text-base sm:py-1.5 sm:text-sm";

export function Field({ label, hint, children }: { label: string; hint?: ReactNode; children: ReactNode }) {
  return (
    <label className="block">
      <span className="mb-1 block text-sm font-medium">{label}</span>
      {children}
      {hint && <span className="mt-1 block text-xs text-muted">{hint}</span>}
    </label>
  );
}

export function Notice({ tone, children }: { tone: "good" | "bad" | "warn"; children: ReactNode }) {
  const color = { good: "text-good", bad: "text-bad", warn: "text-warn" }[tone];
  return (
    <p role={tone === "bad" ? "alert" : "status"} className={`rounded-md border border-current/30 px-3 py-2 text-sm ${color}`}>
      {children}
    </p>
  );
}

export function Bar({ value, label }: { value: number; label: string }) {
  const pct = Math.round(Math.min(1, Math.max(0, value)) * 100);
  return (
    <div role="progressbar" aria-label={label} aria-valuenow={pct} aria-valuemin={0} aria-valuemax={100} className="h-1 overflow-hidden rounded-full bg-line">
      <div className="h-full rounded-full bg-ink transition-[width] duration-300" style={{ width: `${pct}%` }} />
    </div>
  );
}

/** The O of "Own": a ring with one bright dot. */
export function Mark({ className = "size-6" }: { className?: string }) {
  return (
    <svg viewBox="0 0 32 32" className={`shrink-0 ${className}`} aria-hidden="true">
      <path className="stroke-ink" d="M18.6 5.15A11.2 11.2 0 1 0 26.85 13.4" fill="none" strokeWidth="5" strokeLinecap="round" />
      <circle className="fill-spark" cx="25.3" cy="6.7" r="3.7" />
    </svg>
  );
}

/** Shown wherever something is on its way: the logo, turning. */
export function Loader({ label = "Loading", className = "py-16" }: { label?: string; className?: string }) {
  return (
    <div role="status" className={`late grid place-items-center ${className}`}>
      <Mark className="spin size-8" />
      <span className="sr-only">{label}</span>
    </div>
  );
}

/** The same in a line of text, for a step that says what it is doing. */
export function Working({ children }: { children: ReactNode }) {
  return (
    <p role="status" className="flex items-center gap-2 text-sm text-muted">
      <Mark className="spin size-4" />
      <span>{children}</span>
    </p>
  );
}

export function Logo() {
  return (
    <span className="flex items-center gap-2 text-[0.9375rem] font-semibold tracking-tight">
      <Mark />
      <span>
        MyOwn<span className="font-normal text-muted">AI</span>
      </span>
    </span>
  );
}

export function Credit({ className = "" }: { className?: string }) {
  return (
    <a href={BRAND.site} target="_blank" rel="noreferrer noopener" className={`text-xs text-muted hover:text-ink ${className}`}>
      by Ghost Dev <em className="text-accent">Explains</em>
    </a>
  );
}

export function PageHeader({ title, plain = false, children }: { title: string; plain?: boolean; children?: ReactNode }) {
  return (
    <header className={`flex min-h-13 shrink-0 items-center justify-between gap-3 px-4 sm:px-6 ${plain ? "" : "border-b border-line"}`}>
      <h1 dir="auto" className="min-w-0 truncate font-semibold">
        {title}
      </h1>
      {children}
    </header>
  );
}

export function Dialog({ title, open, onClose, children }: { title: string; open: boolean; onClose: () => void; children: ReactNode }) {
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const d = ref.current;
    if (open && !d?.open) d?.showModal();
    if (!open && d?.open) d.close();
  }, [open]);
  return (
    <dialog ref={ref} onClose={onClose} aria-label={title} className="w-[min(26rem,calc(100vw-2rem))] rounded-2xl border border-line bg-panel p-5 text-ink shadow-xl">
      {open && (
        <>
          <div className="mb-3 flex items-center justify-between gap-3">
            <h2 className="font-semibold">{title}</h2>
            <IconButton label="Close" onClick={onClose} className="-mr-2">
              <X size={18} />
            </IconButton>
          </div>
          {children}
        </>
      )}
    </dialog>
  );
}
