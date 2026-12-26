import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  cursorIndividualUnreported,
  parseAgyUsageJson,
  parseClaudeStatuslineCache,
  parseDropInQuota,
  parseGrokUsageJson,
  parseOpenCodeStatsJson,
} from "../mods/hw-quota/collectors.js";
import {
  CRITICAL_PERCENT,
  RESET_CONFIRM_MS,
  STALE_DIM_MS,
  WARNING_PERCENT,
  applyResetHysteresis,
  classifyReadingState,
  formatMoney,
  parseQuotaConfig,
  selectStatusBarChip,
  severityForWindow,
  toggleProviderOnline,
} from "../mods/hw-quota/model.js";

describe("hw-quota model, thresholds, and hysteresis", () => {
  it("never reports 0% for missing values, marks estimates with ~$, and detects stale readings", () => {
    const now = Date.now();
    assert.equal(classifyReadingState(null, now), "unreported");
    assert.equal(classifyReadingState({ usedPercent: null, state: "unreported" }, now), "unreported");
    assert.equal(classifyReadingState({ usedPercent: 50, measuredAt: now - STALE_DIM_MS - 1 }, now), "stale");
    assert.equal(formatMoney(12.5, { estimated: true }), "~$12.50");
    assert.equal(formatMoney(12.5, { estimated: false }), "$12.50");

    assert.equal(severityForWindow({ usedPercent: WARNING_PERCENT }), "warning");
    assert.equal(severityForWindow({ usedPercent: CRITICAL_PERCENT }), "critical");
    assert.equal(severityForWindow({ usedPercent: 40, projectedPercent: 115 }), "warning");
  });

  it("applies reset hysteresis and selects the most critical status bar chip", () => {
    const t0 = 1_000_000;
    const prev = { usedPercent: 80 };
    const dropEarly = applyResetHysteresis(prev, { usedPercent: 10 }, t0);
    assert.equal(dropEarly.usedPercent, 80);
    assert.ok(dropEarly.pendingReset);

    const dropConfirmed = applyResetHysteresis(dropEarly, { usedPercent: 10 }, t0 + RESET_CONFIRM_MS + 1);
    assert.equal(dropConfirmed.usedPercent, 10);

    const chip = selectStatusBarChip([
      { provider: "claude", shortLabel: "claude", usedPercent: 30, state: "fresh" },
      { provider: "agy", shortLabel: "agy", usedPercent: 82, state: "fresh" },
      { provider: "cursor", shortLabel: "cursor", usedPercent: null, state: "unreported" },
    ]);
    assert.equal(chip?.provider, "agy");
    assert.equal(chip?.severity, "warning");
    assert.equal(chip?.text, "agy 82%");

    const cfg = toggleProviderOnline(parseQuotaConfig({}), "agy");
    assert.equal(cfg.online.agy, true);
    assert.equal(cfg.online.claude, false);
  });
});

describe("hw-quota safe official collectors", () => {
  it("parses Claude statusline cache, agy usage, grok usage, opencode stats, cursor, and drop-in JSON", () => {
    const claude = parseClaudeStatuslineCache({
      rate_limits: { seven_day: { used_percentage: 64 } },
      cost: { total_cost_usd: 4.2 },
    });
    assert.equal(claude.usedPercent, 64);
    assert.equal(claude.spentUsd, 4.2);

    const agy = parseAgyUsageJson({
      command: { data: { groups: [{ id: "gemini", buckets: [{ window: "weekly", remaining_fraction: 0.25 }] }] } },
    });
    assert.equal(agy.usedPercent, 75);

    const grok = parseGrokUsageJson({ period: "weekly", usedPercent: 42.5 });
    assert.equal(grok.usedPercent, 42.5);

    const oc = parseOpenCodeStatsJson({ totalCost: 3.14 });
    assert.equal(oc.usedPercent, null);
    assert.equal(oc.spentUsd, 3.14);

    assert.equal(cursorIndividualUnreported().state, "unreported");

    const dropin = parseDropInQuota({ v: 1, provider: "custom", remainingUsd: 19.5, estimated: true });
    assert.equal(dropin?.remainingUsd, 19.5);
    assert.equal(dropin?.estimated, true);
    assert.equal(parseDropInQuota({ v: 2, provider: "bad" }), null);
  });
});
