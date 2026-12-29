import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { chmodSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, it } from "node:test";
import {
  MISSING_CODE,
  PROVIDERS,
  parseAgyUsage,
  parseClaudeUsage,
  parseDropIn,
  parseGrokUsage,
  parseOpenCodeStats,
  readResult,
  usageScript,
} from "../mods/hw-quota/collectors.js";
import {
  POLL_MS,
  SHOW_AGE_MS,
  STALE_MS,
  SUMMARY_VERSION,
  emptyAt,
  formatAge,
  formatMoment,
  formatMoney,
  formatPercent,
  formatReset,
  groupWindows,
  hiddenAgents,
  isExpired,
  isPollDue,
  isStale,
  mergeOutcome,
  readSummary,
  severityOf,
  toggleAgent,
} from "../mods/hw-quota/model.js";

const HOUR = 60 * 60 * 1000;
const NOW = new Date(2026, 11, 29, 19, 0).getTime(); // Dienstag
const provider = (id) => PROVIDERS.find((p) => p.id === id);

function claudeOutput(response) {
  return [
    JSON.stringify({ type: "system", subtype: "ui_invalidate" }),
    JSON.stringify({ type: "control_response", response: { subtype: "success", request_id: "usage", response } }),
    "",
  ].join("\n");
}

const CLAUDE = {
  subscription_type: "max",
  rate_limits_available: true,
  rate_limits: {
    five_hour: { utilization: 20, utilization_precise: 19.3, resets_at: "2026-12-29T20:30:00+00:00" },
    seven_day: { utilization: 22, utilization_precise: 21.8, resets_at: "2027-01-04T00:00:00+00:00" },
    limits: [
      { kind: "session", percent: 20 },
      { kind: "weekly_scoped", percent: 0, scope: { model: { display_name: "Fable" } } },
      { kind: "weekly_scoped", percent: 7, scope: { model: { display_name: "Opus" } } },
    ],
  },
};

describe("hw-quota parsers", () => {
  it("reads Claude's plan, both limits and only the model limits in use", () => {
    const reading = parseClaudeUsage(claudeOutput(CLAUDE));
    assert.equal(reading.plan, "Max");
    assert.deepEqual(
      reading.windows.map((w) => [w.label, w.usedPercent]),
      [["5 h", 19.3], ["Week", 21.8], ["Opus", 7]],
    );
    assert.equal(reading.windows[1].resetsAtMs, Date.parse("2027-01-04T00:00:00Z"));
  });

  it("tells a signed-out Claude from a plan without limits", () => {
    const out = parseClaudeUsage(claudeOutput({ subscription_type: null, rate_limits: null }));
    assert.equal(out.signedOut, true);
    const plan = parseClaudeUsage(claudeOutput({ subscription_type: "enterprise", rate_limits: null }));
    assert.equal(plan.signedOut, false);
    assert.equal(plan.reason, "No limits reported");
    assert.equal(parseClaudeUsage("noise\n{broken"), null);
  });

  it("reads Grok's weekly limit and never turns a missing value into 0", () => {
    const reading = parseGrokUsage(
      JSON.stringify({ status: "ok", plan: "Ultra", period: "weekly", usedPercent: 23.49, resetsAt: "2027-01-02T22:15:01Z" }),
    );
    assert.equal(reading.plan, "Ultra");
    assert.equal(reading.windows[0].label, "Week");
    assert.equal(reading.windows[0].usedPercent, 23.49);
    const none = parseGrokUsage(JSON.stringify({ status: "ok", plan: "Ultra", usedPercent: null }));
    assert.deepEqual(none.windows, []);
    assert.equal(none.reason, "No limits reported");
    assert.equal(parseGrokUsage(JSON.stringify({ status: "error" })), null);
  });

  it("reads Antigravity's model groups, short limit first", () => {
    const bucket = (id, window, remaining_fraction, reset_time) => ({ id, window, remaining_fraction, reset_time });
    const reading = parseAgyUsage(
      JSON.stringify({
        command: {
          data: {
            groups: [
              { name: "Gemini Models", buckets: [bucket("gemini-weekly", "weekly", 0.25), bucket("gemini-5h", "5h", 1)] },
              { name: "Claude and GPT models", buckets: [bucket("3p-weekly", "weekly", 1), { window: "5h" }] },
            ],
          },
        },
      }),
    );
    assert.deepEqual(
      groupWindows(reading.windows).map((g) => [g.name, g.windows.map((w) => [w.label, w.usedPercent])]),
      [["Gemini", [["5 h", 0], ["Week", 75]]], ["Claude/GPT", [["Week", 0]]]],
    );
    assert.equal(parseAgyUsage("{}"), null);
  });

  it("reads OpenCode's cost with the start of its period", () => {
    const reading = parseOpenCodeStats(JSON.stringify({ range: { from: 1767222000000 }, cost: 0.0538 }));
    assert.equal(reading.spentUsd, 0.0538);
    assert.equal(reading.spentSinceMs, 1767222000000);
    assert.deepEqual(reading.windows, []);
    assert.equal(parseOpenCodeStats("{}"), null);
  });

  it("accepts drop-in files for further agents only", () => {
    const own = parseDropIn(JSON.stringify({ v: 1, provider: "Codex", usedPercent: 40, window: "week" }), NOW);
    assert.equal(own.id, "codex");
    assert.equal(own.windows[0].usedPercent, 40);
    assert.equal(parseDropIn(JSON.stringify({ v: 1, provider: "x", remainingUsd: 19.5 }), NOW).remainingUsd, 19.5);
    assert.equal(parseDropIn(JSON.stringify({ v: 1, provider: "claude", usedPercent: 1 }), NOW), null);
    assert.equal(parseDropIn(JSON.stringify({ v: 2, provider: "x", usedPercent: 1 }), NOW), null);
    assert.equal(parseDropIn(JSON.stringify({ v: 1, provider: "x", usedPercent: null }), NOW), null);
  });
});

