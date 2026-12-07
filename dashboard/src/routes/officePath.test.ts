import { describe, expect, it } from "vitest";
import {
  canAccessPath,
  NAV_PERMISSIONS,
  pathPermissionKeys,
  PERM,
} from "../utils/permissions";
import { resolveSelectedKey, routeConfigs } from "./index";

describe("office paths", () => {
  it("gates the three office layers behind the office_rules permission", () => {
    expect(PERM.officeRules).toEqual(["office_rules"]);
    expect(NAV_PERMISSIONS.office).toEqual(PERM.officeRules);
    expect(pathPermissionKeys("/office")).toEqual(["office_rules"]);
    expect(pathPermissionKeys("/office/workspaces/ws-1")).toEqual(["office_rules"]);
    expect(pathPermissionKeys("/office/agents/a-1")).toEqual(["office_rules"]);
  });

  it("lets office_rules users in and keeps the others out", () => {
    const officeUser = { role: "user", permissions: ["office_rules"] };
    expect(canAccessPath(officeUser, "/office")).toBe(true);
    expect(canAccessPath(officeUser, "/office/workspaces/ws-1")).toBe(true);
    expect(canAccessPath(officeUser, "/office/agents/a-1")).toBe(true);
    expect(
      canAccessPath({ role: "user", permissions: ["experts"] }, "/office"),
    ).toBe(false);
    expect(canAccessPath({ role: "admin", permissions: [] }, "/office")).toBe(true);
  });

  it("registers the office routes and highlights the sidebar entry", () => {
    expect(routeConfigs.some((rc) => rc.path === "/office")).toBe(true);
    expect(
      routeConfigs.some((rc) => rc.path === "/office/workspaces/:workspaceId"),
    ).toBe(true);
    expect(routeConfigs.some((rc) => rc.path === "/office/agents/:agentId")).toBe(
      true,
    );
    expect(resolveSelectedKey("/office")).toBe("office");
    expect(resolveSelectedKey("/office/agents/a-1")).toBe("office");
  });
});
