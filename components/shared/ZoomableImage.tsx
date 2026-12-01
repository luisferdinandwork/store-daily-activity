'use client';
// components/shared/ZoomableImage.tsx
//
// An image inside a clipped stage that can be zoomed and moved — for checking a
// receipt photo in detail. Mouse wheel zooms towards the cursor, drag pans once
// zoomed, double-click toggles zoom, and the toolbar has +, −, rotate and reset.
// On a phone: two-finger pinch zooms around the fingers, double-tap toggles zoom,
// one finger pans once zoomed. The stage fills whatever box the parent gives it
// (it needs a height).

import { useCallback, useEffect, useRef, useState, useSyncExternalStore } from 'react';
import { ImageOff, Maximize2, RotateCw, ZoomIn, ZoomOut } from 'lucide-react';
import { cn } from '@/lib/utils';

const MIN_SCALE = 1;
const MAX_SCALE = 8;
const BUTTON_STEP = 1.5;
const DOUBLE_CLICK_SCALE = 3;

interface View {
  scale: number;
  x: number;
  y: number;
  /** Quarter turns, clockwise. */
  turns: number;
}

const FIT: View = { scale: 1, x: 0, y: 0, turns: 0 };

const clamp = (n: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, n));

/** True on a touch-first device (phone / tablet) — picks the zoom hint's wording. */
const COARSE = '(pointer: coarse)';
function subscribeCoarse(onChange: () => void) {
  const mq = window.matchMedia?.(COARSE);
  mq?.addEventListener('change', onChange);
  return () => mq?.removeEventListener('change', onChange);
}
const coarseSnapshot = () => window.matchMedia?.(COARSE).matches ?? false;
const coarseServerSnapshot = () => false;