describe("hw-quota calls", () => {
  it("keeps the order Claude, Grok, Antigravity, OpenCode", () => {
    assert.deepEqual(PROVIDERS.map((p) => p.name), ["Claude", "Grok", "Antigravity", "OpenCode"]);
  });

  it("reports a program that is not installed", () => {
    const res = spawnSync("/bin/sh", ["-c", usageScript({ program: "hw-no-such-agent", call: "true" })], {
      env: { PATH: "/usr/bin:/bin", HOME: tmpdir() },
    });
    assert.equal(res.status, MISSING_CODE);
    assert.deepEqual(readResult(provider("grok"), { code: MISSING_CODE, stdout: "" }), { kind: "missing" });
  });

  it("sends Claude one control request and no API key", () => {
    const dir = mkdtempSync(join(tmpdir(), "hw-quota-"));
    try {
      writeFileSync(join(dir, "claude"), '#!/bin/sh\nprintf "%s|" "${ANTHROPIC_API_KEY:-none}"\ncat\n');
      chmodSync(join(dir, "claude"), 0o755);
      const out = execFileSync("/bin/sh", ["-c", usageScript(provider("claude"))], {
        env: { PATH: `${dir}:/usr/bin:/bin`, HOME: dir, ANTHROPIC_API_KEY: "test" },
        encoding: "utf8",
      });
      const [key, request] = out.split("|");
      assert.equal(key, "none");
      assert.equal(request.trim().split("\n").length, 1);
      assert.equal(JSON.parse(request).request.subtype, "get_usage");
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it("recognizes a missing sign-in and never passes program output on", () => {
    const out = readResult(provider("grok"), { code: 1, stdout: "", stderr: "Error: Not signed in. someone@example.com" });
    assert.deepEqual(out, { kind: "signed_out", reason: "Not signed in" });
    const failed = readResult(provider("agy"), { code: 1, stdout: "boom someone@example.com", stderr: "" });
    assert.deepEqual(failed, { kind: "failed", reason: "Could not read usage" });
  });
});

describe("hw-quota state", () => {
  const ok = { kind: "ok", reading: { plan: "Ultra", windows: [{ id: "w", usedPercent: 23 }], spentUsd: null, reason: null, signedOut: false } };

  it("keeps the last value and its time when a check fails", () => {
    const grok = provider("grok");
    const first = mergeOutcome(grok, null, ok, NOW);
    assert.equal(first.measuredAt, NOW);
    assert.equal("signedOut" in first, false);
    const failed = mergeOutcome(grok, first, { kind: "failed", reason: "Could not read usage" }, NOW + HOUR);
    assert.equal(failed.windows[0].usedPercent, 23);
    assert.equal(failed.measuredAt, NOW);
    assert.equal(formatAge(failed, NOW + HOUR), "as of 19:00");
    const never = mergeOutcome(grok, null, { kind: "signed_out", reason: "Not signed in" }, NOW);
    assert.deepEqual([never.windows, never.reason], [[], "Not signed in"]);
  });

  it("drops an agent that is installed nowhere, but not while a machine is away", () => {
    const grok = provider("grok");
    const first = mergeOutcome(grok, null, ok, NOW);
    assert.equal(mergeOutcome(grok, first, { kind: "missing", unreachable: false }, NOW), null);
    assert.equal(mergeOutcome(grok, null, { kind: "missing", unreachable: true }, NOW), null);
    assert.equal(mergeOutcome(grok, first, { kind: "missing", unreachable: true }, NOW).windows[0].usedPercent, 23);
  });

  it("asks every five minutes and ignores a check that never finished", () => {
    const at = (fields) => readSummary({ v: SUMMARY_VERSION, providers: [], ...fields });
    assert.equal(isPollDue(readSummary(null), NOW), true);
    assert.equal(isPollDue(readSummary({ chip: null, at: NOW, providers: [] }), NOW), true);
    assert.equal(isPollDue(at({ at: NOW }), NOW + POLL_MS - 1), false);
    assert.equal(isPollDue(at({ at: NOW }), NOW + POLL_MS), true);
    assert.equal(isPollDue(at({ at: null, busyAt: NOW }), NOW + 1000), false);
    assert.equal(isPollDue(at({ at: null, busyAt: NOW }), NOW + 10 * 60 * 1000), true);
  });

  it("switches agents off and on, with everything on by default", () => {
    assert.deepEqual(hiddenAgents(undefined), []);
    assert.deepEqual(hiddenAgents({ online: { agy: false } }), []);
    const off = toggleAgent({}, "agy");
    assert.deepEqual(hiddenAgents(off), ["agy"]);
    assert.deepEqual(hiddenAgents(toggleAgent(off, "agy")), []);
  });
});

describe("hw-quota wording and forecast", () => {
  const week = 7 * 24 * HOUR;

  it("marks 75 % and 90 % and shows small values honestly", () => {
    assert.deepEqual([0, 74.9, 75, 89.9, 90, null].map(severityOf), ["ok", "ok", "warning", "warning", "critical", "none"]);
    assert.deepEqual([0, 0.5, 19.3, 99.7, 100].map(formatPercent), ["0 %", "<1 %", "19 %", "99 %", "100 %"]);
    assert.equal(formatMoney(12.5, { estimated: true }), "~$12.50");
  });

  it("forecasts only when the limit runs out before the reset", () => {
    const start = NOW - 2 * 24 * HOUR;
    const win = (usedPercent) => ({ usedPercent, resetsAtMs: start + week, windowMs: week });
    assert.equal(emptyAt(win(20), NOW), null);
    assert.equal(emptyAt(win(50), NOW), NOW + 2 * 24 * HOUR);
    assert.equal(emptyAt(win(100), NOW), null);
    // Ganz am Anfang eines Zeitraums keine Schätzung.
    assert.equal(emptyAt({ usedPercent: 10, resetsAtMs: NOW + week - HOUR, windowMs: week }, NOW), null);
    assert.equal(emptyAt({ usedPercent: 50, resetsAtMs: null, windowMs: week }, NOW), null);
  });

  it("words reset times without ambiguous weekdays", () => {
    const reset = (ms) => formatReset({ resetsAtMs: ms }, NOW);
    assert.equal(reset(NOW + 70 * 60 * 1000), "resets in 1 h 10 min");
    assert.equal(reset(NOW + 2 * HOUR), "resets in 2 h");
    assert.equal(reset(NOW + 3 * 24 * HOUR), "resets Fri 19:00");
    assert.equal(formatMoment(NOW + 7 * 24 * HOUR, NOW), "Jan 5, 19:00");
    assert.equal(reset(NOW - HOUR), "reset was due Tue 18:00");
    assert.equal(reset(null), null);
    assert.equal(isExpired({ resetsAtMs: NOW - 1 }, NOW), true);
  });

  it("shows the time of old values and greys them after six hours", () => {
    const p = { measuredAt: NOW, reason: null };
    assert.equal(formatAge(p, NOW + SHOW_AGE_MS - 1), null);
    assert.equal(formatAge(p, NOW + SHOW_AGE_MS), "as of 19:00");
    assert.equal(isStale(p, NOW + STALE_MS - 1), false);
    assert.equal(isStale(p, NOW + STALE_MS), true);
  });
});
