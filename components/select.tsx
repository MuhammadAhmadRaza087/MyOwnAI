"use client";

import { Check, ChevronDown } from "lucide-react";
import { useEffect, useId, useRef, useState, type KeyboardEvent } from "react";
import { inputClass } from "./ui";

export type Option = { value: string; label: string; note?: string };

const ROW = 40;

/** A dropdown in the app's own style. The list is a popover, so no scroll area can cut it off. */
export function Select({ value, options, onChange, label, disabled, bare = false }: { value: string; options: Option[]; onChange: (value: string) => void; label?: string; disabled?: boolean; bare?: boolean }) {
  const id = useId();
  const button = useRef<HTMLButtonElement>(null);
  const list = useRef<HTMLUListElement>(null);
  const [open, setOpen] = useState(false);
  const [at, setAt] = useState(0);
  const typed = useRef({ text: "", time: 0 });
  const current = options.findIndex((o) => o.value === value);

  function place() {
    const b = button.current!.getBoundingClientRect();
    const el = list.current!;
    const need = Math.min(options.length * ROW + 10, 320);
    const below = innerHeight - b.bottom - 12;
    const up = below < need && b.top > below;
    const width = Math.min(Math.max(b.width, bare ? 260 : 0), innerWidth - 16);
    Object.assign(el.style, {
      width: `${width}px`,
      left: `${Math.max(8, Math.min(b.left, innerWidth - width - 8))}px`,
      top: up ? "auto" : `${b.bottom + 4}px`,
      bottom: up ? `${innerHeight - b.top + 4}px` : "auto",
      maxHeight: `${Math.min(320, (up ? b.top : innerHeight - b.bottom) - 12)}px`,
    });
  }

  const close = () => list.current?.hidePopover();
  const pick = (i: number) => {
    close();
    button.current?.focus();
    if (options[i] && options[i].value !== value) onChange(options[i].value);
  };

  useEffect(() => {
    if (!open) return;
    list.current?.focus({ preventScroll: true });
    // The list does not move with the page, so close it instead of leaving it behind.
    const moved = (e: Event) => e.target !== list.current && list.current?.hidePopover();
    addEventListener("scroll", moved, true);
    addEventListener("resize", moved);
    return () => {
      removeEventListener("scroll", moved, true);
      removeEventListener("resize", moved);
    };
  }, [open]);

  useEffect(() => {
    if (open) list.current?.children[at]?.scrollIntoView({ block: "nearest" });
  }, [open, at]);

  function onKey(e: KeyboardEvent) {
    const last = options.length - 1;
    const to = { ArrowDown: Math.min(last, at + 1), ArrowUp: Math.max(0, at - 1), Home: 0, End: last }[e.key];
    if (to !== undefined) setAt(to);
    else if (e.key === "Enter" || (e.key === " " && Date.now() - typed.current.time > 700)) pick(at);
    else if (e.key === "Tab") return close();
    else if (e.key.length === 1 && !e.ctrlKey && !e.metaKey && !e.altKey) {
      const t = typed.current;
      t.text = (Date.now() - t.time > 700 ? "" : t.text) + e.key.toLowerCase();
      t.time = Date.now();
      const hit = options.findIndex((o) => o.label.toLowerCase().startsWith(t.text));
      if (hit >= 0) setAt(hit);
    } else return;
    e.preventDefault();
  }

  return (
    <>
      <button
        ref={button}
        type="button"
        popoverTarget={id}
        aria-haspopup="listbox"
        aria-expanded={open}
        aria-label={label && `${label}: ${options[current]?.label ?? ""}`}
        disabled={disabled}
        onKeyDown={(e) => {
          if (e.key !== "ArrowDown" && e.key !== "ArrowUp") return;
          e.preventDefault();
          list.current?.showPopover();
        }}
        className={
          bare
            ? "inline-flex min-h-10 min-w-0 items-center gap-1.5 rounded-md px-2 font-medium hover:bg-soft aria-expanded:bg-soft disabled:opacity-50 sm:min-h-8"
            : `${inputClass} flex items-center justify-between gap-2 text-left hover:border-muted`
        }
      >
        <span className="truncate">{options[current]?.label ?? "Choose"}</span>
        <ChevronDown size={15} className={`shrink-0 text-muted transition-transform ${open ? "rotate-180" : ""}`} />
      </button>
      <ul
        ref={list}
        id={id}
        popover="auto"
        role="listbox"
        aria-label={label ?? "Options"}
        aria-activedescendant={open ? `${id}-${at}` : undefined}
        tabIndex={-1}
        onBeforeToggle={(e) => {
          if (e.newState !== "open") return;
          setAt(Math.max(0, current));
          place();
        }}
        onToggle={(e) => setOpen(e.newState === "open")}
        onKeyDown={onKey}
        // Inside a <label>, a click would also press the button and open the list again.
        onClick={(e) => e.preventDefault()}
        className="fixed m-0 overflow-y-auto rounded-lg border border-line bg-panel p-1 text-sm text-ink shadow-lg outline-none"
      >
        {options.map((o, i) => (
          <li
            key={o.value}
            id={`${id}-${i}`}
            role="option"
            aria-selected={i === current}
            onPointerMove={() => setAt(i)}
            onClick={() => pick(i)}
            className={`flex min-h-10 cursor-pointer items-center gap-2 rounded-md px-2 sm:min-h-8 ${i === at ? "bg-soft" : ""}`}
          >
            <Check size={15} className={`shrink-0 text-accent ${i === current ? "" : "invisible"}`} />
            <span className={`min-w-0 flex-1 truncate ${i === current ? "font-medium" : ""}`}>{o.label}</span>
            {o.note && <span className="shrink-0 text-xs text-muted">{o.note}</span>}
          </li>
        ))}
      </ul>
    </>
  );
}
