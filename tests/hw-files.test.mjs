import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  buildListDirCommand,
  classifyFileKind,
  filterEntries,
  openInViewerPayload,
  parentDirectory,
  parseListDirOutput,
  resolveBrowseTarget,
} from "../mods/hw-files/model.js";

describe("hw-files classification and listing", () => {
  it("classifies images, pdfs, markdown, binaries, and code files", () => {
    assert.equal(classifyFileKind("logo.PNG"), "image");
    assert.equal(classifyFileKind("diagram.svg"), "image");
    assert.equal(classifyFileKind("manual.pdf"), "pdf");
    assert.equal(classifyFileKind("README.md"), "markdown");
    assert.equal(classifyFileKind("archive.tar.gz"), "binary");
    assert.equal(classifyFileKind("main.js"), "code");
  });

  it("parses directory listings sorted dirs-first and flags truncation", () => {
    const parsed = parseListDirOutput(
      [
        "file\tzebra.md\t/repo/zebra.md",
        "dir\tsrc\t/repo/src",
        "file\tpic.png\t/repo/pic.png",
        "__TRUNCATED__",
      ].join("\n"),
    );
    assert.equal(parsed.truncated, true);
    assert.deepEqual(
      parsed.entries.map((e) => ({ kind: e.kind, name: e.name, fileKind: e.fileKind })),
      [
        { kind: "dir", name: "src", fileKind: null },
        { kind: "file", name: "pic.png", fileKind: "image" },
        { kind: "file", name: "zebra.md", fileKind: "markdown" },
      ],
    );
    assert.equal(filterEntries(parsed.entries, "PIC").length, 1);
    assert.equal(parentDirectory("/repo/src"), "/repo");
    assert.equal(parentDirectory("/"), null);
    assert.equal(buildListDirCommand("/repo").command, "sh");
  });

  it("resolves browse target and builds viewer payloads", () => {
    const target = resolveBrowseTarget({
      spaces: [{ id: "s1", active: true, folder: "/repo", machine: "remote-b" }],
      panes: [{ pane: "p1", focused: true, cwd: "/repo/sub" }],
      focused: { space: "s1", pane: "p1" },
    });
    assert.deepEqual(target, { cwd: "/repo/sub", machine: "remote-b" });

    const payload = openInViewerPayload({
      path: "/repo/docs/guide.pdf",
      machine: "remote-b",
      keep: true,
      nonce: 42,
    });
    assert.deepEqual(payload, {
      kind: "pdf",
      target: "/repo/docs/guide.pdf",
      machine: "remote-b",
      keep: true,
      line: null,
      nonce: 42,
    });
  });

  it("collapses the double slash from listing the root directory", () => {
    const { entries } = parseListDirOutput("dir\ttmp\t//tmp\n");
    assert.equal(entries[0].path, "/tmp");
    assert.equal(openInViewerPayload({ path: "//tmp/a.png" }).target, "/tmp/a.png");
  });
});
