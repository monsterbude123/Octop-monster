import { beforeEach, describe, expect, it, vi } from "vitest";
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
import { ActionMenu, PanelList } from "./PanelShell";
import { approveLabel, canSyncToAll, syncRuleToAllBots } from "./approval";
import {
  applicableRulesForAgent,
  matchTree,
  ruleIdsUnder,
  rulesForNode,
  scopeKeyUnder,
  workspaceRulesUnder,
} from "./officeTree";
import type { OctopAgent } from "../../../context/AgentContext";
import { officeRulesApi } from "../../../api/modules/officeRules";
import { message } from "@/utils/antdMessage";
import zh from "../../../locales/zh.json";
import en from "../../../locales/en.json";

// the api and the reporting are the only two owners of the sync — they are
// mocked so the test can say what the reader was told
vi.mock("../../../api/modules/officeRules", () => ({
  officeRulesApi: {
    submit: vi.fn(),
    approve: vi.fn(),
    reject: vi.fn(),
  },
}));

vi.mock("@/utils/antdMessage", () => ({
  message: {
    success: vi.fn(),
    error: vi.fn(),
    warning: vi.fn(),
  },
}));

const mocked = vi.mocked(officeRulesApi);

/** The words of the office pages — with the counters filled in. */
const t = (_key: string, fallback: string, options?: Record<string, unknown>) =>
  fallback.replace(/\{\{(\w+)\}\}/g, (match, name) =>
    options && name in options ? String(options[name]) : match,
  );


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

