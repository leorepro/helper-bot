import { afterEach, describe, expect, it, vi } from "vitest";
import { browseUrl, buildJql, findIssue, sanitizeKeyword } from "@/lib/tools/find-issue";
import { getDeployments, listDeployments } from "@/lib/tools/get-deployments";

afterEach(() => vi.unstubAllEnvs());

describe("getDeployments", () => {
  const afternoon = new Date("2026-12-29T16:30:00+08:00");

  it("回傳示範工單的兩筆紀錄，時間是相對於今天的台北時間", () => {
    vi.stubEnv("DEMO_ISSUE_KEY", "GATEDEMO-42");
    const { deployments } = getDeployments("gatedemo-42", afternoon);
    expect(deployments.map((d) => [d.environment, d.status, d.time, d.relativeDay, d.version])).toEqual([
      ["staging", "deployed", "2026-12-29 15:02", "今天", "v2.4.1"],
      ["production", "scheduled", "2026-12-30 10:00", "明天", "v2.4.1"],
    ]);
  });

  it("早上 demo 時，已部署的紀錄不會出現在未來", () => {
    const morning = new Date("2026-12-29T09:00:00+08:00");
    const [staging, production] = getDeployments("GATEDEMO-1", morning).deployments;
    expect([staging.time, staging.relativeDay]).toEqual(["2026-12-28 15:02", "昨天"]);
    // 排程中的不會已經過去：今天 10:00 還沒到，但資料寫的是明天。
    expect([production.time, production.relativeDay]).toEqual(["2026-12-30 10:00", "明天"]);
  });

  it("查不到的工單回傳空陣列與說明", () => {
    const result = getDeployments("GATEDEMO-999", afternoon);
    expect(result.deployments).toEqual([]);
    expect(result.note).toContain("沒有");
  });

  it("共有 5 筆假資料", () => {
    expect(listDeployments(afternoon)).toHaveLength(5);
  });
});

describe("findIssue", () => {
  it("JQL 的專案條件寫死，關鍵字裡的引號與反斜線被拿掉", () => {
    expect(buildJql("GATEDEMO", '行動支付" OR project = "SECRET')).toBe(
      'project = "GATEDEMO" AND text ~ "行動支付 OR project = SECRET" ORDER BY updated DESC',
    );
    expect(sanitizeKeyword('a\\"b\n\'c')).toBe("a b c");
    expect(sanitizeKeyword("x".repeat(200))).toHaveLength(80);
  });

  it("只接受這個 space 的工單編號", () => {
    expect(buildJql("GATEDEMO", "gatedemo-12")).toBe('project = "GATEDEMO" AND key = "GATEDEMO-12"');
    expect(buildJql("GATEDEMO", "OTHER-12")).toContain('text ~ "OTHER-12"');
  });

  it("從各種 JIRA_SITE 寫法推出工單連結", () => {
    expect(browseUrl("G-1", "titansoftjira")).toBe("https://titansoftjira.atlassian.net/browse/G-1");
    expect(browseUrl("G-1", "titansoftjira.atlassian.net")).toBe("https://titansoftjira.atlassian.net/browse/G-1");
    expect(browseUrl("G-1", "https://titansoftjira.atlassian.net/jira/x")).toBe("https://titansoftjira.atlassian.net/browse/G-1");
    expect(browseUrl("G-1", "https://api.atlassian.com/ex/jira/abc")).toBeUndefined();
  });

  it("最多回 5 筆；沒命中時附上最近更新的工單", async () => {
    vi.stubEnv("JIRA_SITE", "titansoftjira");
    const issue = (n: number) => ({ id: String(n), key: `GATEDEMO-${n}`, fields: { summary: `工單 ${n}`, status: { name: "進行中" } } });
    const hit = { search: vi.fn(async () => ({ issues: [1, 2, 3, 4, 5, 6, 7].map(issue) })) };
    const found = await findIssue("行動支付", hit);
    expect(found.matches).toHaveLength(5);
    expect(found.matches[0]).toEqual({ key: "GATEDEMO-1", summary: "工單 1", status: "進行中", url: "https://titansoftjira.atlassian.net/browse/GATEDEMO-1" });
    expect(hit.search).toHaveBeenCalledWith(expect.stringContaining('project = "GATEDEMO"'), { maxResults: 5, fields: ["summary", "status"] });

    const miss = { search: vi.fn().mockResolvedValueOnce({ issues: [] }).mockResolvedValueOnce({ issues: [issue(9)] }) };
    const none = await findIssue("不存在", miss);
    expect(none.matches).toEqual([]);
    expect(none.recent?.[0].key).toBe("GATEDEMO-9");
  });
});
