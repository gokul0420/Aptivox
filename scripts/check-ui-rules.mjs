#!/usr/bin/env node
// Scans the frontend source for violations of the UI hard prohibitions.
// Usage: node scripts/check-ui-rules.mjs   (exit code 1 when violations exist)
import { readFileSync, readdirSync, statSync } from "node:fs";
import { join, relative, extname } from "node:path";
import { fileURLToPath } from "node:url";

const root = join(fileURLToPath(new URL(".", import.meta.url)), "..", "frontend", "src");
const exts = new Set([".ts", ".tsx", ".css"]);

const rules = [
  { id: "gradient", re: /(linear|radial|conic)-gradient|bg-gradient-|from-\w+-\d+\s+to-/, msg: "Gradients are not allowed" },
  { id: "gradient-text", re: /bg-clip-text|background-clip:\s*text/, msg: "Gradient text is not allowed" },
  { id: "emoji", re: /[\u{1F300}-\u{1FAFF}\u{2600}-\u{27BF}\u{1F000}-\u{1F2FF}]/u, msg: "Emojis are not allowed" },
  { id: "banned-font", re: /\b(Inter|Space[ _]Grotesk|Instrument[ _]Serif)\b/, msg: "Banned font family" },
  { id: "serif-italic", re: /font-serif|font-family:[^;]*(?<!sans-)\bserif\b/, msg: "Serif accents are not allowed" },
  { id: "lucide", re: /lucide/i, msg: "Lucide icons are not allowed" },
  { id: "phosphor-duotone", re: /weight=["']duotone["']/, msg: "Phosphor duotone is not allowed" },
  { id: "arbitrary-spacing", re: /\b-?(p|px|py|pt|pb|pl|pr|m|mx|my|mt|mb|ml|mr|gap|gap-x|gap-y|space-x|space-y|inset|top|left|right|bottom)-\[/, msg: "Arbitrary spacing value, use the 4px scale" },
  { id: "em-dash", re: /\u2014/, msg: "Em dash in source, use commas, periods or colons" },
  { id: "buzzword", re: /\b(supercharge|unleash|next-gen|seamless(ly)?|powerful)\b/i, msg: "Buzzword copy" },
  { id: "opacity-hover", re: /hover:opacity-/, msg: "Hover must shift surface tone, not fade opacity" },
  { id: "glass-card", re: /backdrop-blur[^"'`]*\b(tile|card)\b|\b(tile|card)\b[^"'`]*backdrop-blur/, msg: "Blur is only allowed on floating layers" },
  { id: "grain", re: /noise\.(png|svg)|grain/i, msg: "Grain overlays are not allowed" },
];

function walk(dir, out = []) {
  for (const name of readdirSync(dir)) {
    const p = join(dir, name);
    const s = statSync(p);
    if (s.isDirectory()) walk(p, out);
    else if (exts.has(extname(p))) out.push(p);
  }
  return out;
}

let violations = 0;
for (const file of walk(root)) {
  const lines = readFileSync(file, "utf8").split(/\r?\n/);
  lines.forEach((line, i) => {
    if (line.includes("ui-rules-ignore")) return;
    for (const rule of rules) {
      if (rule.re.test(line)) {
        violations++;
        console.log(`${relative(root, file)}:${i + 1}  [${rule.id}] ${rule.msg}\n    ${line.trim().slice(0, 160)}`);
      }
    }
  });
}

if (violations) {
  console.log(`\n${violations} UI rule violation(s) found.`);
  process.exit(1);
}
console.log("No UI rule violations found.");
