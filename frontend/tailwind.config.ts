import type { Config } from "tailwindcss";

// Spacing is replaced outright so only the 4px scale exists: 4, 8, 12, 16, 24, 32, 48, 64.
const spacing = {
  0: "0px",
  px: "1px",
  1: "4px",
  2: "8px",
  3: "12px",
  4: "16px",
  6: "24px",
  8: "32px",
  12: "48px",
  16: "64px",
};

const config: Config = {
  content: ["./src/**/*.{ts,tsx}"],
  theme: {
    spacing,
    colors: {
      transparent: "transparent",
      current: "currentColor",
      black: "#000000",
      white: "#ffffff",
      bg: "#0B0C0F",
      surface: {
        1: "#111216",
        2: "#16181D",
        3: "#1C1E24",
        4: "#23262D",
        5: "#2B2F37",
      },
      line: {
        DEFAULT: "rgb(255 255 255 / 0.08)",
        strong: "rgb(255 255 255 / 0.14)",
      },
      fg: {
        DEFAULT: "#EDEEF0",
        muted: "#A6A9B1",
        faint: "#9397A0",
      },
      accent: {
        DEFAULT: "#B5E27A",
        hover: "#C3EA90",
        press: "#A6D569",
        fg: "#0B0C0F",
        soft: "rgb(181 226 122 / 0.12)",
      },
      pass: { DEFAULT: "#4CC38A", soft: "rgb(76 195 138 / 0.12)" },
      fail: { DEFAULT: "#F2666B", soft: "rgb(242 102 107 / 0.12)" },
      warn: { DEFAULT: "#F0B44C", soft: "rgb(240 180 76 / 0.12)" },
    },
    fontFamily: {
      sans: ["var(--font-geist-sans)", "system-ui", "sans-serif"],
      mono: ["var(--font-geist-mono)", "ui-monospace", "SFMono-Regular", "monospace"],
    },
    fontSize: {
      xs: ["11px", { lineHeight: "16px" }],
      sm: ["12px", { lineHeight: "16px" }],
      base: ["13px", { lineHeight: "20px" }],
      md: ["14px", { lineHeight: "20px" }],
      lg: ["16px", { lineHeight: "24px" }],
      xl: ["20px", { lineHeight: "28px", letterSpacing: "-0.01em" }],
      "2xl": ["24px", { lineHeight: "32px", letterSpacing: "-0.015em" }],
      "3xl": ["32px", { lineHeight: "40px", letterSpacing: "-0.02em" }],
      num: ["40px", { lineHeight: "44px", letterSpacing: "-0.02em" }],
    },
    borderRadius: {
      none: "0px",
      control: "var(--radius-control)",
      card: "var(--radius-card)",
      full: "9999px",
    },
    extend: {
      height: { control: "32px", row: "36px", tap: "44px", nav: "48px", bar: "2px" },
      minHeight: { control: "32px", row: "36px", tap: "44px" },
      width: { rail: "56px", flyout: "296px", control: "32px", tap: "44px", sidebar: "232px" },
      minWidth: { control: "32px", tap: "44px" },
      maxWidth: { form: "400px", prose: "680px", page: "1280px", dialog: "520px" },
      maxHeight: { menu: "360px", sheet: "85vh" },
      boxShadow: {
        "inset-hi": "inset 0 1px 0 0 rgb(255 255 255 / 0.08)",
        "inset-hi-strong": "inset 0 1px 0 0 rgb(255 255 255 / 0.32)",
        float: "0 16px 48px -12px rgb(0 0 0 / 0.65), 0 0 0 1px rgb(255 255 255 / 0.08)",
      },
      transitionProperty: {
        tone: "background-color, border-color, color, box-shadow",
      },
      transitionDuration: { tone: "120ms" },
      zIndex: { nav: "30", flyout: "40", overlay: "50", toast: "60" },
    },
  },
  plugins: [],
};

export default config;
