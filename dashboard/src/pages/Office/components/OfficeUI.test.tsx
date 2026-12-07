import { describe, expect, it, vi } from "vitest";
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type {
  OfficeRuleProjection,
  OfficeRuleSpec,
} from "../../../api/types/officeRules";
import RuleCard from "./RuleCard";
import RuleBody from "./RuleBody";
import ProjectionTable from "./ProjectionTable";
import RuleTree, { type TreeNode } from "./RuleTree";
import StatusChip from "./StatusChip";

const rule: OfficeRuleSpec = {
  rule_id: "rule-1",
  scope: "office",
  scope_key: "",
  title: "交付纪律",
  content: "先说结论。\n\n第二段说明了为什么这样做，第三段给出边界。",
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

const longDetail =
  "target content sha dedede 与 rule sha c9f3b3 不匹配（目标文件被手工改过）";

const conflictProjection: OfficeRuleProjection = {
  rule_id: "rule-1",
  target_kind: "project_agents_md",
  target_id: "atlas-core",
  target_path: "projects/atlas-core/AGENTS.md",
  content_sha: "c".repeat(64),
  state: "conflict",
  detail: longDetail,
  updated_at: 4,
};

describe("office status marker", () => {
  it("shows exactly one status marker on a card, with an icon and a text", () => {
    const { container } = render(<RuleCard rule={rule} projections={[]} />);
    const markers = container.querySelectorAll("[data-status]");
    // one marker — the review status and the projection state are not
    // expressed twice any more
    expect(markers.length).toBe(1);
    const marker = markers[0];
    expect(marker.querySelector("svg")).not.toBeNull();
    expect(marker.textContent?.trim()).toBe("已批准");
  });

  it("lets the projection state take over once the rule passed the review", () => {
    const { container } = render(
      <RuleCard rule={rule} projections={[conflictProjection]} />,
    );
    const markers = container.querySelectorAll("[data-status]");
    // one card level marker + one per projection row
    expect(markers.length).toBe(2);
    expect(container.querySelector("[data-status]")?.textContent).toContain(
      "落点被改过",
    );
  });

  it("renders the label of a projection state, not only a colour", () => {
    render(<StatusChip kind="projection" state="applied" t={(_, fb) => fb} />);
    expect(screen.getByText("已投影生效")).toBeInTheDocument();
  });
});

describe("office rule body", () => {
  it("collapses to the first paragraph and expands to the full text", async () => {
    const user = userEvent.setup();
    render(
      <RuleBody
        content={rule.content}
        expandLabel="展开全文"
        collapseLabel="收起正文"
      />,
    );
    expect(screen.getByText("先说结论。")).toBeInTheDocument();
    expect(
      screen.queryByText(/第二段说明了为什么这样做/),
    ).not.toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: "展开全文" }));
    expect(screen.getByText(/第二段说明了为什么这样做/)).toBeInTheDocument();
  });

  it("renders a short rule without an expand affordance", () => {
    render(
      <RuleBody
        content="只有一段。"
        expandLabel="展开全文"
        collapseLabel="收起正文"
      />,
    );
    expect(screen.getByText("只有一段。")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "展开全文" })).toBeNull();
  });
});

describe("office projection table", () => {
  it("keeps the whole reason readable and offers an expand affordance", async () => {
    const user = userEvent.setup();
    render(
      <ProjectionTable projections={[conflictProjection]} t={(_, fb) => fb} />,
    );
    // the full sentence is in the document — not an ellipsis of it
    expect(screen.getByText(longDetail)).toBeInTheDocument();
    const toggle = screen.getByRole("button", { name: "展开原因" });
    await user.click(toggle);
    expect(
      screen.getByRole("button", { name: "收起原因" }),
    ).toBeInTheDocument();
  });
});

describe("office rule tree", () => {
  const nodes: TreeNode[] = [
    {
      id: "root",
      name: "octop",
      kind: "root",
      children: [
        { id: "file", name: "AGENTS.md", kind: "file" },
        { id: "rule", name: "交付纪律", kind: "rule", tone: "warn" },
      ],
    },
  ];

  it("renders one label per node and reports the selection", async () => {
    const user = userEvent.setup();
    const onSelect = vi.fn();
    render(<RuleTree nodes={nodes} selectedId="root" onSelect={onSelect} />);
    expect(
      screen.getByRole("button", { name: /AGENTS\.md/ }),
    ).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: /交付纪律/ }));
    expect(onSelect).toHaveBeenCalledWith("rule");
  });
});
