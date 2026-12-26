// 建房 HTTP 接口。请求和响应都用 @pp/protocol 的 schema 校验（PLAN 9.2）。
import {
  createRoomRequestSchema,
  createRoomResponseSchema,
  type CreateRoomRequest,
  type CreateRoomResponse,
} from "@pp/protocol";
import { tr } from "../../i18n";

export class CreateRoomError extends Error {
  constructor(
    message: string,
    readonly status: number | null = null,
  ) {
    super(message);
    this.name = "CreateRoomError";
  }
}

/**
 * POST {baseUrl}/api/rooms。
 * 浏览器里 baseUrl 传空串走同源（开发时由 vite 代理到 apps/server）；单测传 http://127.0.0.1:<port>。
 */
export async function createRoom(
  baseUrl: string,
  request: CreateRoomRequest,
): Promise<CreateRoomResponse> {
  const body = createRoomRequestSchema.parse(request);
  let res: Response;
  try {
    res = await fetch(`${baseUrl}/api/rooms`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(body),
    });
  } catch {
    throw new CreateRoomError(
      tr(
        "Could not reach the game server. Make sure apps/server is running.",
        "连不上联机服务器，请确认 apps/server 已启动",
      ),
    );
  }
  if (!res.ok) {
    let detail = tr(`Failed to create room (HTTP ${res.status})`, `建房失败（HTTP ${res.status}）`);
    try {
      const json = (await res.json()) as { error?: unknown; detail?: unknown };
      if (typeof json.error === "string") detail = json.error;
      if (typeof json.detail === "string") detail = `${detail}: ${json.detail}`;
    } catch {
      // 非 JSON 响应就用上面的默认文案
    }
    throw new CreateRoomError(detail, res.status);
  }
  let raw: unknown;
  try {
    raw = await res.json();
  } catch {
    throw new CreateRoomError(
      tr("Server returned an unreadable response.", "服务器返回了无法解析的建房结果"),
      res.status,
    );
  }
  const parsed = createRoomResponseSchema.safeParse(raw);
  if (!parsed.success) {
    throw new CreateRoomError(
      tr("Server returned incomplete room info.", "服务器返回的房间信息不完整"),
      res.status,
    );
  }
  return parsed.data;
}
