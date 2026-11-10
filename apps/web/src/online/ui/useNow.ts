import { useEffect, useRef, useState } from "react";
import type { RoomSnapshot } from "@pp/protocol";
import { updateDisconnectSince } from "../table/adapter";

/** 粗粒度时钟：倒计时/重连秒数只需要每秒刷新，避免每帧重画牌桌。 */
export function useNow(intervalMs = 500): number {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), intervalMs);
    return () => clearInterval(timer);
  }, [intervalMs]);
  return now;
}

function sameMap(a: ReadonlyMap<number, number>, b: ReadonlyMap<number, number>): boolean {
  if (a.size !== b.size) return false;
  for (const [key, value] of a) if (b.get(key) !== value) return false;
  return true;
}

/** 记录每个真人座位从哪一刻开始掉线，用来显示「重连中 xx 秒」。 */
export function useDisconnectSince(room: RoomSnapshot | null): ReadonlyMap<number, number> {
  const ref = useRef<Map<number, number>>(new Map());
  const [, setVersion] = useState(0);
  useEffect(() => {
    const next = updateDisconnectSince(ref.current, room, Date.now());
    if (!sameMap(ref.current, next)) {
      ref.current = next;
      setVersion((v) => v + 1);
    }
  }, [room]);
  return ref.current;
}