export function ZoomableImage({
  src,
  alt,
  className,
  onError,
}: {
  src: string;
  alt: string;
  className?: string;
  /** Called once when the photo can't be loaded (the stage shows its own "Foto tidak bisa dimuat"). */
  onError?: () => void;
}) {
  const stageRef = useRef<HTMLDivElement>(null);
  const [view, setView] = useState<View>(FIT);
  const [broken, setBroken] = useState(false);
  const [dragging, setDragging] = useState(false);
  const touchDevice = useSyncExternalStore(subscribeCoarse, coarseSnapshot, coarseServerSnapshot);
  const drag = useRef<{ px: number; py: number; x: number; y: number } | null>(null);
  // Fingers on the stage, and the pinch that started when the second one landed.
  const pointers = useRef(new Map<number, { x: number; y: number }>());
  const pinch = useRef<{ dist: number; midX: number; midY: number; view: View } | null>(null);
  const lastTap = useRef<{ t: number; x: number; y: number } | null>(null);
  const lastPointerType = useRef<string>('mouse');

  // Zoom around a point given relative to the stage's centre, keeping the image
  // point under it where it was.
  const zoomAt = useCallback((factor: number | ((s: number) => number), cx: number, cy: number) => {
    setView((v) => {
      const next = clamp(typeof factor === 'function' ? factor(v.scale) : v.scale * factor, MIN_SCALE, MAX_SCALE);
      if (next === v.scale) return v;
      if (next === MIN_SCALE) return { ...v, scale: MIN_SCALE, x: 0, y: 0 };
      const k = next / v.scale;
      return { ...v, scale: next, x: cx - (cx - v.x) * k, y: cy - (cy - v.y) * k };
    });
  }, []);

  // React's onWheel is passive, so it can't stop the page from scrolling —
  // attach a native non-passive listener instead.
  useEffect(() => {
    const el = stageRef.current;
    if (!el) return;
    const onWheel = (e: WheelEvent) => {
      e.preventDefault();
      const r = el.getBoundingClientRect();
      const cx = e.clientX - r.left - r.width / 2;
      const cy = e.clientY - r.top - r.height / 2;
      zoomAt(Math.exp(-e.deltaY * 0.0015), cx, cy);
    };
    el.addEventListener('wheel', onWheel, { passive: false });
    return () => el.removeEventListener('wheel', onWheel);
  }, [zoomAt]);

  /** A point relative to the stage's centre. */
  function stagePoint(clientX: number, clientY: number) {
    const r = stageRef.current?.getBoundingClientRect();
    return r ? { x: clientX - r.left - r.width / 2, y: clientY - r.top - r.height / 2 } : { x: 0, y: 0 };
  }

  function startPinch() {
    const [a, b] = [...pointers.current.values()];
    const mid = stagePoint((a.x + b.x) / 2, (a.y + b.y) / 2);
    pinch.current = { dist: Math.hypot(a.x - b.x, a.y - b.y) || 1, midX: mid.x, midY: mid.y, view };
    drag.current = null;
  }

  function onPointerDown(e: React.PointerEvent<HTMLDivElement>) {
    lastPointerType.current = e.pointerType;
    if (e.pointerType === 'mouse' && e.button !== 0) return;
    e.currentTarget.setPointerCapture(e.pointerId);
    pointers.current.set(e.pointerId, { x: e.clientX, y: e.clientY });
    if (pointers.current.size === 2) { startPinch(); setDragging(true); return; }
    if (view.scale <= MIN_SCALE || pointers.current.size > 2) return;
    drag.current = { px: e.clientX, py: e.clientY, x: view.x, y: view.y };
    setDragging(true);
  }

  function onPointerMove(e: React.PointerEvent<HTMLDivElement>) {
    if (pointers.current.has(e.pointerId)) pointers.current.set(e.pointerId, { x: e.clientX, y: e.clientY });
    const p = pinch.current;
    if (p && pointers.current.size >= 2) {
      const [a, b] = [...pointers.current.values()];
      const mid = stagePoint((a.x + b.x) / 2, (a.y + b.y) / 2);
      const next = clamp(p.view.scale * (Math.hypot(a.x - b.x, a.y - b.y) / p.dist), MIN_SCALE, MAX_SCALE);
      const k = next / p.view.scale;
      setView(
        next === MIN_SCALE
          ? { ...p.view, scale: MIN_SCALE, x: 0, y: 0 }
          : { ...p.view, scale: next, x: mid.x - (p.midX - p.view.x) * k, y: mid.y - (p.midY - p.view.y) * k },
      );
      return;
    }
    const d = drag.current;
    if (!d) return;
    setView((v) => ({ ...v, x: d.x + e.clientX - d.px, y: d.y + e.clientY - d.py }));
  }

  function endDrag(e: React.PointerEvent<HTMLDivElement>) {
    const wasPinching = pinch.current !== null;
    pointers.current.delete(e.pointerId);
    if (pointers.current.size < 2) pinch.current = null;
    // One finger still down after a pinch: carry on panning from where it is.
    const rest = [...pointers.current.values()][0];
    if (rest && wasPinching) {
      drag.current = { px: rest.x, py: rest.y, x: view.x, y: view.y };
      return;
    }
    drag.current = null;
    setDragging(false);

    // Double-tap (touch / pen): the browser's own dblclick is unreliable with touch-none.
    if (e.type === 'pointerup' && e.pointerType !== 'mouse' && !wasPinching) {
      const now = Date.now();
      const prev = lastTap.current;
      if (prev && now - prev.t < 300 && Math.hypot(prev.x - e.clientX, prev.y - e.clientY) < 30) {
        lastTap.current = null;
        const pt = stagePoint(e.clientX, e.clientY);
        zoomAt((s) => (s > MIN_SCALE ? MIN_SCALE : DOUBLE_CLICK_SCALE), pt.x, pt.y);
      } else {
        lastTap.current = { t: now, x: e.clientX, y: e.clientY };
      }
    }
  }

  function onDoubleClick(e: React.MouseEvent<HTMLDivElement>) {
    if (lastPointerType.current !== 'mouse') return; // handled as a double-tap
    const r = e.currentTarget.getBoundingClientRect();
    const cx = e.clientX - r.left - r.width / 2;
    const cy = e.clientY - r.top - r.height / 2;
    zoomAt((s) => (s > MIN_SCALE ? MIN_SCALE : DOUBLE_CLICK_SCALE), cx, cy);
  }

  const zoomed = view.scale > MIN_SCALE;

  return (
    <div className={cn('relative flex min-h-0 flex-col bg-slate-900', className)}>
      <div
        ref={stageRef}
        onPointerDown={onPointerDown}
        onPointerMove={onPointerMove}
        onPointerUp={endDrag}
        onPointerCancel={endDrag}
        onDoubleClick={onDoubleClick}
        className={cn(
          'relative flex min-h-0 flex-1 touch-none select-none items-center justify-center overflow-hidden',
          zoomed ? (dragging ? 'cursor-grabbing' : 'cursor-grab') : 'cursor-zoom-in',
        )}
      >
        {broken ? (
          <div className="flex flex-col items-center gap-2 text-slate-400">
            <ImageOff className="h-10 w-10" />
            <p className="text-sm">Foto tidak bisa dimuat</p>
          </div>
        ) : (
          // eslint-disable-next-line @next/next/no-img-element
          <img
            src={src}
            alt={alt}
            draggable={false}
            onError={() => { setBroken(true); onError?.(); }}
            style={{
              transform: `translate(${view.x}px, ${view.y}px) scale(${view.scale}) rotate(${view.turns * 90}deg)`,
              transition: dragging ? 'none' : 'transform 120ms ease-out',
            }}
            className="max-h-full max-w-full object-contain will-change-transform"
          />
        )}
      </div>

      {!broken && (
        <div className="pointer-events-none absolute inset-x-0 bottom-3 flex justify-center">
          <div className="pointer-events-auto flex items-center gap-0.5 rounded-full bg-black/60 p-1 text-white shadow-lg backdrop-blur">
            <ToolButton label="Perkecil" onClick={() => zoomAt(1 / BUTTON_STEP, 0, 0)} disabled={view.scale <= MIN_SCALE}>
              <ZoomOut className="h-4 w-4" />
            </ToolButton>
            <span className="w-12 text-center text-xs font-semibold tabular-nums">{Math.round(view.scale * 100)}%</span>
            <ToolButton label="Perbesar" onClick={() => zoomAt(BUTTON_STEP, 0, 0)} disabled={view.scale >= MAX_SCALE}>
              <ZoomIn className="h-4 w-4" />
            </ToolButton>
            <span className="mx-1 h-4 w-px bg-white/20" />
            <ToolButton label="Putar" onClick={() => setView((v) => ({ ...v, turns: (v.turns + 1) % 4 }))}>
              <RotateCw className="h-4 w-4" />
            </ToolButton>
            <ToolButton label="Sesuaikan layar" onClick={() => setView(FIT)} disabled={!zoomed && view.turns === 0}>
              <Maximize2 className="h-4 w-4" />
            </ToolButton>
          </div>
        </div>
      )}

      {!broken && !zoomed && (
        <p className="pointer-events-none absolute left-3 top-3 rounded-full bg-black/50 px-2.5 py-1 text-[11px] text-white/80">
          {touchDevice ? 'Cubit atau ketuk dua kali untuk zoom' : 'Scroll atau klik dua kali untuk zoom'}
        </p>
      )}
    </div>
  );
}

function ToolButton({
  label,
  onClick,
  disabled,
  children,
}: {
  label: string;
  onClick: () => void;
  disabled?: boolean;
  children: React.ReactNode;
}) {
  return (
    <button
      type="button"
      title={label}
      aria-label={label}
      onClick={onClick}
      disabled={disabled}
      className="flex h-8 w-8 items-center justify-center rounded-full transition-colors hover:bg-white/15 disabled:opacity-30 disabled:hover:bg-transparent"
    >
      {children}
    </button>
  );
}
