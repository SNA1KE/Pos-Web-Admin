import type { CSSProperties } from "react";

/** The three colours a company can choose. Every dashboard shade is mixed from them in globals.css. */
export interface CompanyColors {
  main: string;
  background: string;
  text: string;
}

export const DEFAULT_COLORS: CompanyColors = {
  main: "#00c853",
  background: "#0a0a0a",
  text: "#ffffff",
};

const HEX = /^#[0-9a-f]{6}$/;
const channels = (hex: string) => [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16));

function luminance(hex: string): number {
  const [r, g, b] = channels(hex).map((value) => {
    const c = value / 255;
    return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * r! + 0.7152 * g! + 0.0722 * b!;
}

/** WCAG contrast ratio, 1 (identical) to 21 (black on white). */
export function contrast(a: string, b: string): number {
  const [dark, light] = [luminance(a), luminance(b)].sort((x, y) => x - y);
  return (light! + 0.05) / (dark! + 0.05);
}

/** Lower-cased colours, or null unless all three are #rrggbb. */
export function parseColors(input: unknown): CompanyColors | null {
  const raw = input as Partial<Record<keyof CompanyColors, unknown>> | null;
  const read = (value: unknown) => (typeof value === "string" ? value.toLowerCase() : "");
  const colors = {
    main: read(raw?.main),
    background: read(raw?.background),
    text: read(raw?.text),
  };
  return Object.values(colors).every((value) => HEX.test(value)) ? colors : null;
}

/** A warning about hard-to-read colours, or null. Only advice: the owner may still save them. */
export function colorProblem({ main, background, text }: CompanyColors): string | null {
  // Muted text is a softer mix of the two, so this asks for more than the usual 4.5.
  if (contrast(text, background) < 7) {
    return "The text will be hard to read. Text and background colours that are further apart work better.";
  }
  if (contrast(main, background) < 2) {
    return "Buttons will be hard to see. A main colour that stands out from the background works better.";
  }
  return null;
}

/** The main colour, moved towards the text colour until words in it are readable. */
function readableMain({ main, background, text }: CompanyColors): string {
  const from = channels(main);
  const to = channels(text);
  for (let step = 0; step < 10; step += 1) {
    const mixed = `#${from
      .map((c, i) => Math.round(c + ((to[i]! - c) * step) / 10).toString(16).padStart(2, "0"))
      .join("")}`;
    if (contrast(mixed, background) >= 4.5) return mixed;
  }
  return text;
}

/** Class and CSS variables for the element that wraps a themed area. */
export function colorTheme(colors: CompanyColors): { className: string; style: CSSProperties } {
  const dark = luminance(colors.background) < luminance(colors.text);
  return {
    className: dark ? "company dark" : "company",
    style: {
      "--company-main": colors.main,
      "--company-main-text": readableMain(colors),
      "--company-on-main":
        contrast(colors.main, "#000000") >= contrast(colors.main, "#ffffff") ? "#000000" : "#ffffff",
      "--company-background": colors.background,
      "--company-text": colors.text,
    } as CSSProperties,
  };
}
