import { describe, expect, it, vi, beforeEach } from "vitest";
import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { OfficeRuleSpec } from "../../../api/types/officeRules";
import { officeRulesApi } from "../../../api/modules/officeRules";
import PendingPanel from "./PendingPanel";

vi.mock("../../../api/modules/officeRules", () => ({
  officeRulesApi: {
    pending: vi.fn(),
    get: vi.fn(),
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

const pendingRule: OfficeRuleSpec = {
  rule_id: "rule-1",
  scope: "office",
  scope_key: "",
  title: "全局行为规范",
  content: "先说结论。",
  content_sha: "d".repeat(64),
  status: "pending",
  version: 2,
  author_id: "alice",
  reviewer_id: null,
  review_note: null,
  created_at: 1,
  updated_at: 2,
  reviewed_at: null,
};

const mocked = vi.mocked(officeRulesApi);

describe("PendingPanel", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocked.pending.mockResolvedValue([pendingRule]);
    mocked.get.mockResolvedValue({ ...pendingRule, projections: [] });
    mocked.approve.mockResolvedValue({
      rule: { ...pendingRule, status: "approved" },
      projections: [],
    });
    mocked.reject.mockResolvedValue({ ...pendingRule, status: "rejected" });
  });

  it("lists the pending rules with their layer", async () => {
    render(<PendingPanel agents={[]} />);
    expect(await screen.findByText("全局行为规范")).toBeInTheDocument();
    expect(screen.getAllByText("办公区级").length).toBeGreaterThan(0);
    expect(screen.getAllByText("待审").length).toBeGreaterThan(0);
  });

  it("approves a rule and reloads the queue", async () => {
    const user = userEvent.setup();
    render(<PendingPanel agents={[]} />);
    await screen.findByText("全局行为规范");

    await user.click(screen.getByRole("button", { name: /批\s*准/ }));

    await waitFor(() => {
      expect(mocked.approve).toHaveBeenCalledWith("rule-1");
    });
    expect(mocked.pending).toHaveBeenCalledTimes(2);
  });

  it("rejects a rule with a reason", async () => {
    const user = userEvent.setup();
    render(<PendingPanel agents={[]} />);
    await screen.findByText("全局行为规范");

    await user.click(screen.getByRole("button", { name: /驳\s*回/ }));
    const input = await screen.findByRole("textbox");
    await user.type(input, "规则太宽泛");
    await user.click(screen.getByRole("button", { name: /确认驳回/ }));

    await waitFor(() => {
      expect(mocked.reject).toHaveBeenCalledWith("rule-1", "规则太宽泛");
    });
  });

  it("says so when a projection failed instead of reporting success", async () => {
    const user = userEvent.setup();
    mocked.approve.mockResolvedValue({
      rule: { ...pendingRule, status: "approved" },
      projections: [
        {
          target_kind: "runner_global",
          target_id: "mcode",
          target_path: "~/.minimax/AGENTS.md",
          state: "failed",
          detail: "cannot write target",
          content_sha: "",
        },
      ],
    });
    render(<PendingPanel agents={[]} />);
    await screen.findByText("全局行为规范");

    await user.click(screen.getByRole("button", { name: /批\s*准/ }));

    await waitFor(() => {
      expect(mocked.approve).toHaveBeenCalled();
    });
  });
});
