/**
 * 不接 Jira、Slack，直接在終端機問 agent。需要 OPENAI_API_KEY。
 *
 *   npm run ask -- "行動支付那個 bug 上線了沒？"            # 模擬 Slack（沒有工單脈絡）
 *   npm run ask -- --issue GATEDEMO-1 "上到測試環境了沒？"   # 模擬 Jira 工單留言
 *
 * 沒有設 JIRA_API_TOKEN 時，findIssue 改用內建的假工單，方便只測 agent 邏輯。
 */
import { answer, type AgentDeps } from "../lib/agent";

const args = process.argv.slice(2);
const at = args.indexOf("--issue");
const issueKey = at >= 0 ? args.splice(at, 2)[1] : undefined;
const question = args.join(" ");
if (!question) {
  console.error('用法：npm run ask -- [--issue KEY] "問題"');
  process.exit(1);
}

const demoKey = process.env.DEMO_ISSUE_KEY ?? "GATEDEMO-1";
const deps: AgentDeps = {};
if (!process.env.JIRA_API_TOKEN) {
  const demo = { key: demoKey, summary: "行動支付：付款完成後訂單狀態沒更新", status: "已解決", url: `https://example.atlassian.net/browse/${demoKey}` };
  deps.findIssue = async (keyword) =>
    /行動支付|付款|訂單|pay/i.test(keyword) || keyword.toUpperCase() === demoKey
      ? { project: "GATEDEMO", matches: [demo] }
      : { project: "GATEDEMO", matches: [], recent: [demo], note: "關鍵字沒有找到工單。" };
}

const issue = issueKey ? { key: issueKey, summary: "行動支付：付款完成後訂單狀態沒更新", status: "已解決" } : undefined;
console.log(await answer({ question, issue }, deps));
