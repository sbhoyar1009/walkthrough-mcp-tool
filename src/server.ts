import "dotenv/config";
import fs from "fs";
import path from "path";
import { Server } from "@modelcontextprotocol/sdk/server/index.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import {
  CallToolRequestSchema,
  ListToolsRequestSchema,
} from "@modelcontextprotocol/sdk/types.js";
import { analyzePageTool } from "./tools/analyze.js";
import { generateInputsTool } from "./tools/generate.js";
import { runWalkthroughTool } from "./tools/walkthrough.js";
import { generateReportTool } from "./tools/report.js";
import type { InputMap, PageAnalysis, WalkthroughSession } from "./types.js";

function makeRunDir(): { runDir: string; screenshotsDir: string } {
  const ts = new Date()
    .toISOString()
    .replace(/[:.]/g, "-")
    .replace("T", "-")
    .replace("Z", "");
  const runDir = path.resolve(`output/run-${ts}`);
  const screenshotsDir = path.join(runDir, "screenshots");
  fs.mkdirSync(screenshotsDir, { recursive: true });
  return { runDir, screenshotsDir };
}

const server = new Server(
  { name: "walkthrough-agent", version: "0.1.0" },
  { capabilities: { tools: {} } }
);

server.setRequestHandler(ListToolsRequestSchema, async () => ({
  tools: [
    {
      name: "analyze_page",
      description:
        "Reads a source folder and/or navigates a live URL to extract form elements, validation rules, and page structure using Gemini.",
      inputSchema: {
        type: "object",
        properties: {
          folder_path: {
            type: "string",
            description:
              "Path to the source folder containing the page. If omitted, url is required and analysis runs on live DOM only.",
          },
          url: {
            type: "string",
            description:
              "URL of the live page. Used for DOM snapshot. Required when folder_path is omitted.",
          },
          entry: {
            type: "string",
            description: "Override the entry file detection (e.g. 'page.tsx').",
          },
        },
      },
    },
    {
      name: "generate_inputs",
      description:
        "Generates contextually valid dummy input values for all form fields based on a PageAnalysis.",
      inputSchema: {
        type: "object",
        required: ["analysis"],
        properties: {
          analysis: {
            type: "object",
            description: "PageAnalysis object returned by analyze_page.",
          },
        },
      },
    },
    {
      name: "run_walkthrough",
      description:
        "Drives Playwright through a page using the provided inputs. Handles form filling, submission, DOM error detection, and automatic retry with corrected inputs.",
      inputSchema: {
        type: "object",
        required: ["url", "inputs", "analysis"],
        properties: {
          url: {
            type: "string",
            description: "URL of the page to walk through.",
          },
          inputs: {
            type: "object",
            description: "InputMap returned by generate_inputs.",
          },
          analysis: {
            type: "object",
            description: "PageAnalysis from analyze_page, used for retry correction.",
          },
          max_retries: {
            type: "number",
            description: "Max retry attempts on validation error (default: 3).",
          },
        },
      },
    },
    {
      name: "generate_report",
      description:
        "Generates a markdown report from a completed WalkthroughSession and saves it to the run directory.",
      inputSchema: {
        type: "object",
        required: ["session"],
        properties: {
          session: {
            type: "object",
            description: "WalkthroughSession returned by run_walkthrough.",
          },
        },
      },
    },
  ],
}));

server.setRequestHandler(CallToolRequestSchema, async (request) => {
  const { name, arguments: args = {} } = request.params;

  try {
    switch (name) {
      case "analyze_page": {
        const analysis = await analyzePageTool(
          args as { folder_path?: string; url?: string; entry?: string }
        );
        return {
          content: [{ type: "text", text: JSON.stringify(analysis, null, 2) }],
        };
      }

      case "generate_inputs": {
        const inputs = await generateInputsTool(
          args as { analysis: PageAnalysis }
        );
        return {
          content: [{ type: "text", text: JSON.stringify(inputs, null, 2) }],
        };
      }

      case "run_walkthrough": {
        const { url, inputs, analysis, max_retries } = args as {
          url: string;
          inputs: InputMap;
          analysis: PageAnalysis;
          max_retries?: number;
        };
        const { runDir, screenshotsDir } = makeRunDir();
        const session = await runWalkthroughTool({
          url,
          inputs,
          analysis,
          maxRetries: max_retries ?? 3,
          runDir,
          screenshotsDir,
        });
        return {
          content: [{ type: "text", text: JSON.stringify(session, null, 2) }],
        };
      }

      case "generate_report": {
        const result = generateReportTool(
          args as { session: WalkthroughSession }
        );
        return {
          content: [{ type: "text", text: JSON.stringify(result, null, 2) }],
        };
      }

      default:
        return {
          content: [{ type: "text", text: `Unknown tool: ${name}` }],
          isError: true,
        };
    }
  } catch (err: unknown) {
    const message = err instanceof Error ? err.message : String(err);
    return {
      content: [{ type: "text", text: `Error: ${message}` }],
      isError: true,
    };
  }
});

async function main(): Promise<void> {
  const transport = new StdioServerTransport();
  await server.connect(transport);
  process.stderr.write("Walkthrough Agent MCP server running\n");
}

main().catch((err) => {
  process.stderr.write(`Fatal: ${err.message ?? err}\n`);
  process.exit(1);
});
