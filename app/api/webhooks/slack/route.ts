import { after } from "next/server";
import { handleWebhook } from "@/lib/bot";

export const runtime = "nodejs";
export const maxDuration = 60;

// 先回應平台，實際的處理（查資料、呼叫模型、回覆）在回應之後繼續跑。
export async function POST(request: Request) {
  return handleWebhook("slack", request, (task) => after(() => task));
}
