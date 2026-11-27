import { useEffect, useRef, useState, useSyncExternalStore } from 'react';
import { createPortal } from 'react-dom';
import { Expand, Maximize2, X } from 'lucide-react';
import { decodeFrame, liveScreens } from '../lib/live';
import '../live.css';

const THINKING_MS = 2000;

/** 한 화면: 프레임은 캔버스에 직접 그리고(React 렌더 없음), 커서는 대상 위치로 부드럽게 옮겨 그린다. */
function Screen({ messageId, id, large = false, onExpand }: { messageId: string; id: string; large?: boolean; onExpand?: () => void }) {
  const canvas = useRef<HTMLCanvasElement>(null);
  // 처음 크기를 마지막 프레임에서 정한다. 기본값으로 그리면 커서가 엉뚱한 곳에서 날아온다.
  const [size, setSize] = useState<{ w: number; h: number }>(() => { const f = liveScreens.get(messageId, id)?.frame; return { w: f?.w ?? 1280, h: f?.h ?? 720 }; });
  const cursor = useSyncExternalStore(listener => liveScreens.onScreen(messageId, id, listener), () => liveScreens.get(messageId, id)?.cursor);
  const [idle, setIdle] = useState(false);

  useEffect(() => {
    let latest: string | undefined;
    let drawing = false;
    let frameRequest = 0;
    let closed = false;
    const draw = async () => {
      if (drawing || !latest) return;
      drawing = true;
      const data = latest;
      latest = undefined;
      try {
        const image = await decodeFrame(data);
        const element = canvas.current;
        if (image && element && !closed) {
          if (element.width !== image.width || element.height !== image.height) { element.width = image.width; element.height = image.height; }
          element.getContext('2d')?.drawImage(image, 0, 0);
          image.close();
        }
      } catch { /* 깨진 프레임은 건너뛴다 */ }
      drawing = false;
      if (latest && !closed) frameRequest = requestAnimationFrame(() => void draw());
    };
    const update = () => {
      const screen = liveScreens.get(messageId, id);
      if (!screen?.frame || screen.frame.data === latest) return;
      latest = screen.frame.data;
      if (screen.frame.w && screen.frame.h) setSize(previous => previous.w === screen.frame!.w && previous.h === screen.frame!.h ? previous : { w: screen.frame!.w!, h: screen.frame!.h! });
      cancelAnimationFrame(frameRequest);
      frameRequest = requestAnimationFrame(() => void draw());
    };
    update();
    const unsubscribe = liveScreens.onScreen(messageId, id, update);
    // 모델이 다음 동작을 고르는 동안(몇 초~수십 초)은 화면이 멈춰 보인다. 멈춘 이유를 화면에 적는다.
    const timer = window.setInterval(() => setIdle(Date.now() - (liveScreens.get(messageId, id)?.at ?? Date.now()) > THINKING_MS), 500);
    return () => { closed = true; unsubscribe(); cancelAnimationFrame(frameRequest); window.clearInterval(timer); };
  }, [messageId, id]);

  const point = cursor && { left: ((cursor.box.x + cursor.box.w / 2) / size.w) * 100, top: ((cursor.box.y + cursor.box.h / 2) / size.h) * 100 };
  return <figure className={'live-screen' + (large ? ' live-screen-large' : '')} style={{ aspectRatio: `${size.w} / ${size.h}` }}>
    <canvas ref={canvas} role="img" aria-label={id + ' 탐색 화면'} />
    {cursor && <div className="live-target" style={{ left: `${(cursor.box.x / size.w) * 100}%`, top: `${(cursor.box.y / size.h) * 100}%`, width: `${(cursor.box.w / size.w) * 100}%`, height: `${(cursor.box.h / size.h) * 100}%` }} key={'t' + cursor.at} />}
    {point && <div className="live-cursor" style={{ left: `${point.left}%`, top: `${point.top}%` }} aria-hidden="true">
      <svg viewBox="0 0 24 24" width="22" height="22"><path d="M4 2l15 11-6.5 1.2L16 21l-3 1.4-3.4-6.6L4 20z" fill="#111" stroke="#fff" strokeWidth="1.4" strokeLinejoin="round" /></svg>
      <span className="live-ripple" key={cursor.at} />
    </div>}
    <figcaption><span>{id}</span>{cursor && <em>{cursor.label}</em>}</figcaption>
    {idle && <div className="live-idle" role="status">AI가 다음 동작을 고르는 중<i /><i /><i /></div>}
    {onExpand && <button className="live-expand" onClick={onExpand} aria-label={id + ' 화면 크게 보기'} title="크게 보기"><Expand size={14} /></button>}
  </figure>;
}

/** 크게 보기: 앱 창을 채우고, 화면이 여러 개면 탭으로 고른다. 전체 화면 버튼은 모니터 전체를 채운다. */
function Viewer({ messageId, ids, selected, onSelect, onClose }: { messageId: string; ids: string[]; selected: string; onSelect: (id: string) => void; onClose: () => void }) {
  const root = useRef<HTMLDivElement>(null);
  useEffect(() => {
    // Esc는 검사 중지 단축키이기도 하다. 크게 보기가 열려 있을 때는 닫기만 한다.
    const key = (event: KeyboardEvent) => { if (event.key === 'Escape' && !document.fullscreenElement) { event.stopImmediatePropagation(); event.preventDefault(); onClose(); } };
    window.addEventListener('keydown', key, { capture: true });
    return () => window.removeEventListener('keydown', key, { capture: true });
  }, [onClose]);
  useEffect(() => { if (!ids.includes(selected) && ids.length) onSelect(ids[0]); }, [ids, selected, onSelect]);
  return createPortal(<div className="live-viewer" ref={root} role="dialog" aria-label="실시간 탐색 화면 크게 보기">
    <div className="live-viewer-bar">
      <div className="live-viewer-tabs">{ids.map(id => <button key={id} className={id === selected ? 'active' : ''} onClick={() => onSelect(id)}>{id}</button>)}</div>
      <button className="live-viewer-button" onClick={() => void (document.fullscreenElement ? document.exitFullscreen() : root.current?.requestFullscreen())} aria-label="전체 화면"><Maximize2 size={15} /></button>
      <button className="live-viewer-button" onClick={onClose} aria-label="크게 보기 닫기"><X size={17} /></button>
    </div>
    <div className="live-viewer-stage">{ids.includes(selected) ? <Screen messageId={messageId} id={selected} large /> : <p>화면이 닫혔습니다</p>}</div>
  </div>, document.body);
}

export default function LiveScreens({ messageId }: { messageId: string }) {
  const ids = useSyncExternalStore(listener => liveScreens.onList(messageId, listener), () => liveScreens.ids(messageId));
  const [expanded, setExpanded] = useState<string | null>(null);
  if (!ids.length && !expanded) return null;
  return <>
    {!!ids.length && <div className="agent-live-screens" aria-label="실시간 탐색 화면">
      {ids.map(id => <Screen key={id} messageId={messageId} id={id} onExpand={() => setExpanded(id)} />)}
    </div>}
    {expanded && <Viewer messageId={messageId} ids={ids} selected={expanded} onSelect={setExpanded} onClose={() => setExpanded(null)} />}
  </>;
}
