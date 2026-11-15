import { useCallback, useEffect, useRef, useState } from "react";
import type { PublicEvent } from "@pp/engine";
import { stepDelayMs, type TableFrame } from "./frame";

export interface Replay {
  frame: TableFrame | null;
  /** 当前帧新发出的公共牌张数（给落牌动画）。 */
  dealt: number;
  playing: boolean;
  /** 从头快放一遍。 */
  replay: () => void;
  /** 直接跳到最后。 */
  skip: () => void;
}

function reducedMotion(): boolean {
  try {
    return window.matchMedia("(prefers-reduced-motion: reduce)").matches;
  } catch {
    return false;
  }
}

/**
 * 快放一手牌：frames[i] = 前 i 个事件之后的牌桌（framesFromObservation 的输出）。
 * key 变化时自动从头放；放完停在最后一帧。
 */
export function useReplay(frames: readonly TableFrame[], events: readonly PublicEvent[], key: string | null, speed = 1): Replay {
  const [idx, setIdx] = useState(frames.length - 1);
  const [playing, setPlaying] = useState(false);
  const timer = useRef<number | null>(null);
  const framesRef = useRef(frames);
  framesRef.current = frames;

  const stop = (): void => {
    if (timer.current !== null) window.clearTimeout(timer.current);
    timer.current = null;
  };

  const run = useCallback(() => {
    stop();
    const total = framesRef.current.length;
    if (total === 0) return;
    if (reducedMotion() || speed <= 0) {
      setIdx(total - 1);
      setPlaying(false);
      return;
    }
    // 跳过发牌前的空桌：从 hand-start 之后开始放
    let i = Math.min(1, total - 1);
    setIdx(i);
    setPlaying(true);
    const step = (): void => {
      if (i >= total - 1) {
        setPlaying(false);
        timer.current = null;
        return;
      }
      const delay = stepDelayMs(events, i) * speed;
      timer.current = window.setTimeout(() => {
        i += 1;
        setIdx(i);
        step();
      }, delay);
    };
    step();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [events, speed]);

  useEffect(() => {
    if (key === null) return;
    run();
    return stop;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key]);

  const skip = useCallback(() => {
    stop();
    setIdx(framesRef.current.length - 1);
    setPlaying(false);
  }, []);

  const safe = Math.min(idx, frames.length - 1);
  const frame = frames[safe] ?? null;
  const prev = frames[safe - 1];
  const dealt = frame && prev ? Math.max(0, frame.board.length - prev.board.length) : 0;
  return { frame, dealt, playing, replay: run, skip };
}
