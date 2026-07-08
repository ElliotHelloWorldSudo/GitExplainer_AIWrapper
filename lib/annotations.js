import { complete, extractJsonArray } from "./llm.js";
import { withLineNumbers } from "./github.js";

const TYPES = new Set(["info", "function", "class", "important", "warning"]);
const MAX_CHARS = 120000;

function targetCount(lineCount) {
  if (lineCount < 40) return "3-6";
  if (lineCount < 150) return "6-12";
  if (lineCount < 500) return "12-20";
  return "20-30";
}

export async function generateAnnotations(content, path, access) {
  const lineCount = content.slice(0, MAX_CHARS).split("\n").length;
  const reply = await complete({
    access,
    temperature: 0.15,
    max_tokens: 8000,
    reasoning: { effort: "low" },
    messages: [
      {
        role: "system",
        content:
          "You annotate source code for developers reading an unfamiliar codebase. You reply with a JSON array only.",
      },
      {
        role: "user",
        content: `Annotate ${path} (${lineCount} lines). Each line below is prefixed with its line number and "| ".

Write ${targetCount(lineCount)} annotations spread across the whole file, in line order. Each one explains a meaningful block: what it does, why it exists, and anything surprising. Do not restate the code. Mark real bugs, edge cases or security problems as "warning".

Return ONLY a JSON array of objects:
{"lineStart": number, "lineEnd": number, "type": "info"|"function"|"class"|"important"|"warning", "annotation": string}

\`\`\`
${withLineNumbers(content, MAX_CHARS)}
\`\`\``,
      },
    ],
  });

  return extractJsonArray(reply)
    .map((a) => {
      const lineStart = Math.max(1, Math.min(lineCount, Math.round(Number(a.lineStart))));
      const lineEnd = Math.max(lineStart, Math.min(lineCount, Math.round(Number(a.lineEnd ?? a.lineStart))));
      return {
        lineStart,
        lineEnd,
        type: TYPES.has(a.type) ? a.type : "info",
        annotation: String(a.annotation ?? "").trim(),
      };
    })
    .filter((a) => Number.isFinite(a.lineStart) && a.annotation)
    .sort((a, b) => a.lineStart - b.lineStart);
}
