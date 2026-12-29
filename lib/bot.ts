import { createJiraAdapter, createJiraChatLogger, type JiraRawMessage } from "@atlassian/jira-chat-sdk-adapter";
import { createSlackAdapter } from "@chat-adapter/slack";
import { createMemoryState } from "@chat-adapter/state-memory";
import { createRedisState } from "@chat-adapter/state-redis";
import { Chat, type Adapter, type Message, type Thread } from "chat";
import { answer, type HistoryMessage, type IssueContext } from "@/lib/agent";
import { browseUrl } from "@/lib/tools/find-issue";

/**
 * 整支 bot 的組裝。Jira 與 Slack 的差別只有 adapters 裡各一行；
 * 下面兩個 handler 兩邊共用。
 */

export type Platform = "jira" | "slack";

const HISTORY_LIMIT = 8;

function buildAdapters(): Partial<Record<Platform, Adapter>> {
  const adapters: Partial<Record<Platform, Adapter>> = {};
  // 哪一邊的金鑰設好了就掛哪一邊，方便先接 Jira、再接 Slack。
  if (process.env.JIRA_API_TOKEN) adapters.jira = createJiraAdapter(); // 讀 JIRA_* 環境變數
  if (process.env.SLACK_BOT_TOKEN) adapters.slack = createSlackAdapter(); // 讀 SLACK_* 環境變數
  return adapters;
}

function buildState() {
  if (process.env.REDIS_URL) return createRedisState();
  // Vercel 是 serverless，記憶體不會留存：訂閱與去重都會失效。只適合本機。
  console.warn("[helper] REDIS_URL 未設定，改用記憶體 state（只適合本機開發）。");
  return createMemoryState();
}

/** 在 Jira 上，發問的地方就是一張工單。 */
function issueContext(thread: Thread, message: Message): IssueContext | undefined {
  if (thread.adapter.name !== "jira") return undefined;
  const issue = (message.raw as JiraRawMessage | undefined)?.issue;
  if (!issue?.key) return undefined;
  return {
    key: issue.key,
    summary: issue.fields?.summary,
    status: issue.fields?.status?.name,
    url: browseUrl(issue.key),
  };
}

/** 同一個 thread 先前的幾則訊息，讓追問（「那正式環境呢？」）有上下文。 */
async function recentHistory(thread: Thread, current: Message): Promise<HistoryMessage[]> {
  const history: HistoryMessage[] = [];
  try {
    for await (const m of thread.messages) {
      if (m.id === current.id) continue;
      if (m.text?.trim()) history.push({ role: m.author.isMe ? "assistant" : "user", text: m.text });
      if (history.length >= HISTORY_LIMIT) break;
    }
  } catch {
    // 讀不到歷史不影響回答這一則。
    return [];
  }
  return history.reverse(); // thread.messages 是新的在前
}

async function respond(thread: Thread, message: Message, mayStaySilent: boolean) {
  if (message.author.isMe) return;
  const text = await answer({
    question: message.text,
    issue: issueContext(thread, message),
    history: await recentHistory(thread, message),
    mayStaySilent,
  });
  if (text === null) return;
  // 一律透過 handler 拿到的 thread 回覆，Jira 的受限留言才會沿用原本的可見範圍。
  await thread.post({ markdown: text });
}

function createBot() {
  const bot = new Chat({
    userName: process.env.BOT_USERNAME ?? "helper",
    logger: createJiraChatLogger(), // 不把留言內容與帳號資訊寫進 log
    adapters: buildAdapters() as Record<string, Adapter>,
    state: buildState(),
  });

  bot.onNewMention(async (thread, message) => {
    await thread.subscribe(); // 之後同一個 thread 的追問不用再 @
    await respond(thread, message, false);
  });

  bot.onSubscribedMessage(async (thread, message) => {
    await respond(thread, message, true);
  });

  return bot;
}

let instance: ReturnType<typeof createBot> | undefined;

/** 第一次收到 webhook 才建立，build 階段沒有環境變數也不會出錯。 */
export function getBot() {
  return (instance ??= createBot());
}

export async function handleWebhook(
  platform: Platform,
  request: Request,
  waitUntil?: (task: Promise<unknown>) => void,
): Promise<Response> {
  const handler = getBot().webhooks[platform];
  if (!handler) return new Response(`${platform} adapter is not configured`, { status: 503 });
  return handler(request, { waitUntil });
}
