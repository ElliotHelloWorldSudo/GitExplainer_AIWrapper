import { repoParams } from "@/lib/github.js";
import { buildChatContext } from "@/lib/context.js";
import { streamText, jsonError } from "@/lib/llm.js";
import { resolveAccess } from "@/lib/access.js";

const SYSTEM_PROMPT = `You are a senior engineer helping someone understand a GitHub repository. You are given the file tree and the most relevant code excerpts, each line prefixed with its line number.

- Answer from the provided code. If the excerpts don't contain the answer, say what is missing and which files likely hold it.
- Cite code as \`path/to/file.ext:LINE\` or \`path/to/file.ext:START-END\` in inline code so the reader can click through. Cite only paths from the file tree.
- Be concise and concrete. Use markdown, short sections and fenced code blocks with a language tag.
- When asked for bugs or improvements, rank them by impact and explain the fix.`;

const MAX_HISTORY = 12;

export async function POST(req) {
  try {
    const body = await req.json();
    const { owner, repo, sha } = repoParams(body);
    const messages = Array.isArray(body.messages) ? body.messages : [];
    const last = messages.at(-1);
    if (!last || last.role !== "user" || !String(last.content).trim()) return jsonError("No question provided", 400);
    const access = resolveAccess(req, { owner, repo });

    const history = messages.slice(-MAX_HISTORY - 1, -1).map((m) => ({
      role: m.role === "assistant" ? "assistant" : "user",
      content: String(m.content).slice(0, 8000),
    }));
    // Use the previous question too, so follow-ups like "and where is it called?" still retrieve well.
    const previousQuestion = [...history].reverse().find((m) => m.role === "user")?.content ?? "";
    const { context, files } = await buildChatContext({
      owner,
      repo,
      sha,
      question: `${last.content}\n${previousQuestion}`,
      activeFile: body.activeFile,
      selection: body.selection,
    });

    const stream = await streamText({
      access,
      temperature: 0.3,
      max_tokens: 4000,
      signal: req.signal,
      messages: [
        { role: "system", content: SYSTEM_PROMPT },
        ...history,
        { role: "user", content: `${context}\n\n---\n\nQuestion: ${last.content}` },
      ],
    });

    return new Response(stream, {
      headers: {
        "Content-Type": "text/plain; charset=utf-8",
        "X-Context-Files": encodeURIComponent(JSON.stringify(files)),
      },
    });
  } catch (error) {
    console.error("POST /api/chat:", error);
    return jsonError(error.message, error.status || 500, error.code);
  }
}
