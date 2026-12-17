import { mkdirSync, symlinkSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { afterEach, beforeAll, beforeEach, describe, expect, test, vi } from "vitest";
import { untilDone } from "../client/long-request";
import { describeChanges, isSecret } from "./describe-changes";
import { awaitJob } from "./jobs";
import { buildPrompt, generateMessage, parseReply, type Paseo } from "./message";
import { pickCandidates, type ProviderEntry } from "./models";
import { createWorld, isolateGit, type World } from "./test-repo";

const model = (id: string, extra = {}) => ({ id, label: id, ...extra });
const claude: ProviderEntry = {
  provider: "claude",
  label: "Claude",
  status: "ready",
  models: [
    model("opus", { isDefault: true }),
    model("haiku-4", { legacy: true }),
    model("haiku-5", { thinkingOptions: [{ id: "high" }, { id: "off" }] }),
  ],
  modes: [
    { id: "plan", colorTier: "planning" },
    { id: "default", colorTier: "safe" },
    { id: "bypass", colorTier: "dangerous", isUnattended: true },
  ],
};
const codex: ProviderEntry = {
  provider: "codex",
  status: "ready",
  models: [model("gpt-6", { isDefault: true }), model("gpt-5.4-mini")],
};
const opencode: ProviderEntry = {
  provider: "opencode",
  status: "ready",
  models: [model("go/claude-haiku"), model("copilot/claude-haiku"), model("copilot/gpt-6")],
  modes: [{ id: "build", colorTier: "moderate" }, { id: "plan", colorTier: "planning" }],
};
const pi: ProviderEntry = { provider: "pi", status: "ready", models: [model("local/qwen")] };

const pick = (entries: ProviderEntry[], rest: Partial<Parameters<typeof pickCandidates>[0]> = {}) =>
  pickCandidates({ entries, chosen: null, configured: [], current: null, ...rest });
const names = (list: ReturnType<typeof pick>) => list.map((item) => `${item.provider}:${item.model}`);

describe("choosing a model", () => {
  test("starts with a small model from the provider in use, then that agent's model", () => {
    const current = { provider: "codex", model: "gpt-6" };
    expect(names(pick([claude, codex], { current }))).toEqual([
      "codex:gpt-5.4-mini",
      "codex:gpt-6",
      "claude:haiku-5",
    ]);
  });
  test("works with no Claude, GPT or known small model at all", () => {
    expect(names(pick([pi], { current: { provider: "pi", model: "local/qwen" } }))).toEqual(["pi:local/qwen"]);
  });
  test("stays with the vendor in use when a provider resells several", () => {
    const current = { provider: "opencode", model: "copilot/gpt-6" };
    expect(names(pick([opencode], { current }))[0]).toBe("opencode:copilot/claude-haiku");
  });
  test("uses a provider's default when there is nothing else to go on", () => {
    const only = { ...codex, models: [model("gpt-9", { isDefault: true })] };
    expect(names(pick([only]))).toEqual(["codex:gpt-9"]);
  });
  test("a chosen model is the only one tried, and Paseo's list comes next", () => {
    const configured = [{ provider: "codex", model: "gpt-6" }];
    const chosen = { provider: "pi", model: "local/qwen" };
    expect(names(pick([claude, codex, pi], { chosen, configured }))).toEqual(["pi:local/qwen"]);
    expect(names(pick([claude, codex, pi], { configured }))).toEqual(["codex:gpt-6"]);
  });
  test("skips providers that are disabled or not ready", () => {
    const chosen = { provider: "claude" };
    expect(pick([{ ...claude, enabled: false }], { chosen })).toEqual([]);
    expect(pick([{ ...claude, status: "unavailable" }])).toEqual([]);
  });
  test("picks a careful mode and the least thinking", () => {
    expect(pick([claude])[0]).toMatchObject({ modeId: "default", thinkingOptionId: "off" });
    expect(pick([opencode])[0].modeId).toBe("plan");
    const risky = { ...pi, modes: [{ id: "full", colorTier: "dangerous", isUnattended: true }] };
    expect(pick([risky], { current: { provider: "pi" } })[0].modeId).toBeUndefined();
  });
});

test("reads replies from models that do not follow the format exactly", () => {
  expect(parseReply('{"title":"Fix add","body":""}')).toBe("Fix add");
  expect(parseReply('Sure {here}:\n```json\n{"title":"Fix add","body":"Why {x}."}\n```')).toBe(
    "Fix add\n\nWhy {x}.",
  );
  expect(parseReply('{"title":"Two\\nlines"}')).toBe("Two lines");
  expect(parseReply("I can't do that.")).toBeNull();
  expect(parseReply('{"title":""}')).toBeNull();
});

test("project instructions replace the default style, and host ones are added", () => {
  const prompt = buildPrompt({ changes: "X", project: "Use Conventional Commits", host: "British English" });
  expect(prompt).toContain("Use Conventional Commits");
  expect(prompt).toContain("British English");
  expect(prompt).not.toContain("imperative mood");
});

test("recognises files that may hold secrets", () => {
  for (const path of [".env", "a/.env.local", "prod.env", "id_ed25519", "x/server.pem", "credentials.json", "aws-credentials", "secrets.yaml", "prod.tfvars"])
    expect(isSecret(path), path).toBe(true);
  for (const path of [".env.example", "src/environment.ts", "secretary.ts", "credentials.tsx", "keys.md"])
    expect(isSecret(path), path).toBe(false);
});

describe("in a repository", () => {
  let world: World;
  beforeAll(isolateGit);
  beforeEach(() => {
    world = createWorld();
  });
  afterEach(() => world.cleanup());

  test("describes only the chosen files and never reads secrets or links", async () => {
    world.write("outside.txt", "OUTSIDE\n");
    world.write("mine/a.txt", "CHANGED\n");
    world.write("mine/b.txt", "NOT CHOSEN\n");
    world.write("mine/new.txt", "BRAND NEW\n");
    world.write("mine/.env", "TOKEN=abc\n");
    symlinkSync(join(world.base, "outside.txt"), join(world.base, "mine/link"));
    writeFileSync(join(world.base, "mine/pic.png"), Buffer.from([1, 0, 2]));
    const text = await describeChanges(await world.repo(), {
      paths: ["a.txt", "new.txt", ".env", "link", "pic.png"],
      amend: false,
    });
    expect(text).toContain("+CHANGED");
    expect(text).toContain("BRAND NEW");
    expect(text).toContain(".env (may hold secrets");
    expect(text).toContain("[binary]");
    for (const hidden of ["NOT CHOSEN", "TOKEN", "OUTSIDE"]) expect(text).not.toContain(hidden);
  });

  test("a secret renamed to a plain name stays out, also when amending", async () => {
    world.commitFile("mine", ".env", "TOKEN=abc\nB=2\nC=3\n");
    const repo = await world.repo();
    const amended = await describeChanges(repo, { paths: [], amend: true });
    expect(amended).toContain("Change .env");
    expect(amended).not.toContain("TOKEN");
    world.git("mine", "mv", ".env", "settings.txt");
    expect(await describeChanges(repo, { paths: ["settings.txt"], amend: false })).not.toContain("TOKEN");
  });

  test("stays small with many large files, and works before the first commit", async () => {
    mkdirSync(join(world.base, "fresh"));
    world.git("fresh", "init", "-q");
    const paths = Array.from({ length: 20 }, (_, index) => `f${index}.txt`);
    for (const path of paths) world.write(`fresh/${path}`, "x".repeat(50_000));
    const { findRepo } = await import("./git");
    const text = await describeChanges(await findRepo(join(world.base, "fresh")), { paths, amend: false });
    expect(text?.length).toBeLessThan(80_000);
    expect(text).toContain("f19.txt");
  });

  function fakePaseo(replies: Record<string, { status: string; lastMessage?: string; error?: string }>) {
    const created: { config: { provider: string; toolPolicy: unknown }; background: boolean; prompt: string }[] = [];
    const archive = vi.fn(async () => {});
    const paseo = {
      providers: { waitForReady: async () => ({ entries: [claude, codex] }) },
      config: { get: async () => ({ config: { metadataGeneration: { providers: [] } } }) },
      agents: { list: async () => ({ entries: [{ agent: { provider: "claude", model: "opus", workspaceId: "w" } }] }) },
      workspaces: {
        ref: () => ({
          agents: {
            create: async (options: (typeof created)[number]) => {
              created.push(options);
              const reply = async () => ({ error: null, lastMessage: null, ...replies[options.config.provider] });
              return { waitForFinish: reply, run: reply, archive };
            },
          },
        }),
      },
    };
    return { paseo: paseo as unknown as Paseo, created, archive };
  }

  test("moves on when a provider fails, cleans up, and follows paseo.json", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    world.write("mine/a.txt", "changed\n");
    world.write("mine/paseo.json", '{"metadataGeneration":{"commitMessage":{"instructions":"MY RULES"}}}');
    const fake = fakePaseo({
      "claude/haiku-5": { status: "error", error: "Not signed in" },
      "claude/opus": { status: "idle", lastMessage: "no json, twice" },
      "codex/gpt-5.4-mini": { status: "idle", lastMessage: '{"title":"Change a","body":""}' },
    });
    const input = { workspaceId: "w", paths: ["a.txt"], amend: false, chosen: null };
    expect(await generateMessage(fake.paseo, await world.repo(), input)).toEqual({
      kind: "done",
      message: "Change a",
      model: "gpt-5.4-mini (codex)",
    });
    expect(fake.archive).toHaveBeenCalledTimes(3);
    expect(fake.created[0]).toMatchObject({
      background: true,
      config: { toolPolicy: { preapproved: [], unmatched: "deny" } },
    });
    expect(fake.created[0].prompt).toContain("MY RULES");
  });

  test("says why when the chosen model fails, and tries no other", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    world.write("mine/a.txt", "changed\n");
    const fake = fakePaseo({ "claude/opus": { status: "error", error: "Key expired" } });
    const chosen = { provider: "claude", model: "opus" };
    const result = await generateMessage(fake.paseo, await world.repo(), { workspaceId: "w", paths: ["a.txt"], amend: false, chosen });
    expect(result.kind).toBe("failed");
    expect(result.message).toContain("Key expired");
    expect(fake.created).toHaveLength(1);
  });
});

test("a long job runs once while the app keeps asking", async () => {
  const work = vi.fn(() => new Promise<string>((resolve) => setTimeout(() => resolve("finished"), 60)));
  let asked = 0;
  const result = await untilDone(({ job }: { job: string }) => {
    asked += 1;
    return awaitJob(job, work, 20);
  }, {});
  expect(result).toBe("finished");
  expect(work).toHaveBeenCalledTimes(1);
  expect(asked).toBeGreaterThan(1);
});
