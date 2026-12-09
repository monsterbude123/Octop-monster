import { describe, expect, it } from "vitest";
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { OfficeRuleProjection, OfficeRuleSpec } from "../../../api/types/officeRules";
import RuleCard from "./RuleCard";

const rule: OfficeRuleSpec = {
  rule_id: "rule-1",
  scope: "office",
  scope_key: "",
  title: "全局行为规范",
  content: "先说结论，再给依据。",
  content_sha: "b".repeat(64),
  status: "approved",
  version: 3,
  author_id: "alice",
  reviewer_id: "bob",
  review_note: null,
  created_at: 1,
  updated_at: 2,
  reviewed_at: 3,
};

const failedProjection: OfficeRuleProjection = {
  rule_id: "rule-1",
  target_kind: "runner_global",
  target_id: "mcode",
  target_path: "~/.minimax/AGENTS.md",
  content_sha: "c".repeat(64),
  state: "failed",
  detail: "ssh config missing",
  updated_at: 4,
};

describe("RuleCard", () => {
  /** 展开折叠的「元数据与落点」区。 */
  async function openMeta() {
    await userEvent.click(
      screen.getByRole("button", { name: /元数据与落点/ }),
    );
  }

  it("shows the source layer, the source file and the projection state", async () => {
    render(<RuleCard rule={rule} projections={[failedProjection]} />);
    await openMeta();

    // 来源层 = 办公区级
    expect(screen.getAllByText("办公区级").length).toBeGreaterThan(0);
    // 来源文件 = 投影落点
    expect(screen.getAllByText("~/.minimax/AGENTS.md").length).toBeGreaterThan(0);
    // 投影状态 = 已批准但投影失败
    expect(screen.getAllByText("已批准但投影失败").length).toBeGreaterThan(0);
    expect(screen.getByText("ssh config missing")).toBeInTheDocument();
  });

  it("shows the rule text and the review status", async () => {
    render(<RuleCard rule={rule} projections={[]} />);
    expect(screen.getByText("全局行为规范")).toBeInTheDocument();
    expect(screen.getByText("先说结论，再给依据。")).toBeInTheDocument();
    expect(screen.getAllByText("已批准").length).toBeGreaterThan(0);
    await openMeta();
    expect(screen.getByText("尚未投影到任何落点")).toBeInTheDocument();
  });

  it("puts the content first and folds the identifiers away", async () => {
    const { container } = render(
      <RuleCard rule={rule} projections={[failedProjection]} />,
    );
    // 内容本体在元数据之前 —— 读者点开一条规则是为了读它
    const content = container.querySelector("[class*=ruleBody]");
    const meta = container.querySelector("[class*=ruleMeta]");
    expect(content).not.toBeNull();
    expect(meta).not.toBeNull();
    expect(
      content!.compareDocumentPosition(meta!) &
        Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy();

    // 内部标识与落点表默认收起
    expect(screen.queryByText("ssh config missing")).toBeNull();
    await openMeta();
    expect(screen.getByText("ssh config missing")).toBeInTheDocument();
  });

  it("marks an applied projection as effective", async () => {
    render(
      <RuleCard
        rule={rule}
        projections={[{ ...failedProjection, state: "applied", detail: null }]}
      />,
    );
    await openMeta();
    expect(screen.getAllByText("已投影生效").length).toBeGreaterThan(0);
  });
});
