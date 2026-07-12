import { spawn } from "node:child_process";
import { fileURLToPath } from "node:url";
import path from "node:path";
import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";
import type { Message } from "@earendil-works/pi-ai";
import { Type } from "typebox";

const here = path.dirname(fileURLToPath(import.meta.url));
const workerSystemPrompt = path.join(here, "..", "prompts", "worker.md");
const MAX_TASKS = 8;

type Access = "read_only" | "write";

interface WorkerBrief {
	id: string;
	task: string;
	access: Access;
	model?: string;
}

interface Usage {
	input: number;
	output: number;
	cacheRead: number;
	cost: number;
	turns: number;
}

interface WorkerResult {
	id: string;
	access: Access;
	model: string;
	report: string;
	exitCode: number;
	stopReason?: string;
	error?: string;
	usage: Usage;
}

function finalText(messages: Message[]): string {
	for (let index = messages.length - 1; index >= 0; index--) {
		const message = messages[index];
		if (message.role !== "assistant") continue;
		return message.content
			.filter((part): part is Extract<(typeof message.content)[number], { type: "text" }> => part.type === "text")
			.map((part) => part.text)
			.join("\n")
			.trim();
	}
	return "";
}

async function runWorker(cwd: string, brief: WorkerBrief, signal?: AbortSignal): Promise<WorkerResult> {
	const binary = process.env.PI_ORCHESTRATOR_BINARY || "pi";
	const defaultModel = process.env.PI_ORCHESTRATOR_WORKER_MODEL || "openai-codex/gpt-5.6-terra";
	const model = brief.model || defaultModel;
	const thinking = process.env.PI_ORCHESTRATOR_WORKER_THINKING || "medium";
	const prompt = [
		`# Worker brief: ${brief.id}`,
		`Access: ${brief.access}`,
		brief.task,
	].join("\n\n");
	const args = [
		"--mode", "json", "-p", "--no-session",
		"--no-extensions", "--no-skills", "--no-prompt-templates",
		"--model", model,
		"--thinking", thinking,
		"--append-system-prompt", workerSystemPrompt,
	];
	if (brief.access === "read_only") args.push("--tools", "read,bash");
	args.push(prompt);

	return await new Promise((resolve, reject) => {
		const child = spawn(binary, args, { cwd, shell: false, stdio: ["ignore", "pipe", "pipe"] });
		const messages: Message[] = [];
		let stdout = "";
		let stderr = "";
		let aborted = false;

		const consume = (line: string) => {
			if (!line.trim()) return;
			try {
				const event = JSON.parse(line);
				if (event.type === "message_end" && event.message) messages.push(event.message as Message);
			} catch {
				// Non-event diagnostics are ignored; stderr is returned on failure.
			}
		};

		child.stdout.on("data", (chunk) => {
			stdout += chunk.toString();
			const lines = stdout.split("\n");
			stdout = lines.pop() || "";
			for (const line of lines) consume(line);
		});
		child.stderr.on("data", (chunk) => (stderr += chunk.toString()));
		child.on("error", reject);
		child.on("close", (code) => {
			if (stdout.trim()) consume(stdout);
			if (aborted) return reject(new Error(`Worker ${brief.id} was aborted`));
			const assistantMessages = messages.filter((message) => message.role === "assistant");
			const usage = assistantMessages.reduce<Usage>((total, message) => ({
				input: total.input + (message.usage?.input || 0),
				output: total.output + (message.usage?.output || 0),
				cacheRead: total.cacheRead + (message.usage?.cacheRead || 0),
				cost: total.cost + (message.usage?.cost?.total || 0),
				turns: total.turns + 1,
			}), { input: 0, output: 0, cacheRead: 0, cost: 0, turns: 0 });
			const last = assistantMessages.at(-1);
			resolve({
				id: brief.id,
				access: brief.access,
				model,
				report: finalText(messages),
				exitCode: code ?? 1,
				stopReason: last?.stopReason,
				error: last?.errorMessage || (code ? stderr.trim() : undefined),
				usage,
			});
		});

		const abort = () => {
			aborted = true;
			child.kill("SIGTERM");
			setTimeout(() => child.kill("SIGKILL"), 5000).unref();
		};
		if (signal?.aborted) abort();
		else signal?.addEventListener("abort", abort, { once: true });
	});
}

async function mapConcurrent<T, R>(items: T[], limit: number, fn: (item: T) => Promise<R>): Promise<R[]> {
	const results = new Array<R>(items.length);
	let cursor = 0;
	const runners = Array.from({ length: Math.min(limit, items.length) }, async () => {
		while (true) {
			const index = cursor++;
			if (index >= items.length) return;
			results[index] = await fn(items[index]);
		}
	});
	await Promise.all(runners);
	return results;
}

const WorkerSchema = Type.Object({
	id: Type.String({ description: "Short unique worker name" }),
	task: Type.String({ description: "Self-contained brief with scope, constraints, evidence, and completion criteria" }),
	access: Type.Union([Type.Literal("read_only"), Type.Literal("write")], {
		description: "Whether this worker may modify its assigned workspace scope",
	}),
	model: Type.Optional(Type.String({ description: "Optional provider/model override; defaults to the configured worker model" })),
});

export default function piOrchestratorExtension(pi: ExtensionAPI) {
	pi.registerTool({
		name: "delegate_workers",
		label: "Delegate workers",
		description:
			"Fan out up to 8 self-contained tasks to isolated Terra/Luna Pi workers. Workers share the filesystem but not conversation context. Parallel write tasks must own disjoint scopes. Results include reports, exact models, usage, and errors.",
		parameters: Type.Object({
			tasks: Type.Array(WorkerSchema, { minItems: 1, maxItems: MAX_TASKS }),
		}),

		async execute(_toolCallId, params, signal, onUpdate, ctx) {
			const tasks = params.tasks as WorkerBrief[];
			const configured = Number.parseInt(process.env.PI_ORCHESTRATOR_MAX_CONCURRENCY || "4", 10);
			const concurrency = Number.isFinite(configured) ? Math.max(1, Math.min(8, configured)) : 4;
			let completed = 0;
			onUpdate?.({
				content: [{ type: "text", text: `Running ${tasks.length} worker${tasks.length === 1 ? "" : "s"}…` }],
				details: { completed, total: tasks.length },
			});
			const results = await mapConcurrent(tasks, concurrency, async (task) => {
				const result = await runWorker(ctx.cwd, task, signal);
				completed++;
				onUpdate?.({
					content: [{ type: "text", text: `${completed}/${tasks.length} workers complete` }],
					details: { completed, total: tasks.length },
				});
				return result;
			});

			const summary = results.map((result) => [
				`## ${result.id} — ${result.model}`,
				`status: ${result.exitCode === 0 && result.report ? "complete" : "failed"}`,
				result.report || result.error || "worker returned no report",
			].join("\n\n")).join("\n\n---\n\n");
			return { content: [{ type: "text", text: summary }], details: { results } };
		},
	});

	pi.registerCommand("orchestrator", {
		description: "Show the configured orchestrator and worker models",
		handler: async (_args, ctx) => {
			ctx.ui.notify(
				`Orchestrator: ${process.env.PI_ORCHESTRATOR_MODEL || "openai-codex/gpt-5.6-sol"}\nWorker: ${process.env.PI_ORCHESTRATOR_WORKER_MODEL || "openai-codex/gpt-5.6-terra"}\nConcurrency: ${process.env.PI_ORCHESTRATOR_MAX_CONCURRENCY || "4"}`,
				"info",
			);
		},
	});
}
