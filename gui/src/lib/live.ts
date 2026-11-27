import type { AgentEvent, ScreenBox } from '../types';

// qa 실시간 화면 저장소. 프레임은 초당 여러 장이라 React 상태(대화 기록)에 넣지 않는다.
// 화면 목록이 바뀔 때만 목록 구독자에게, 프레임·커서는 그 화면의 구독자에게만 알린다. 기록(localStorage)에는 남기지 않는다.
export interface LiveFrame { data: string; w?: number; h?: number }
export interface LiveCursor { action: string; label: string; box: ScreenBox; at: number }
export interface LiveScreen { frame?: LiveFrame; cursor?: LiveCursor; at: number }

type Listener = () => void;
const EMPTY: string[] = [];

class LiveScreens {
  private screens = new Map<string, Map<string, LiveScreen>>();
  private lists = new Map<string, string[]>();
  private listeners = new Map<string, Set<Listener>>();

  private notify(key: string) { for (const listener of this.listeners.get(key) ?? []) listener(); }
  private subscribe(key: string, listener: Listener) {
    let set = this.listeners.get(key);
    if (!set) this.listeners.set(key, set = new Set());
    set.add(listener);
    return () => { set!.delete(listener); };
  }

  push(messageId: string, event: Extract<AgentEvent, { type: 'frame' | 'cursor' }>) {
    let screens = this.screens.get(messageId);
    if (!screens) this.screens.set(messageId, screens = new Map());
    if (event.type === 'frame' && !event.data) {
      if (!screens.delete(event.id)) return;
      this.lists.set(messageId, [...screens.keys()]);
      this.notify(messageId);
      return;
    }
    const existed = screens.has(event.id);
    const screen: LiveScreen = { ...screens.get(event.id), at: Date.now() };
    if (event.type === 'frame') screen.frame = { data: event.data, w: event.w, h: event.h };
    else screen.cursor = { action: event.action, label: event.label, box: event.box, at: screen.at };
    // 커서는 화면이 열린 뒤에만 그린다(프레임 없는 화면 칸을 만들지 않는다).
    if (!existed && event.type === 'cursor') return;
    screens.set(event.id, screen);
    if (!existed) { this.lists.set(messageId, [...screens.keys()]); this.notify(messageId); }
    this.notify(`${messageId}\n${event.id}`);
  }

  clear(messageId: string) {
    if (!this.screens.delete(messageId)) return;
    this.lists.delete(messageId);
    this.notify(messageId);
  }

  ids(messageId: string): string[] { return this.lists.get(messageId) ?? EMPTY; }
  get(messageId: string, id: string): LiveScreen | undefined { return this.screens.get(messageId)?.get(id); }
  onList(messageId: string, listener: Listener) { return this.subscribe(messageId, listener); }
  onScreen(messageId: string, id: string, listener: Listener) { return this.subscribe(`${messageId}\n${id}`, listener); }
}

export const liveScreens = new LiveScreens();

/** base64 JPEG → 그릴 수 있는 이미지. createImageBitmap이 없는 환경(테스트)에서는 undefined. */
export async function decodeFrame(data: string): Promise<ImageBitmap | undefined> {
  if (typeof createImageBitmap !== 'function') return undefined;
  const bytes = Uint8Array.from(atob(data), c => c.charCodeAt(0));
  return createImageBitmap(new Blob([bytes], { type: 'image/jpeg' }));
}