describe("office tree and panel", () => {
  const tree: TreeNode[] = [
    {
      id: "root",
      name: "办公区",
      kind: "root",
      meta: "运行中",
      children: [
        {
          id: "group:rules",
          name: "规则",
          kind: "dir",
          meta: "2 条",
          children: [
            { id: "rule:1", name: "交付纪律", kind: "rule", meta: "v3" },
            { id: "rule:2", name: "安全边界", kind: "rule", meta: "v1" },
          ],
        },
      ],
    },
  ];

  it("folds a subtree on the toggle and unfolds it again", async () => {
    render(<RuleTree nodes={tree} selectedId={null} onSelect={() => {}} />);
    expect(screen.getByText("交付纪律")).toBeTruthy();

    const toggles = screen
      .getAllByRole("button")
      .filter((button) => button.hasAttribute("aria-expanded"));
    // the root and the group both have children — two fold toggles
    expect(toggles.length).toBe(2);
    expect(toggles[0].getAttribute("aria-expanded")).toBe("true");

    await userEvent.click(toggles[1]);

    expect(screen.queryByText("交付纪律")).toBeNull();
    expect(screen.getByText("规则")).toBeTruthy();
    expect(
      screen
        .getAllByRole("button")
        .filter((button) => button.hasAttribute("aria-expanded"))[1]
        .getAttribute("aria-expanded"),
    ).toBe("false");

    await userEvent.click(
      screen
        .getAllByRole("button")
        .filter((button) => button.hasAttribute("aria-expanded"))[1],
    );
    expect(screen.getByText("交付纪律")).toBeTruthy();
  });

  it("lists a folder's content, one row per thing", async () => {
    const onSelect = vi.fn();
    render(
      <PanelList
        items={[
          { id: "rule:1", name: "交付纪律", meta: "v3" },
          { id: "rule:2", name: "安全边界", meta: "v1" },
        ]}
        onSelect={onSelect}
      />,
    );
    expect(screen.getAllByRole("button").length).toBe(2);
    await userEvent.click(screen.getByText("安全边界"));
    expect(onSelect).toHaveBeenCalledWith("rule:2");
  });
});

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

  it("lets the projection state take over once the rule passed the review", async () => {
    const user = userEvent.setup();
    const { container } = render(
      <RuleCard rule={rule} projections={[conflictProjection]} />,
    );
    // the projection rows live in the folded detail — open it first
    await user.click(screen.getByRole("button", { name: /元数据与落点/ }));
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
  it("shows the whole text right away and folds it back on demand", async () => {
    const user = userEvent.setup();
    render(
      <RuleBody
        content={rule.content}
        expandLabel="展开全文"
        collapseLabel="收起正文"
      />,
    );
    // the reader clicked in order to read it — no "展开全文" step in between
    expect(screen.getByText("先说结论。")).toBeInTheDocument();
    expect(screen.getByText(/第二段说明了为什么这样做/)).toBeInTheDocument();

    // the fold stays: a long text can be collapsed back to its first paragraph
    await user.click(screen.getByRole("button", { name: "收起正文" }));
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
    expect(screen.queryByRole("button", { name: "收起正文" })).toBeNull();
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

describe("office tree views", () => {
  const tree: TreeNode[] = [
    {
      id: "root",
      name: "办公区",
      kind: "root",
      children: [
        {
          id: "group:rules",
          name: "规则",
          kind: "dir",
          children: [
            { id: "rule:1", name: "交付纪律", kind: "rule", meta: "v3" },
          ],
        },
      ],
    },
  ];

  it("switches between the drawn tree and the list of rows", async () => {
    const user = userEvent.setup();
    const { rerender } = render(
      <RuleTree
        nodes={tree}
        selectedId={null}
        onSelect={() => {}}
        view="tree"
      />,
    );
    expect(screen.getByText("交付纪律")).toBeTruthy();

    rerender(
      <RuleTree
        nodes={tree}
        selectedId={null}
        onSelect={() => {}}
        view="list"
      />,
    );
    // the list reads as rows — the canvas is not there any more
    expect(document.querySelector('canvas[class*="treeCanvas"]')).toBeNull();
    expect(screen.getByText("交付纪律")).toBeTruthy();
    void user;
  });

  it("folds everything and opens everything again", async () => {
    const user = userEvent.setup();
    const { rerender } = render(
      <RuleTree
        nodes={tree}
        selectedId={null}
        onSelect={() => {}}
        foldCommand={{ action: "collapse", seq: 1 }}
      />,
    );
    expect(screen.queryByText("交付纪律")).toBeNull();

    rerender(
      <RuleTree
        nodes={tree}
        selectedId={null}
        onSelect={() => {}}
        foldCommand={{ action: "expand", seq: 2 }}
      />,
    );
    expect(screen.getByText("交付纪律")).toBeTruthy();
    void user;
  });
});

describe("office tree — the reader opens the tree", () => {
  const tree: TreeNode[] = [
    {
      id: "root",
      name: "办公区",
      kind: "root",
      children: [
        {
          id: "group:rules",
          name: "规则",
          kind: "dir",
          children: [
            { id: "rule:1", name: "交付纪律", kind: "rule", meta: "v3" },
          ],
        },
      ],
    },
  ];

  it("opens a folder when the reader clicks its name, not only its chevron", async () => {
    const user = userEvent.setup();
    const onSelect = vi.fn();
    render(<RuleTree nodes={tree} selectedId={null} onSelect={onSelect} />);
    expect(screen.getByText("交付纪律")).toBeTruthy();

    await user.click(screen.getByRole("button", { name: /规则/ }));

    // the label selects the node ...
    expect(onSelect).toHaveBeenCalledWith("group:rules");
    // ... and it opens the folder
    expect(screen.queryByText("交付纪律")).toBeNull();

    // and the second click opens it again — the folder is not a one-way door
    await user.click(screen.getByRole("button", { name: /规则/ }));
    expect(screen.getByText("交付纪律")).toBeTruthy();
  });

  it("reveals the branch of a node that got selected", () => {
    const { rerender } = render(
      <RuleTree
        nodes={tree}
        selectedId={null}
        onSelect={() => {}}
        foldCommand={{ action: "collapse", seq: 1 }}
      />,
    );
    expect(screen.queryByText("交付纪律")).toBeNull();

    rerender(
      <RuleTree
        nodes={tree}
        selectedId="rule:1"
        onSelect={() => {}}
        foldCommand={{ action: "collapse", seq: 1 }}
      />,
    );
    // the selected node is inside a folded branch — the branch opens
    expect(screen.getByText("交付纪律")).toBeTruthy();
  });

  it("indents a child under its parent instead of pushing it to the far edge", () => {
    render(<RuleTree nodes={tree} selectedId={null} onSelect={() => {}} />);
    const parent = screen.getByRole("button", { name: /办公区/ });
    const child = screen.getByRole("button", { name: /规则/ });
    const parentLeft = parseFloat((parent as HTMLElement).style.left);
    const childLeft = parseFloat((child as HTMLElement).style.left);
    // one level = one indent, not one column of the pane
    expect(childLeft - parentLeft).toBe(18);
  });

  it("scrolls the selected node into the view", () => {
    const scrollIntoView = vi.fn();
    const proto = Element.prototype as unknown as {
      scrollIntoView?: (options?: unknown) => void;
    };
    const original = proto.scrollIntoView;
    proto.scrollIntoView = scrollIntoView;
    try {
      render(<RuleTree nodes={tree} selectedId="rule:1" onSelect={() => {}} />);
      // the tree has to show which node the panel is about
      expect(scrollIntoView).toHaveBeenCalled();
    } finally {
      proto.scrollIntoView = original;
    }
  });
});

describe("office search — one computation", () => {
  const tree: TreeNode[] = [
    {
      id: "root",
      name: "办公区",
      kind: "root",
      children: [
        {
          id: "group:rules",
          name: "规则",
          kind: "dir",
          children: [
            { id: "rule:1", name: "交付纪律", kind: "rule" },
            { id: "rule:2", name: "安全边界", kind: "rule" },
          ],
        },
        { id: "bot:1", name: "worker", kind: "bot" },
      ],
    },
  ];

  it("cuts the tree down to the hit and the path that leads to it", () => {
    const search = matchTree(tree, "安全");
    expect(search.matched.size).toBe(1);
    expect(search.matched.has("rule:2")).toBe(true);
    // the path to the hit stays — a hit that is not on the screen is no hit
    expect(search.ancestors.has("group:rules")).toBe(true);
    expect(search.filtered[0].children?.map((child) => child.id)).toEqual([
      "group:rules",
    ]);
    // the counter reads the same result: the hit and the three rows above it
    expect(search.visible).toBe(3);
  });

  it("keeps the selected node visible while the reader searches", () => {
    const search = matchTree(tree, "安全", new Set(["bot:1"]));
    expect(
      search.filtered[0].children?.map((child) => child.id).sort(),
    ).toEqual(["bot:1", "group:rules"]);
  });

  it("leaves the tree alone when nothing is searched for", () => {
    const search = matchTree(tree, "");
    expect(search.visible).toBe(5);
    expect(search.matched.size).toBe(0);
  });
});

describe("office rules — one owner", () => {
  const agent = {
    agent_id: "bot-1",
    name: "worker",
    config: { backend: { root_dir: "/workspace/alpha" } },
  } as unknown as OctopAgent;

  const rules: OfficeRuleSpec[] = [
    { ...rule, rule_id: "r-office", scope: "office", scope_key: "" },
    { ...rule, rule_id: "r-bot", scope: "agent", scope_key: "bot-1" },
    { ...rule, rule_id: "r-other-bot", scope: "agent", scope_key: "bot-2" },
    {
      ...rule,
      rule_id: "r-ws",
      scope: "workspace",
      scope_key: "/workspace/alpha/team",
    },
    {
      ...rule,
      rule_id: "r-ws-elsewhere",
      scope: "workspace",
      scope_key: "/workspace/beta",
    },
  ];

  it("counts a workspace rule by the directory it lives in, not by equality", () => {
    expect(scopeKeyUnder("/workspace/alpha/team", "/workspace/alpha")).toBe(true);
    expect(scopeKeyUnder("/workspace/alpha", "/workspace/alpha")).toBe(true);
    expect(scopeKeyUnder("/workspace/beta", "/workspace/alpha")).toBe(false);
    // the root holds everything below it
    expect(scopeKeyUnder("/workspace/alpha/team", "/")).toBe(true);
  });

  it("gives the bot the office level, its own level and the levels under its root", () => {
    expect(applicableRulesForAgent(agent, rules).map((r) => r.rule_id)).toEqual([
      "r-office",
      "r-bot",
      "r-ws",
    ]);
  });

  it("answers the same on the office page and on the bot page", () => {
    const node: TreeNode = { id: "bot:bot-1", name: "worker", kind: "bot" };
    expect(rulesForNode(node, rules, [agent]).map((r) => r.rule_id)).toEqual(
      applicableRulesForAgent(agent, rules).map((r) => r.rule_id),
    );
  });

  it("finds the workspace rules under the directory of the workspace", () => {
    expect(
      workspaceRulesUnder("/workspace/alpha", rules).map((r) => r.rule_id),
    ).toEqual(["r-ws"]);
  });
});

describe("office review wording", () => {
  it("says what the button really does", () => {
    const t = (_key: string, fallback: string) => fallback;
    expect(approveLabel("pending", t)).toBe("批准");
    // an approved rule is not approved again — it is projected again
    expect(approveLabel("approved", t)).toBe("重新投影");
  });
});

describe("office approval scope", () => {
  it("collects the rules under the selected node", () => {
    const tree: TreeNode[] = [
      {
        id: "root",
        name: "办公区",
        kind: "root",
        children: [
          {
            id: "group:rules",
            name: "规则",
            kind: "dir",
            children: [
              { id: "rule:1", name: "交付纪律", kind: "rule" },
              { id: "rule:2", name: "安全边界", kind: "rule" },
            ],
          },
          { id: "bot:1", name: "worker", kind: "bot" },
        ],
      },
    ];
    expect(ruleIdsUnder(tree[0])).toEqual(["1", "2"]);
    expect(ruleIdsUnder(tree[0].children![0])).toEqual(["1", "2"]);
    expect(ruleIdsUnder(tree[0].children![1])).toEqual([]);
    expect(ruleIdsUnder(null)).toEqual([]);
  });
});
describe("office rule card — the text is edited in place", () => {
  it("puts the editor where the text is read — a textarea, three actions, no dialog", async () => {
    const onSave = vi.fn();
    const onSaveAndSync = vi.fn();
    const onCancel = vi.fn();
    const { container } = render(
      <RuleCard
        rule={rule}
        projections={[]}
        editor={{
          value: "改过的正文",
          onChange: () => {},
          onSave,
          onSaveAndSync,
          onCancel,
        }}
      />,
    );

    const textarea = container.querySelector("textarea");
    expect(textarea).not.toBeNull();
    expect((textarea as HTMLTextAreaElement).value).toBe("改过的正文");

    // the three actions of the editor sit in the body of the card
    const labels = screen
      .getAllByRole("button")
      .map((button) => (button.textContent ?? "").replace(/\s+/g, ""));
    expect(labels).toContain("保存为草稿");
    expect(labels).toContain("保存并同步到所有bot");
    expect(labels).toContain("取消");

    // the text is edited where it is read — no dialog on top of the page
    expect(document.querySelector(".ant-modal")).toBeNull();
    expect(document.querySelector('[role="dialog"]')).toBeNull();

    await userEvent.click(screen.getByRole("button", { name: "保存为草稿" }));
    expect(onSave).toHaveBeenCalled();
  });

  it("promises bots in the editor of an office rule", () => {
    render(
      <RuleCard
        rule={rule}
        projections={[]}
        editor={{
          value: "改过的正文",
          onChange: () => {},
          onSave: () => {},
          onSaveAndSync: () => {},
          onCancel: () => {},
        }}
      />,
    );
    const labels = screen
      .getAllByRole("button")
      .map((button) => (button.textContent ?? "").replace(/\s+/g, ""));
    // an office rule really does land in every bot
    expect(labels).toContain("保存并同步到所有bot");
  });

  it("promises landings, not bots, in the editor of a workspace rule", () => {
    render(
      <RuleCard
        rule={{ ...rule, scope: "workspace", scope_key: "/workspace/alpha" }}
        projections={[]}
        editor={{
          value: "改过的正文",
          onChange: () => {},
          onSave: () => {},
          onSaveAndSync: () => {},
          onCancel: () => {},
        }}
      />,
    );
    const labels = screen
      .getAllByRole("button")
      .map((button) => (button.textContent ?? "").replace(/\s+/g, ""));
    // a workspace rule lands in files — the button must not promise bots
    expect(labels).toContain("保存并同步到所有落点");
    expect(labels).not.toContain("保存并同步到所有bot");
  });

  it("shows the text instead of an editor when no editor is handed over", () => {
    const { container } = render(<RuleCard rule={rule} projections={[]} />);
    // no editor — the reader gets the text, not an empty text area
    expect(container.querySelector("textarea")).toBeNull();
    expect(screen.getByText("先说结论。")).toBeInTheDocument();
  });
});

describe("office action menu — the secondary action is a button", () => {
  it("shows the secondary action next to the primary one", async () => {
    const onSecondary = vi.fn();
    render(
      <ActionMenu
        primary={{ label: "编辑内容", onClick: () => {} }}
        secondary={{ label: "同步到所有 bot", onClick: onSecondary }}
      />,
    );

    const secondary = screen.getByRole("button", { name: "同步到所有 bot" });
    expect(secondary).toBeInTheDocument();
    await userEvent.click(secondary);
    expect(onSecondary).toHaveBeenCalled();
  });

  it("shows no secondary action when there is none", () => {
    render(<ActionMenu primary={{ label: "编辑内容", onClick: () => {} }} />);
    expect(screen.queryByRole("button", { name: "同步到所有 bot" })).toBeNull();
    expect(screen.getAllByRole("button").length).toBe(1);
  });
});

describe("office sync — the report says what happened", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("lets a draft, a pending and an approved rule be synced", () => {
    expect(canSyncToAll("draft")).toBe(true);
    expect(canSyncToAll("pending")).toBe(true);
    expect(canSyncToAll("approved")).toBe(true);
    // a projected or a rejected rule must not be pushed again
    expect(canSyncToAll("projected")).toBe(false);
    expect(canSyncToAll("rejected")).toBe(false);
  });

  it("submits a draft before it approves it", async () => {
    mocked.submit.mockResolvedValue({ ...rule, status: "pending" });
    mocked.approve.mockResolvedValue({ rule, projections: [] });

    await syncRuleToAllBots({ ...rule, status: "draft" }, t);

    expect(mocked.submit).toHaveBeenCalledWith("rule-1");
    expect(mocked.approve).toHaveBeenCalledWith("rule-1");
    // the draft goes through the review queue first
    expect(mocked.submit.mock.invocationCallOrder[0]).toBeLessThan(
      mocked.approve.mock.invocationCallOrder[0],
    );
  });

  it("counts the bots by the workspace landings that took the text", async () => {
    mocked.approve.mockResolvedValue({
      rule,
      projections: [
        {
          target_kind: "agent_workspace",
          target_id: "bot-1",
          target_path: "projects/alpha/AGENTS.md",
          state: "applied",
          detail: null,
          content_sha: "a",
        },
        {
          target_kind: "agent_workspace",
          target_id: "bot-2",
          target_path: "projects/beta/AGENTS.md",
          state: "applied",
          detail: null,
          content_sha: "a",
        },
        {
          target_kind: "runner_global",
          target_id: "mcode",
          target_path: "~/.minimax/AGENTS.md",
          state: "applied",
          detail: null,
          content_sha: "a",
        },
      ],
    });

    await syncRuleToAllBots({ ...rule, status: "approved" }, t);

    // two bots got the text, three landings took it
    expect(vi.mocked(message.success)).toHaveBeenCalledWith(
      "同步到 2 个 bot，3/3 个落点生效",
    );
    expect(vi.mocked(message.warning)).not.toHaveBeenCalled();
  });

  it("warns instead of reporting success when a landing failed", async () => {
    mocked.approve.mockResolvedValue({
      rule,
      projections: [
        {
          target_kind: "agent_workspace",
          target_id: "bot-1",
          target_path: "projects/alpha/AGENTS.md",
          state: "applied",
          detail: null,
          content_sha: "a",
        },
        {
          target_kind: "agent_workspace",
          target_id: "bot-2",
          target_path: "projects/beta/AGENTS.md",
          state: "failed",
          detail: "cannot write target",
          content_sha: "a",
        },
      ],
    });

    await syncRuleToAllBots({ ...rule, status: "approved" }, t);

    // the bot that failed did not get the text — it is not counted
    expect(vi.mocked(message.warning)).toHaveBeenCalledWith(
      "同步到 1 个 bot，但只有 1/2 个落点生效",
    );
    expect(vi.mocked(message.success)).not.toHaveBeenCalled();
  });

  it("does not sync a rule that may not be synced", async () => {
    await syncRuleToAllBots({ ...rule, status: "rejected" }, t);

    expect(mocked.approve).not.toHaveBeenCalled();
    expect(vi.mocked(message.warning)).toHaveBeenCalledWith(
      "该状态的规则不能同步到所有 bot",
    );
  });

  it("does not count a bot that the rule does not have", async () => {
    // a workspace rule lands in the project AGENTS.md — there is no bot
    mocked.approve.mockResolvedValue({
      rule,
      projections: [
        {
          target_kind: "project_agents_md",
          target_id: "atlas-core",
          target_path: "projects/atlas-core/AGENTS.md",
          state: "applied",
          detail: null,
          content_sha: "a",
        },
      ],
    });

    await syncRuleToAllBots(
      { ...rule, scope: "workspace", status: "approved" },
      t,
    );

    const said = vi.mocked(message.success).mock.calls[0]?.[0] ?? "";
    expect(said).not.toContain("0 个 bot");
    expect(said).toBe("该规则没有 bot 落点，目标：1 个落点，1 个生效");
  });

  it("pairs every sync wording in zh and en", () => {
    const keys = [
      "syncAll",
      "syncToAllLanding",
      "syncScopeNoBot",
      "syncNotAllowed",
      "syncNotAllowedLanding",
      "syncNotProjected",
    ] as const;
    for (const key of keys) {
      const zhValue = (zh.office.rule as Record<string, string>)[key];
      const enValue = (en.office.rule as Record<string, string>)[key];
      expect(zhValue, key).toBeTruthy();
      expect(enValue, key).toBeTruthy();
      // the two languages must not be the same sentence
      expect(enValue, key).not.toBe(zhValue);
    }
  });

  it("names the bot count only when the rule lands in bots", async () => {
    mocked.approve.mockResolvedValue({
      rule,
      projections: [
        {
          target_kind: "agent_workspace",
          target_id: "bot-1",
          target_path: "projects/alpha/AGENTS.md",
          state: "applied",
          detail: null,
          content_sha: "a",
        },
        {
          target_kind: "runner_global",
          target_id: "mcode",
          target_path: "~/.minimax/AGENTS.md",
          state: "applied",
          detail: null,
          content_sha: "a",
        },
      ],
    });

    await syncRuleToAllBots({ ...rule, status: "approved" }, t);

    expect(vi.mocked(message.success)).toHaveBeenCalledWith(
      "同步到 1 个 bot，2/2 个落点生效",
    );
  });
});
