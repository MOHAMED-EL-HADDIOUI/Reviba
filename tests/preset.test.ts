import { describe, it, expect, beforeEach, afterEach } from "vitest";
import { loadConfig } from "../packages/core/src/config.js";
import * as os from "node:os";
import * as path from "node:path";
import * as fs from "node:fs";

// loadConfig now honors REVIBA_MODEL/MODEL env, so scrub ambient env for determinism.
let savedRevibaModel: string | undefined;
let savedModel: string | undefined;

beforeEach(() => {
  savedRevibaModel = process.env.REVIBA_MODEL;
  savedModel = process.env.MODEL;
  delete process.env.REVIBA_MODEL;
  delete process.env.MODEL;
});

afterEach(() => {
  if (savedRevibaModel === undefined) delete process.env.REVIBA_MODEL;
  else process.env.REVIBA_MODEL = savedRevibaModel;
  if (savedModel === undefined) delete process.env.MODEL;
  else process.env.MODEL = savedModel;
});

describe("Preset configuration", () => {
  it("cheap preset applies Haiku model and 0.8 confidence", () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "reviba-preset-test-"));
    const cfgPath = path.join(tmpDir, "reviba.config.json");
    fs.writeFileSync(cfgPath, JSON.stringify({ preset: "cheap" }), "utf-8");

    const config = loadConfig(tmpDir);

    expect(config.preset).toBe("cheap");
    expect(config.model).toBe("claude-3-5-haiku-20241022");
    expect(config.confidenceThreshold).toBe(0.8);
    expect(config.batchTokenLimit).toBe(10000);

    fs.rmSync(tmpDir, { recursive: true, force: true });
  });

  it("thorough preset applies Sonnet model and 0.5 confidence", () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "reviba-preset-test-"));
    const cfgPath = path.join(tmpDir, "reviba.config.json");
    fs.writeFileSync(cfgPath, JSON.stringify({ preset: "thorough" }), "utf-8");

    const config = loadConfig(tmpDir);

    expect(config.preset).toBe("thorough");
    expect(config.model).toBe("claude-3-7-sonnet-20250219");
    expect(config.confidenceThreshold).toBe(0.5);
    expect(config.batchTokenLimit).toBe(20000);

    fs.rmSync(tmpDir, { recursive: true, force: true });
  });

  it("default preset leaves model unset (provider default / env resolution applies)", () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "reviba-preset-test-"));
    const config = loadConfig(tmpDir);

    expect(config.preset).toBe("default");
    expect(config.model).toBeUndefined();
    expect(config.confidenceThreshold).toBe(0.6);

    fs.rmSync(tmpDir, { recursive: true, force: true });
  });

  it("user config overrides preset confidence when explicitly set", () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "reviba-preset-test-"));
    const cfgPath = path.join(tmpDir, "reviba.config.json");
    fs.writeFileSync(cfgPath, JSON.stringify({ preset: "cheap", confidenceThreshold: 0.95 }), "utf-8");

    const config = loadConfig(tmpDir);

    expect(config.preset).toBe("cheap");
    expect(config.model).toBe("claude-3-5-haiku-20241022");
    expect(config.confidenceThreshold).toBe(0.95);

    fs.rmSync(tmpDir, { recursive: true, force: true });
  });

  it("MODEL env beats preset-implied default", () => {
    process.env.MODEL = "z-ai/glm-5.3-free";
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "reviba-preset-test-"));
    const cfgPath = path.join(tmpDir, "reviba.config.json");
    fs.writeFileSync(cfgPath, JSON.stringify({ preset: "cheap" }), "utf-8");

    const config = loadConfig(tmpDir);

    expect(config.preset).toBe("cheap");
    expect(config.model).toBe("z-ai/glm-5.3-free");
    // Non-model preset settings still apply
    expect(config.confidenceThreshold).toBe(0.8);

    fs.rmSync(tmpDir, { recursive: true, force: true });
  });

  it("explicit file model beats MODEL env", () => {
    process.env.MODEL = "z-ai/glm-5.3-free";
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "reviba-preset-test-"));
    const cfgPath = path.join(tmpDir, "reviba.config.json");
    fs.writeFileSync(cfgPath, JSON.stringify({ preset: "cheap", model: "gpt-4o" }), "utf-8");

    const config = loadConfig(tmpDir);

    expect(config.model).toBe("gpt-4o");

    fs.rmSync(tmpDir, { recursive: true, force: true });
  });

  it("--preset override beats file preset via overrides param", () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "reviba-preset-test-"));
    const cfgPath = path.join(tmpDir, "reviba.config.json");
    fs.writeFileSync(cfgPath, JSON.stringify({ preset: "thorough" }), "utf-8");

    const config = loadConfig(tmpDir, undefined, { preset: "cheap" });

    expect(config.preset).toBe("cheap");
    expect(config.model).toBe("claude-3-5-haiku-20241022");
    expect(config.confidenceThreshold).toBe(0.8);

    fs.rmSync(tmpDir, { recursive: true, force: true });
  });
});
