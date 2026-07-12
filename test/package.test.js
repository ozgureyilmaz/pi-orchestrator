import assert from "node:assert/strict";
import { access, readFile } from "node:fs/promises";
import test from "node:test";

const required = ["bin/pi-orchestrator", "src/extension.ts", "prompts/orchestrator.md", "prompts/worker.md"];

test("ships every runtime file", async () => {
  await Promise.all(required.map((file) => access(new URL(`../${file}`, import.meta.url))));
});

test("keeps frontier planning and worker execution separate", async () => {
  const launcher = await readFile(new URL("../bin/pi-orchestrator", import.meta.url), "utf8");
  assert.match(launcher, /gpt-5\.6-sol/);
  assert.match(launcher, /gpt-5\.6-terra/);
  assert.match(launcher, /--no-builtin-tools/);
});

test("supports isolated fan-out", async () => {
  const extension = await readFile(new URL("../src/extension.ts", import.meta.url), "utf8");
  assert.match(extension, /delegate_workers/);
  assert.match(extension, /--no-session/);
  assert.match(extension, /mapConcurrent/);
});

test("ships the architecture diagram and no legacy public name", async () => {
  const readme = await readFile(new URL("../README.md", import.meta.url), "utf8");
  const packageJson = await readFile(new URL("../package.json", import.meta.url), "utf8");
  const source = `${readme}\n${packageJson}`;
  assert.match(readme, /```mermaid/);
  assert.equal(source.includes("pi-council"), false);
  assert.equal(source.includes("PI_COUNCIL"), false);
});
