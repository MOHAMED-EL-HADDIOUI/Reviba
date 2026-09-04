import { describe, it, expect } from "vitest";
import { loadConfig } from "../packages/core/src/config.js";
import * as os from "node:os";
import * as path from "node:path";
import * as fs from "node:fs";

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

  it("default preset uses Sonnet model and 0.6 confidence", () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "reviba-preset-test-"));
    const config = loadConfig(tmpDir);

    expect(config.preset).toBe("default");
    expect(config.model).toBe("claude-3-7-sonnet-20250219");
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
});
