import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  MACHINE_COLORS_KEY,
  MACHINE_PALETTE,
  defaultMachineColor,
  isMachineColorsEnabled,
  normalizeMachineKey,
  resolveMachineColor,
  setMachineColor,
} from "../mods/hw-sidebar/machines.js";
import {
  MACHINE_COLORS_KEY as STATUS_COLORS_KEY,
  MACHINE_PALETTE as STATUS_PALETTE,
  defaultMachineColor as statusDefaultColor,
  isMachineColorsEnabled as statusColorsEnabled,
  resolveMachineColor as statusResolveColor,
} from "../mods/hw-status/model.js";

describe("machine color coding", () => {
  it("keeps hw-sidebar and hw-status machine color palettes and keys aligned", () => {
    assert.equal(STATUS_COLORS_KEY, MACHINE_COLORS_KEY);
    assert.deepEqual(STATUS_PALETTE, MACHINE_PALETTE);
    assert.equal(MACHINE_PALETTE.length >= 6, true);
    for (const entry of MACHINE_PALETTE) {
      assert.match(entry.hex, /^#[0-9a-f]{6}$/i);
    }
  });

  it("assigns stable distinct defaults for local and hashed remote machines without hardcoded names", () => {
    assert.equal(normalizeMachineKey(null), "local");
    assert.equal(normalizeMachineKey(""), "local");
    assert.equal(normalizeMachineKey("remote-a"), "remote-a");

    const local = defaultMachineColor(null);
    const remoteA = defaultMachineColor("remote-a");
    const remoteB = defaultMachineColor("remote-b");
    assert.notEqual(local, remoteA);
    assert.notEqual(local, remoteB);
    assert.equal(defaultMachineColor("remote-a"), statusDefaultColor("remote-a"));
    assert.equal(defaultMachineColor("build-01"), defaultMachineColor("build-01"));
    assert.equal(statusDefaultColor("build-01"), defaultMachineColor("build-01"));
    assert.equal(statusDefaultColor(null), local);
  });

  it("supports custom hex, palette id, and theme token overrides and resets cleanly", () => {
    const custom = setMachineColor({}, "remote-a", "rose");
    assert.equal(resolveMachineColor("remote-a", custom), "#db2777");
    assert.equal(statusResolveColor("remote-a", custom), "#db2777");

    const hexCustom = setMachineColor(custom, null, "#123456");
    assert.equal(resolveMachineColor(null, hexCustom), "#123456");
    assert.equal(statusResolveColor(null, hexCustom), "#123456");

    const themeCustom = setMachineColor({}, "remote-b", "ansi6");
    assert.equal(
      resolveMachineColor("remote-b", themeCustom, { themeColors: { ansi6: "#0099aa" } }),
      "#0099aa",
    );

    const reset = setMachineColor(hexCustom, "local", null);
    assert.equal(reset.local, undefined);
    assert.equal(resolveMachineColor(null, reset), defaultMachineColor("local"));
  });

  it("neutralizes machine colors when layout option machine_colors is off", () => {
    assert.equal(isMachineColorsEnabled({}), true);
    assert.equal(isMachineColorsEnabled({ machine_colors: true }), true);
    assert.equal(isMachineColorsEnabled({ machine_colors: false }), false);
    assert.equal(statusColorsEnabled({ machine_colors: false }), false);

    assert.equal(resolveMachineColor("remote-a", {}, { enabled: false }), null);
    assert.equal(statusResolveColor("remote-a", {}, { enabled: false }), null);
  });
});
