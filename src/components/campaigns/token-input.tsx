"use client";

import { X } from "lucide-react";
import { useState } from "react";
import { cn } from "@/lib/utils";

/** Campo de lista livre (digitar, separar por vírgula/espaço/enter ou colar várias). */
export function TokenInput({
  id,
  values,
  onChange,
  normalize,
  render,
  placeholder,
  invalid,
  separators = /[\s,;]+/,
}: {
  id: string;
  values: string[];
  onChange: (v: string[]) => void;
  normalize: (s: string) => string;
  render?: (v: string) => string;
  placeholder?: string;
  invalid?: boolean;
  separators?: RegExp;
}) {
  const [draft, setDraft] = useState("");
  const add = (text: string) => {
    const items = text.split(separators).map(normalize).filter(Boolean);
    if (items.length) onChange([...new Set([...values, ...items])]);
    setDraft("");
  };
  return (
    <div
      className={cn(
        "flex min-h-10 flex-wrap items-center gap-1.5 rounded-lg border bg-surface p-1.5 focus-within:border-ring focus-within:ring-2 focus-within:ring-ring/20",
        invalid ? "border-danger" : "border-border",
      )}
    >
      {values.map((v) => (
        <span key={v} className="inline-flex h-7 items-center gap-1 rounded-full bg-primary-soft pl-2.5 pr-1 text-sm text-primary">
          {render ? render(v) : v}
          <button type="button" aria-label={`Remover ${render ? render(v) : v}`} onClick={() => onChange(values.filter((x) => x !== v))} className="inline-flex size-5 items-center justify-center rounded-full hover:bg-primary/15">
            <X className="size-3" />
          </button>
        </span>
      ))}
      <input
        id={id}
        value={draft}
        aria-invalid={invalid}
        onChange={(e) => (separators.test(e.target.value.slice(-1)) ? add(e.target.value) : setDraft(e.target.value))}
        onKeyDown={(e) => {
          if (e.key === "Enter") {
            e.preventDefault();
            add(draft);
          } else if (e.key === "Backspace" && !draft && values.length) onChange(values.slice(0, -1));
        }}
        onPaste={(e) => {
          e.preventDefault();
          add(e.clipboardData.getData("text"));
        }}
        onBlur={() => draft && add(draft)}
        placeholder={values.length ? "" : placeholder}
        className="h-7 min-w-32 flex-1 bg-transparent px-1.5 text-sm outline-none placeholder:text-muted-foreground/70"
      />
    </div>
  );
}
