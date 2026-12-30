/**
 * A TEAMMATE'S BOT IN 3D, turned by dragging or with the arrow keys.
 *
 * The flat drawing is there from the first frame and stays if 3D never arrives (no
 * WebGL, or the chunk did not load), so the space is never empty.
 */
import { useEffect, useRef, useState } from 'react';
import { BotDrawing } from './BotDrawing';
import { useBotFinish } from './finish-store';
import type { BotModelLook } from './bot-model';
import type { BotScene } from './stage-scene';
import './bots.css';

const TURN_STEP = .35;

export function BotStage({ look, label }: { look: Omit<BotModelLook, 'finish'>; label: string }) {
  const finish = useBotFinish();
  const host = useRef<HTMLDivElement>(null);
  const scene = useRef<BotScene | null>(null);
  const drag = useRef<number | null>(null);
  const [live, setLive] = useState(false);
  const { job, company, tier, effort } = look;
  const latest = useRef<BotModelLook>({ ...look, finish });
  latest.current = { job, company, tier, effort, finish };

  useEffect(() => {
    const box = host.current;
    if (!box) return undefined;
    let gone = false;
    let watch: ResizeObserver | null = null;
    void import('./stage-scene').then(({ openBotScene }) => {
      if (gone) return;
      const opened = openBotScene(box, { still: window.matchMedia?.('(prefers-reduced-motion: reduce)').matches ?? false });
      scene.current = opened;
      opened.show(latest.current);
      const fit = () => { if (box.clientWidth && box.clientHeight) opened.resize(box.clientWidth, box.clientHeight); };
      watch = new ResizeObserver(fit);
      watch.observe(box);
      fit();
      setLive(true);
    }).catch(() => { /* No 3D here: the drawing underneath is the picture. */ });
    return () => {
      gone = true;
      watch?.disconnect();
      scene.current?.dispose();
      scene.current = null;
    };
  }, []);

  useEffect(() => { scene.current?.show({ job, company, tier, effort, finish }); }, [job, company, tier, effort, finish, live]);

  return (
    <div
      ref={host}
      className="bot-stage"
      data-testid="bot-stage"
      data-live={live || undefined}
      role="img"
      aria-label={live ? `${label}. Drag, or use the arrow keys, to turn it.` : label}
      tabIndex={live ? 0 : undefined}
      onPointerDown={(e) => { if (live) { drag.current = e.clientX; e.currentTarget.setPointerCapture(e.pointerId); } }}
      onPointerMove={(e) => {
        if (drag.current === null) return;
        scene.current?.turn((e.clientX - drag.current) * .012);
        drag.current = e.clientX;
      }}
      onPointerUp={() => { drag.current = null; }}
      onPointerCancel={() => { drag.current = null; }}
      onKeyDown={(e) => {
        if (!live || (e.key !== 'ArrowLeft' && e.key !== 'ArrowRight')) return;
        e.preventDefault();
        scene.current?.turn(e.key === 'ArrowLeft' ? -TURN_STEP : TURN_STEP);
      }}
    >
      {live ? null : <BotDrawing job={job} company={company} tier={tier} effort={effort} />}
    </div>
  );
}
