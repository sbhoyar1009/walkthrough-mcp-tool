import { generate, parseJSON } from "../gemini.js";
import { buildGeneratePrompt, buildCorrectInputsPrompt } from "../prompts/generate.js";
import type { InputMap, PageAnalysis } from "../types.js";

export async function generateInputsTool(params: {
  analysis: PageAnalysis;
}): Promise<InputMap> {
  const { analysis } = params;

  const fillableElements = analysis.elements.filter((e) => e.type !== "submit");
  if (fillableElements.length === 0) {
    throw new Error(
      "No fillable form elements found in the page analysis. Cannot generate inputs."
    );
  }

  const prompt = buildGeneratePrompt(analysis);

  process.stdout.write("   Asking Gemini to generate contextually valid inputs...\n");

  let response: string;
  try {
    response = await generate(prompt);
  } catch (err: unknown) {
    const msg = err instanceof Error ? err.message : String(err);
    if (msg.toLowerCase().includes("quota") || msg.toLowerCase().includes("rate")) {
      const quotaErr = new Error(`Gemini API quota exceeded: ${msg}`);
      quotaErr.name = "GeminiQuotaError";
      throw quotaErr;
    }
    const parseErr = new Error(`Gemini API error: ${msg}`);
    parseErr.name = "GeminiParseError";
    throw parseErr;
  }

  let inputs: InputMap;
  try {
    inputs = parseJSON<InputMap>(response);
  } catch {
    // Retry once on parse failure
    process.stdout.write("   Parse error, retrying once...\n");
    try {
      const retryResponse = await generate(prompt);
      inputs = parseJSON<InputMap>(retryResponse);
    } catch (retryErr: unknown) {
      const msg = retryErr instanceof Error ? retryErr.message : String(retryErr);
      const parseErr = new Error(`Gemini returned unparseable JSON: ${msg}`);
      parseErr.name = "GeminiParseError";
      throw parseErr;
    }
  }

  return inputs;
}

export async function correctInputsTool(params: {
  originalInputs: InputMap;
  errorMessages: string[];
  analysis: PageAnalysis;
}): Promise<InputMap> {
  const { originalInputs, errorMessages, analysis } = params;
  const prompt = buildCorrectInputsPrompt(originalInputs, errorMessages, analysis);

  process.stdout.write("   Asking Gemini to correct inputs based on errors...\n");
  const response = await generate(prompt);
  return parseJSON<InputMap>(response);
}
