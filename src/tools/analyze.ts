import fs from "fs";
import path from "path";
import { chromium } from "playwright";
import { generate, parseJSON } from "../gemini.js";
import { buildAnalyzePrompt, buildDomOnlyAnalyzePrompt } from "../prompts/analyze.js";
import type { PageAnalysis } from "../types.js";

const ENTRY_CANDIDATES = [
  "page.tsx",
  "page.jsx",
  "page.ts",
  "page.js",
  "index.tsx",
  "index.jsx",
  "index.ts",
  "index.js",
  "App.tsx",
  "App.jsx",
  "index.html",
  "App.vue",
  "app.svelte",
];

function inferEntryFile(folderPath: string): string {
  for (const candidate of ENTRY_CANDIDATES) {
    if (fs.existsSync(path.join(folderPath, candidate))) {
      return candidate;
    }
  }
  // Fall back to the first .tsx/.jsx/.ts/.js/.html file found
  const files = fs.readdirSync(folderPath);
  const fallback = files.find((f) =>
    /\.(tsx|jsx|ts|js|html|vue|svelte)$/.test(f)
  );
  if (fallback) return fallback;
  throw new Error(
    `No entry file found in ${folderPath}. Use --entry to specify one.`
  );
}

function readSourceContent(folderPath: string, entry: string): string {
  const entryPath = path.join(folderPath, entry);
  const content = fs.readFileSync(entryPath, "utf-8");

  // Also read sibling files that look like form components or types
  const siblings = fs
    .readdirSync(folderPath)
    .filter(
      (f) =>
        f !== entry &&
        /\.(tsx|jsx|ts|js|vue|svelte)$/.test(f) &&
        f.length < 40
    )
    .slice(0, 3); // cap at 3 additional files

  const parts = [`// ${entry}\n${content}`];
  for (const sib of siblings) {
    const sibPath = path.join(folderPath, sib);
    try {
      const sibContent = fs.readFileSync(sibPath, "utf-8");
      // Only include if it's not too large
      if (sibContent.length < 8000) {
        parts.push(`// ${sib}\n${sibContent}`);
      }
    } catch {
      // ignore unreadable files
    }
  }

  return parts.join("\n\n---\n\n");
}

function getSiblingRoutes(folderPath: string): string[] {
  try {
    const parent = path.dirname(folderPath);
    return fs
      .readdirSync(parent)
      .filter((f) => {
        const full = path.join(parent, f);
        return fs.statSync(full).isDirectory() && f !== path.basename(folderPath);
      })
      .slice(0, 10);
  } catch {
    return [];
  }
}

async function captureDomSnapshot(url: string): Promise<string> {
  const browser = await chromium.launch({ headless: true });
  try {
    const page = await browser.newPage();
    await page.goto(url, { waitUntil: "networkidle", timeout: 30000 });

    const snapshot = await page.evaluate(() => {
      const inputs = [
        ...document.querySelectorAll(
          "input, select, textarea, button[type=submit]"
        ),
      ].map((el) => {
        const e = el as HTMLElement;
        const input = el as HTMLInputElement;
        const rect = e.getBoundingClientRect();
        // Find associated label
        let labelText = "";
        if (input.id) {
          const labelEl = document.querySelector(`label[for="${input.id}"]`);
          if (labelEl) labelText = labelEl.textContent?.trim() ?? "";
        }
        if (!labelText) {
          const closestLabel = el.closest("label");
          if (closestLabel) labelText = closestLabel.textContent?.trim() ?? "";
        }
        if (!labelText) {
          // Try aria-label
          labelText = e.getAttribute("aria-label") ?? "";
        }
        return {
          tag: el.tagName.toLowerCase(),
          id: input.id || "",
          name: input.name || "",
          type: input.type || "",
          placeholder: input.placeholder || "",
          required: input.required,
          value: input.value || "",
          label: labelText,
          visible: rect.width > 0 && rect.height > 0,
          pattern: input.pattern || "",
          ariaDescribedBy: e.getAttribute("aria-describedby") || "",
        };
      });

      const headings = [...document.querySelectorAll("h1, h2, h3")].map(
        (h) => ({
          tag: h.tagName,
          text: h.textContent?.trim().slice(0, 100) ?? "",
        })
      );

      const title = document.title;
      return JSON.stringify({ title, headings, inputs }, null, 2);
    });

    return snapshot;
  } finally {
    await browser.close();
  }
}

export async function analyzePageTool(params: {
  folder_path?: string;
  url?: string;
  entry?: string;
}): Promise<PageAnalysis> {
  const { folder_path, url, entry } = params;

  if (!folder_path && !url) {
    throw new Error("Either folder_path or url must be provided");
  }

  let entryFile = "dom-only";
  let sourceContent = "";
  let domSnapshot = "";

  // Get DOM snapshot if URL provided
  if (url) {
    process.stdout.write("   Capturing live DOM snapshot...\n");
    domSnapshot = await captureDomSnapshot(url);
  }

  // Get source content if folder provided
  if (folder_path) {
    if (!fs.existsSync(folder_path)) {
      throw new Error(`Folder not found: ${folder_path}`);
    }

    entryFile = entry ?? inferEntryFile(folder_path);
    process.stdout.write(`   Entry file: ${entryFile}\n`);
    sourceContent = readSourceContent(folder_path, entryFile);
  }

  // Build prompt based on available data
  const prompt =
    folder_path
      ? buildAnalyzePrompt(sourceContent, domSnapshot || "No live DOM available")
      : buildDomOnlyAnalyzePrompt(domSnapshot);

  process.stdout.write("   Asking Gemini to analyze page structure...\n");
  const response = await generate(prompt);
  const analysis = parseJSON<PageAnalysis>(response);

  // Enrich with data we have directly
  analysis.entryFile = entryFile;
  if (folder_path) {
    analysis.routes = getSiblingRoutes(folder_path);
  }

  return analysis;
}
