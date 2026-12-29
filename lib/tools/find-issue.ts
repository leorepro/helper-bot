import { JiraClient, resolveApiBaseUrl } from "@atlassian/jira-chat-sdk-adapter";

/**
 * 在單一 space 裡用關鍵字找工單。唯讀。
 * JQL 的專案條件寫死在程式裡，模型只能提供關鍵字，所以被提示詞注入也搜不到別的 space。
 */

export interface IssueSummary {
  key: string;
  summary: string;
  status: string;
  url?: string;
}

export interface FindIssueResult {
  project: string;
  matches: IssueSummary[];
  /** 關鍵字沒有命中時，附上最近更新的工單讓模型反問使用者。 */
  recent?: IssueSummary[];
  note?: string;
}

/** 只用到 JiraClient 的 search，測試時可以換成假的。 */
export type IssueSearcher = Pick<JiraClient, "search">;

const MAX_RESULTS = 5;
const FIELDS = ["summary", "status"];

export function projectKey(): string {
  const key = (process.env.JIRA_PROJECT_KEY ?? "GATEDEMO").trim().toUpperCase();
  if (!/^[A-Z][A-Z0-9_]{1,19}$/.test(key)) throw new Error("JIRA_PROJECT_KEY 格式不正確");
  return key;
}

/** 把模型給的關鍵字變成安全的 JQL 字串內容：拿掉引號、反斜線與控制字元，限制長度。 */
export function sanitizeKeyword(keyword: string): string {
  return keyword
    .replace(/[\u0000-\u001f"'\\]/g, " ")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, 80);
}

export function buildJql(project: string, keyword: string): string {
  const clean = sanitizeKeyword(keyword);
  const scope = `project = "${project}"`;
  if (!clean) return `${scope} ORDER BY updated DESC`;
  // 使用者直接給工單編號時，只接受這個 space 的編號。
  const asKey = clean.toUpperCase();
  if (new RegExp(`^${project}-\\d{1,7}$`).test(asKey)) return `${scope} AND key = "${asKey}"`;
  return `${scope} AND text ~ "${clean}" ORDER BY updated DESC`;
}

/** 從 JIRA_SITE 推出給人點的工單網址；填的是 API gateway 網址時就不附連結。 */
export function browseUrl(key: string, site = process.env.JIRA_SITE): string | undefined {
  const raw = site?.trim();
  if (!raw) return undefined;
  let host: string;
  if (/^https?:\/\//i.test(raw)) host = new URL(raw).host;
  else host = raw.includes(".") ? raw : `${raw}.atlassian.net`;
  if (host === "api.atlassian.com") return undefined;
  return `https://${host}/browse/${key}`;
}

let cachedClient: Promise<JiraClient> | undefined;

function defaultClient(): Promise<JiraClient> {
  cachedClient ??= (async () => {
    const email = process.env.JIRA_EMAIL;
    const apiToken = process.env.JIRA_API_TOKEN;
    if (!email || !apiToken) throw new Error("缺少 JIRA_EMAIL 或 JIRA_API_TOKEN");
    const baseUrl = await resolveApiBaseUrl({
      site: process.env.JIRA_SITE,
      cloudId: process.env.JIRA_CLOUD_ID,
      apiBaseUrl: process.env.JIRA_API_BASE_URL,
    });
    return new JiraClient({ baseUrl, email, apiToken });
  })();
  cachedClient.catch(() => (cachedClient = undefined));
  return cachedClient;
}

export async function findIssue(keyword: string, searcher?: IssueSearcher): Promise<FindIssueResult> {
  const project = projectKey();
  const client = searcher ?? (await defaultClient());
  const toSummary = (i: Awaited<ReturnType<IssueSearcher["search"]>>["issues"][number]): IssueSummary => ({
    key: i.key,
    summary: i.fields?.summary ?? "",
    status: i.fields?.status?.name ?? "",
    url: browseUrl(i.key),
  });

  const found = await client.search(buildJql(project, keyword), { maxResults: MAX_RESULTS, fields: FIELDS });
  const matches = found.issues.slice(0, MAX_RESULTS).map(toSummary);
  if (matches.length) return { project, matches };

  const recent = await client.search(buildJql(project, ""), { maxResults: MAX_RESULTS, fields: FIELDS });
  return {
    project,
    matches: [],
    recent: recent.issues.slice(0, MAX_RESULTS).map(toSummary),
    note: "關鍵字沒有找到工單。recent 是這個 space 最近更新的工單，可能包含使用者想問的那一張；不確定就反問。",
  };
}
