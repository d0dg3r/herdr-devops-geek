import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  TELEMETRY_POLL_MS,
  TELEMETRY_TIMEOUT_MS,
  buildMachineTelemetryCommand,
  parseMachineTelemetryOutput,
  telemetryTone,
} from "../mods/hw-sidebar/telemetry.js";

describe("hw-sidebar machine telemetry", () => {
  it("builds a POSIX sh telemetry command supporting Linux and macOS", () => {
    assert.ok(TELEMETRY_POLL_MS >= 5000);
    assert.ok(TELEMETRY_TIMEOUT_MS > 0);
    const cmd = buildMachineTelemetryCommand();
    assert.equal(cmd.command, "sh");
    assert.equal(cmd.args[0], "-c");
    assert.match(cmd.args[1], /Darwin/);
    assert.match(cmd.args[1], /\/proc\/stat/);
    assert.match(cmd.args[1], /\/proc\/meminfo/);
    assert.match(cmd.args[1], /df -P \//);
  });

  it("reads vm_stat's numbers with every awk and the disk that holds the files", () => {
    const script = buildMachineTelemetryCommand().args[1];
    // BWK awk (macOS) takes "\\." in a string as any character and would delete the whole number.
    assert.doesNotMatch(script, /gsub\("\\/);
    assert.match(script, /df -P \/System\/Volumes\/Data/);
  });

  it("parses complete, partial, out-of-range, and empty telemetry output safely", () => {
    const full = parseMachineTelemetryOutput("15\t0\t27\t92\t76\t47\n", 12345);
    assert.deepEqual(full, {
      cpu: 15,
      gpu: 0,
      ram: 27,
      disk: 92,
      watts: 76,
      tempC: 47,
      at: 12345,
    });

    const partial = parseMachineTelemetryOutput("140\t\t-5\t68\t999\t3\n", 99);
    assert.deepEqual(partial, {
      cpu: 100,
      gpu: null,
      ram: 0,
      disk: 68,
      watts: null,
      tempC: null,
      at: 99,
    });

    assert.equal(parseMachineTelemetryOutput("\t\t\t\t\t\n"), null);
    assert.equal(parseMachineTelemetryOutput(""), null);
    assert.equal(parseMachineTelemetryOutput("not-valid"), null);
  });

  it("classifies telemetry tones accurately", () => {
    assert.equal(telemetryTone(0), "normal");
    assert.equal(telemetryTone(74), "normal");
    assert.equal(telemetryTone(75), "warn");
    assert.equal(telemetryTone(89), "warn");
    assert.equal(telemetryTone(90), "high");
    assert.equal(telemetryTone(null), "normal");
  });
});
