# helper-bot

一支叫 helper 的機器人：在 Jira 工單留言 @ 它會回，在 Slack @ 它也會回，背後是同一份程式。
用 [Chat SDK](https://chat-sdk.dev)、Atlassian 官方的 [`@atlassian/jira-chat-sdk-adapter`](https://www.npmjs.com/package/@atlassian/jira-chat-sdk-adapter)、Vercel AI SDK 與 OpenAI。

示範情境是「這個修正上線了沒」：bot 用工單編號去查部署紀錄（demo 用假資料代表內部系統），再回答。

## 結構

| 檔案 | 做什麼 |
|---|---|
| `app/api/webhooks/jira/route.ts`、`slack/route.ts` | webhook 入口，各一行，轉交給 bot |
| `lib/bot.ts` | Chat 實例：掛 Jira 與 Slack adapter、state，註冊兩個共用的 handler |
| `lib/agent.ts` | 提示詞、OpenAI 呼叫、工具註冊。不認得 Jira 或 Slack |
| `lib/tools/find-issue.ts` | 在單一 space 用關鍵字找工單（JQL 的專案條件寫死） |
| `lib/tools/get-deployments.ts` | 依工單編號查部署紀錄 |
| `lib/data/deployments.json` | 假的部署紀錄，時間是相對日期，哪一天 demo 都成立 |

## 本機

```bash
npm install
npm test            # 不需要任何金鑰
npm run typecheck
OPENAI_API_KEY=... npm run ask -- --issue GATEDEMO-1 "這個修正上到測試環境了沒？"
OPENAI_API_KEY=... npm run ask -- "行動支付那個 bug 上線了沒？"
```

`npm run ask` 直接問 agent，不接平台；沒有設 `JIRA_API_TOKEN` 時 `findIssue` 用內建的假工單。

## 環境變數

見 `.env.example`。金鑰只放在 Vercel 的環境變數。哪一邊的金鑰設好了就掛哪一邊的 adapter，所以可以先接 Jira、再接 Slack。

## 設定重點（對過 adapter README）

**Jira 的 bot 帳號**

- 用 Atlassian service account 加 scoped API token。帳號有 *Administer Jira* 或 *Administer projects* 時 adapter 會拒絕啟動。
- 專案權限：*Browse projects*、*Add comments*。
- `JIRA_SITE` 填站台網址即可（`titansoftjira.atlassian.net`），adapter 會自己查 cloud ID 並改走 `api.atlassian.com` 的 gateway。
- bot 在 Jira 顯示的名稱是 service account 的顯示名稱。

**API token 的 scopes**（建立後不能改）

adapter 收留言與回覆的最小集合：

```
read:application-role:jira  read:avatar:jira  read:comment.property:jira  read:comment:jira
read:group:jira  read:permission:jira  read:project-role:jira  read:project:jira
read:user:jira  write:comment:jira
```

`findIssue` 會用 JQL 搜尋，另外需要：

```
read:issue-details:jira  read:issue-meta:jira  read:field-configuration:jira  read:audit-log:jira
```

嫌麻煩可以改用 classic scopes：`read:jira-user`、`read:jira-work`、`write:jira-work`，但權限比需要的大。

**Jira WebHook**（Settings → System → WebHooks，要 Jira 管理員）

- URL：`https://<vercel 網址>/api/webhooks/jira`
- Secret：和 `JIRA_WEBHOOK_SECRET` 相同。沒有有效簽章的請求會被拒絕。
- Events：Comment created（想支援「編輯留言補上 @」再加 Comment updated）
- JQL：`project = GATEDEMO`
- Jira Automation 的 Send web request 不能用，adapter 只接受管理員建立的系統 WebHook。

**Slack**

- Bot scopes：`app_mentions:read`、`chat:write`、`channels:history`、`channels:read`、`users:read`
- 事件：`app_mention`、`message.channels`；Request URL：`https://<vercel 網址>/api/webhooks/slack`

**Vercel**

- Root Directory 指到這個專案；從 Marketplace 加 Redis 取得 `REDIS_URL`。
- 示範工單建好後，把 `DEMO_ISSUE_KEY` 設成它的編號。

## 行為與安全

- 工具全部唯讀；bot 只會讀資料與貼留言。
- 模型輸出裡的 `<@id>`、`<!channel>` 會變成純文字，不會通知任何人。
- 工單內容與對話紀錄在提示詞裡標成資料；工具呼叫最多 5 步，逾時或出錯回固定的道歉文字。
- 被 @ 之後會訂閱該 thread，追問不用再 @。沒有 @ 的訊息若明顯不是在問 bot，就不回。
