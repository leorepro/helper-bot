import { createHmac } from "node:crypto";
import { beforeAll, describe, expect, it, vi } from "vitest";

const json = (body: unknown) => new Response(JSON.stringify(body), { headers: { "content-type": "application/json" } });

/** adapter 啟動檢查會問的幾支 API，回一個合格的 bot 帳號：不是管理員、能瀏覽與留言。 */
function fakeApi(url: string): Response {
  if (url.includes("/rest/api/3/myself")) {
    return json({ accountId: "bot-1", displayName: "helper", accountType: "app", active: true });
  }
  if (url.includes("/rest/api/3/mypermissions")) {
    const names = new URL(url).searchParams.get("permissions")?.split(",") ?? [];
    const admin = new Set(["ADMINISTER", "ADMINISTER_PROJECTS"]);
    return json({ permissions: Object.fromEntries(names.map((key) => [key, { key, havePermission: !admin.has(key) }])) });
  }
  if (url.includes("slack.com/api/auth.test")) {
    return json({ ok: true, user_id: "U0BOT", bot_id: "B0BOT", user: "helper", team_id: "T0TEAM" });
  }
  return new Response("blocked in tests", { status: 503 });
}

/** 不連外：只確認兩條路由有接到各自的 adapter，而且會驗簽章。 */
describe("webhook 入口", () => {
  let handleWebhook: typeof import("@/lib/bot").handleWebhook;

  beforeAll(async () => {
    vi.stubEnv("JIRA_SITE", "example");
    vi.stubEnv("JIRA_CLOUD_ID", "00000000-0000-0000-0000-000000000000");
    vi.stubEnv("JIRA_EMAIL", "helper@serviceaccount.atlassian.com");
    vi.stubEnv("JIRA_API_TOKEN", "test-token");
    vi.stubEnv("JIRA_WEBHOOK_SECRET", "jira-secret");
    vi.stubEnv("SLACK_BOT_TOKEN", "xoxb-test");
    vi.stubEnv("SLACK_SIGNING_SECRET", "slack-secret");
    vi.stubEnv("REDIS_URL", "");
    vi.spyOn(console, "warn").mockImplementation(() => {});
    // adapter 啟動時會打 Jira 與 Slack 的 API；測試環境一律擋掉。
    vi.stubGlobal("fetch", vi.fn(async (input: RequestInfo | URL) => fakeApi(String(input instanceof Request ? input.url : input))));
    ({ handleWebhook } = await import("@/lib/bot"));
  });

  const slackRequest = (body: string, secret: string) => {
    const timestamp = Math.floor(Date.now() / 1000).toString();
    const signature = `v0=${createHmac("sha256", secret).update(`v0:${timestamp}:${body}`).digest("hex")}`;
    return new Request("https://bot.test/api/webhooks/slack", {
      method: "POST",
      headers: { "content-type": "application/json", "x-slack-request-timestamp": timestamp, "x-slack-signature": signature },
      body,
    });
  };

  it("Slack：簽章正確時回應 URL 驗證的 challenge", async () => {
    const body = JSON.stringify({ type: "url_verification", challenge: "abc123" });
    const response = await handleWebhook("slack", slackRequest(body, "slack-secret"));
    expect(response.status).toBe(200);
    expect(await response.text()).toContain("abc123");
  });

  it("Slack：簽章錯誤時拒絕", async () => {
    const body = JSON.stringify({ type: "url_verification", challenge: "abc123" });
    const response = await handleWebhook("slack", slackRequest(body, "wrong-secret"));
    expect(response.status).toBe(401);
  });

  it("Jira：沒有簽章或簽章錯誤的請求不會進到任何邏輯", async () => {
    const body = JSON.stringify({ webhookEvent: "comment_created" });
    const unsigned = new Request("https://bot.test/api/webhooks/jira", { method: "POST", body });
    expect((await handleWebhook("jira", unsigned)).status).toBeGreaterThanOrEqual(400);

    const forged = new Request("https://bot.test/api/webhooks/jira", {
      method: "POST",
      headers: { "x-hub-signature": `sha256=${createHmac("sha256", "wrong").update(body).digest("hex")}` },
      body,
    });
    expect((await handleWebhook("jira", forged)).status).toBeGreaterThanOrEqual(400);
  });
});
