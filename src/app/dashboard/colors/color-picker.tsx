"use client";

import { useState } from "react";

import { colorProblem, colorTheme, DEFAULT_COLORS, type CompanyColors } from "@/company/colors";

import { BUTTON, LINK, useSend } from "../use-send";

const FIELDS: Array<{ key: keyof CompanyColors; label: string; hint: string }> = [
  { key: "main", label: "Main colour", hint: "Buttons, the selected menu item and the best day." },
  { key: "background", label: "Background", hint: "The page. Cards and the menu use shades of it." },
  { key: "text", label: "Text", hint: "Words and numbers. Lines and grey text use shades of it." },
];

const same = (a: CompanyColors, b: CompanyColors) =>
  FIELDS.every(({ key }) => a[key] === b[key]);

export function ColorPicker({ saved }: { saved: CompanyColors }) {
  const [colors, setColors] = useState(saved);
  const { send, pending, error } = useSend();
  const warning = colorProblem(colors);
  // The form keeps the default look, so any saved colours can always be changed back.
  const safe = colorTheme(DEFAULT_COLORS);

  return (
    <div className="grid items-start gap-6 lg:grid-cols-2">
      <form
        className={`${safe.className} flex flex-col gap-5 rounded-lg border border-edge bg-page p-5 text-ink`}
        style={safe.style}
        onSubmit={(event) => {
          event.preventDefault();
          void send("/api/company/colors", "PUT", colors);
        }}
      >
        {FIELDS.map(({ key, label, hint }) => (
          <label className="flex items-center gap-4" key={key}>
            <input
              className="h-12 w-16 shrink-0 cursor-pointer border border-edge p-1"
              name={key}
              onChange={(event) => setColors({ ...colors, [key]: event.target.value })}
              type="color"
              value={colors[key]}
            />
            <span className="flex flex-col">
              <span className="text-sm font-medium">{label}</span>
              <span className="text-sm text-soft">{hint}</span>
            </span>
          </label>
        ))}
        {warning ? (
          <p className="text-sm text-amber-700 dark:text-amber-300" role="status">
            {warning} You can still save.
          </p>
        ) : null}
        {error ? (
          <p className="text-sm text-red-700 dark:text-red-400" role="alert">
            {error}
          </p>
        ) : null}
        <div className="flex flex-wrap items-center gap-4">
          <button
            className={BUTTON}
            disabled={pending || same(colors, saved)}
            type="submit"
          >
            {pending ? "Saving…" : "Save colours"}
          </button>
          <button
            className={LINK}
            disabled={pending || (same(colors, DEFAULT_COLORS) && same(saved, DEFAULT_COLORS))}
            onClick={async () => {
              if (await send("/api/company/colors", "PUT", { reset: true })) {
                setColors(DEFAULT_COLORS);
              }
            }}
            type="button"
          >
            Back to black and green
          </button>
        </div>
      </form>
      <Preview colors={colors} />
    </div>
  );
}

/** A small picture of the dashboard in the chosen colours, before they are saved. */
function Preview({ colors }: { colors: CompanyColors }) {
  const { className, style } = colorTheme(colors);
  return (
    <section aria-label="Preview" className="flex flex-col gap-2">
      <h2 className="text-sm font-medium">Preview</h2>
      <div
        aria-hidden
        className={`${className} flex min-h-72 overflow-hidden rounded-2xl border border-edge bg-page text-sm text-ink`}
        style={style}
      >
        <div className="flex w-32 flex-col gap-1 border-r border-edge bg-side p-3">
          <span className="rounded-lg bg-brand px-3 py-2 font-semibold text-on-brand">Home</span>
          <span className="px-3 py-2 text-soft">Sales</span>
          <span className="px-3 py-2 text-soft">Reports</span>
        </div>
        <div className="flex flex-1 flex-col gap-3 p-4">
          <div className="grid grid-cols-2 gap-3">
            <div className="rounded-xl bg-brand p-3 text-on-brand">
              Sales today<strong className="block text-xl">126</strong>
            </div>
            <div className="rounded-xl border border-edge bg-card p-3">
              <span className="text-soft">Net today</span>
              <strong className="block text-xl">1,482.50</strong>
            </div>
          </div>
          <div className="flex flex-1 items-end gap-2 rounded-xl border border-edge bg-card p-3">
            {[45, 60, 50, 75, 100, 65, 55].map((height, index) => (
              <span
                className={`flex-1 rounded ${height === 100 ? "bg-brand" : "bg-bar"}`}
                key={index}
                style={{ height: `${height * 1.1}px` }}
              />
            ))}
          </div>
          <span className="text-brand-ink">See all reports</span>
        </div>
      </div>
    </section>
  );
}
