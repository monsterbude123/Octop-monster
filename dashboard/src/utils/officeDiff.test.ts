import { describe, expect, it } from "vitest";
import {
  buildUnifiedDiff,
  extractOfficeRuleBlock,
  officeMarkerId,
} from "./officeDiff";

describe("buildUnifiedDiff", () => {
  it("marks removed and added lines", () => {
    const diff = buildUnifiedDiff("a\nb\nc", "a\nx\nc");
    expect(diff).toContain("@@");
    expect(diff).toContain("-b");
    expect(diff).toContain("+x");
    expect(diff).toContain(" a");
  });

  it("returns an empty diff for identical texts", () => {
    expect(buildUnifiedDiff("same\ntext", "same\ntext")).toBe("");
  });

  it("keeps unchanged lines as context", () => {
    const diff = buildUnifiedDiff("head\nold\ntail", "head\nnew\ntail");
    const context = diff
      .split("\n")
      .filter((line) => line.startsWith(" ") && line !== "---" && line !== "+++");
    expect(context.length).toBeGreaterThanOrEqual(2);
  });
});

describe("extractOfficeRuleBlock", () => {
  const sha = "a".repeat(64);
  const text = [
    "# 项目规则",
    "",
    `<!-- octop:workspace-rules:ws-1 sha=${sha} rule=rule-1 -->`,
    "工作区规则正文",
    "<!-- /octop:workspace-rules:ws-1 rule=rule-1 -->",
  ].join("\n");

  it("finds the marked block of a rule", () => {
    const block = extractOfficeRuleBlock(
      text,
      "workspace",
      "ws-1",
      "rule-1",
    );
    expect(block?.sha).toBe(sha);
    expect(block?.body).toContain("工作区规则正文");
  });

  it("ignores a block of another rule", () => {
    expect(
      extractOfficeRuleBlock(text, "workspace", "ws-1", "rule-2"),
    ).toBeNull();
  });

  it("builds the marker id of the office scope", () => {
    expect(officeMarkerId("office", "")).toBe("office-rules:office");
    expect(officeMarkerId("workspace", "ws-1")).toBe("workspace-rules:ws-1");
  });
});
