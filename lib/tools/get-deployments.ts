import records from "@/lib/data/deployments.json";

/**
 * 假的部署紀錄，代表「Jira 以外的內部系統」。之後換成真的 CI/CD API 時，
 * 只要讓這個函式回傳同樣形狀的資料即可。
 *
 * 資料檔裡的時間是相對日期（dayOffset＋time，台北時間），所以不管哪一天 demo，
 * 「今天 15:02 上測試環境、明天 10:00 上正式環境」都成立。
 */

const TZ = "Asia/Taipei";
const TZ_OFFSET = "+08:00";
const DAY_MS = 86_400_000;

export interface Deployment {
  id: string;
  issueKeys: string[];
  change: string;
  service: string;
  version: string;
  /** staging＝測試環境，production＝正式環境 */
  environment: "staging" | "production";
  status: "deployed" | "scheduled" | "rolled_back";
  /** 台北時間，例如 2026-12-29 15:02 */
  time: string;
  /** 相對於今天：今天、明天、昨天、3 天前… */
  relativeDay: string;
  by: string;
}

const demoIssueKey = () => (process.env.DEMO_ISSUE_KEY ?? "GATEDEMO-1").trim().toUpperCase();

function taipeiDate(at: Date): string {
  return new Intl.DateTimeFormat("en-CA", { timeZone: TZ }).format(at); // YYYY-MM-DD
}

function relativeLabel(days: number): string {
  if (days === 0) return "今天";
  if (days === 1) return "明天";
  if (days === -1) return "昨天";
  return days > 0 ? `${days} 天後` : `${-days} 天前`;
}

export function listDeployments(now: Date = new Date()): Deployment[] {
  const todayMidnight = new Date(`${taipeiDate(now)}T00:00:00${TZ_OFFSET}`).getTime();
  return records.map((r) => {
    let offset = r.dayOffset;
    const at = () => new Date(`${taipeiDate(new Date(todayMidnight + offset * DAY_MS))}T${r.time}:00${TZ_OFFSET}`);
    // 已完成的部署不能發生在未來；早上 demo 時，把「今天 15:02」往前挪一天。
    if (r.status !== "scheduled" && at().getTime() > now.getTime()) offset -= 1;
    // 排程中的部署不能已經過去。
    if (r.status === "scheduled" && at().getTime() <= now.getTime()) offset += 1;
    return {
      id: r.id,
      issueKeys: r.issueKeys.map((k) => (k === "$DEMO_ISSUE" ? demoIssueKey() : k)),
      change: r.change,
      service: r.service,
      version: r.version,
      environment: r.environment as Deployment["environment"],
      status: r.status as Deployment["status"],
      time: `${taipeiDate(at())} ${r.time}`,
      relativeDay: relativeLabel(offset),
      by: r.by,
    };
  });
}

export function getDeployments(issueKey: string, now: Date = new Date()) {
  const key = issueKey.trim().toUpperCase();
  const deployments = listDeployments(now).filter((d) => d.issueKeys.includes(key));
  return {
    issueKey: key,
    timezone: TZ,
    deployments,
    note: deployments.length ? undefined : "部署紀錄裡沒有這張工單的資料。",
  };
}
