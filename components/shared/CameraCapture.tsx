'use client';
// components/shared/CameraCapture.tsx
// ─────────────────────────────────────────────────────────────────────────────
// Full-screen, camera-only photo capture. This is the ONE way photos get into
// the app — there is no fallback to the OS file/gallery picker, by design.
// It replaces every `<input type="file" capture="environment">` in the tasks,
// petty cash, and issue-report flows.
//
// Flow: live preview → (optional self-timer countdown) → shutter → frozen
// preview (retake / use photo) → onCapture.
//
// Mirroring: the LIVE preview is flipped horizontally whenever the front
// ("user") camera is active — a natural selfie-mirror feel — and this follows
// the camera the user actually switched to, not just the initial prop. The
// SAVED photo is flipped the same way for the front camera, so what's stored
// matches what the user saw on screen (see useCameraCapture.capture()). The
// back camera is never flipped.
//
// Framing: the video uses object-contain (not object-cover), so the full
// camera frame is always shown letterboxed rather than cropped/zoomed into —
// true for the front and back camera alike. The header and controls switch
// from a top/bottom bar to a left/right rail on `landscape:` (Tailwind's
// built-in orientation variant) so turning the phone sideways gives the
// video strip more room instead of squeezing it between two full-width bars.
//
// Lighting + timer (2026-12-03): beside the shutter sit two buttons, each
// opening a small panel over the bottom of the picture —
//  - **Cahaya**: a brightness slider (−2 … +2 EV, Reset). The hook uses the
//    camera's exposure compensation where it can, else a software gain that
//    the preview and the saved photo share.
//  - **Timer**: Off · 3 · 5 · 10 detik. The countdown buzzes each second
//    where the phone allows (navigator.vibrate) and can be cancelled by a tap.
// The header's flash button is the rear torch (only where the camera has
// one) or, on the front camera, a white "screen flash" shown for a moment
// while the photo is taken.
// ─────────────────────────────────────────────────────────────────────────────

import { useEffect, useRef, useState } from 'react';
import {
  CameraOff, Check, Flashlight, FlashlightOff, Loader2, RotateCcw, Sun, SwitchCamera, Timer, TimerOff, X, Zap, ZapOff,
} from 'lucide-react';
import { cn } from '@/lib/utils';
import { useCameraCapture, type CameraFacingMode } from '@/lib/hooks/useCameraCapture';

const TIMER_OPTIONS = [0, 3, 5, 10] as const;
/** How long the front camera's white screen shows before the frame is grabbed (lets exposure settle). */
const SCREEN_FLASH_MS = 450;

type Panel = 'light' | 'timer' | null;

function formatEv(ev: number): string {
  if (Math.abs(ev) < 0.05) return '0';
  const text = Math.abs(ev).toLocaleString('id-ID', { maximumFractionDigits: 1, minimumFractionDigits: 1 });
  return `${ev > 0 ? '+' : '−'}${text}`;
}

function wait(ms: number) {
  return new Promise<void>(resolve => setTimeout(resolve, ms));
}

interface CameraCaptureProps {
  open: boolean;
  onClose: () => void;
  onCapture: (file: File) => void;
  facingMode?: CameraFacingMode;
  allowSwitchCamera?: boolean;
  title?: string;
}

export default function CameraCapture({
  open, onClose, onCapture, facingMode = 'environment', allowSwitchCamera = true, title,
}: CameraCaptureProps) {
  const {
    videoRef, status, error, facingMode: liveFacingMode, start, stop, switchCamera, capture,
    exposure, exposureControl, setExposure, previewFilter, torchSupported, torchOn, setTorch,
  } = useCameraCapture();
  const [preview, setPreview] = useState<{ file: File; url: string } | null>(null);
  const [capturing, setCapturing] = useState(false);
  const [panel, setPanel] = useState<Panel>(null);
  // Front camera only: light the face with a white screen while the photo is taken.
  const [screenFlash, setScreenFlash] = useState(false);
  const [flashing, setFlashing] = useState(false);

  // Self-timer: seconds to wait after pressing the shutter (0 = off).
  const [timerSec, setTimerSec] = useState<number>(0);
  const [countdown, setCountdown] = useState<number | null>(null);
  const countdownTimer = useRef<ReturnType<typeof setInterval> | null>(null);

  function clearCountdown() {
    if (countdownTimer.current) {
      clearInterval(countdownTimer.current);
      countdownTimer.current = null;
    }
    setCountdown(null);
  }

  // Start/stop the stream as the modal opens/closes.
  useEffect(() => {
    if (open) {
      void start(facingMode);
    } else {
      stop();
      clearCountdown();
      setPanel(null);
      setFlashing(false);
      setPreview(p => {
        if (p) URL.revokeObjectURL(p.url);
        return null;
      });
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);

  // Lock body scroll while open, same as ChecklistPhotoModal.
  useEffect(() => {
    if (!open) return;
    const prev = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    return () => { document.body.style.overflow = prev; };
  }, [open]);

  // Always clear a running countdown interval on unmount.
  useEffect(() => () => {
    if (countdownTimer.current) clearInterval(countdownTimer.current);
  }, []);

  if (!open) return null;

  const frontCamera = liveFacingMode === 'user';

  async function doCapture() {
    setCapturing(true);
    try {
      const useScreenFlash = frontCamera && screenFlash;
      if (useScreenFlash) {
        setFlashing(true);
        await wait(SCREEN_FLASH_MS);
      }
      const file = await capture();
      if (useScreenFlash) setFlashing(false);
      if (file) {
        setPreview({ file, url: URL.createObjectURL(file) });
        stop();
      }
    } finally {
      setFlashing(false);
      setCapturing(false);
    }
  }

  function buzz() {
    try { navigator.vibrate?.(40); } catch { /* not on this phone */ }
  }

  function handleShutter() {
    setPanel(null);
    if (timerSec <= 0) {
      void doCapture();
      return;
    }
    let remaining = timerSec;
    setCountdown(remaining);
    buzz();
    countdownTimer.current = setInterval(() => {
      remaining -= 1;
      if (remaining <= 0) {
        clearCountdown();
        void doCapture();
      } else {
        setCountdown(remaining);
        buzz();
      }
    }, 1000);
  }

  function togglePanel(next: Exclude<Panel, null>) {
    setPanel(p => (p === next ? null : next));
  }

  function handleFlash() {
    if (frontCamera) setScreenFlash(v => !v);
    else void setTorch(!torchOn);
  }

  function handleRetake() {
    clearCountdown();
    setPanel(null);
    setPreview(p => {
      if (p) URL.revokeObjectURL(p.url);
      return null;
    });
    void start(liveFacingMode);
  }

  function handleUsePhoto() {
    if (!preview) return;
    onCapture(preview.file);
    URL.revokeObjectURL(preview.url);
    setPreview(null);
  }

  function handleClose() {
    clearCountdown();
    setPanel(null);
    stop();
    setPreview(p => {
      if (p) URL.revokeObjectURL(p.url);
      return null;
    });
    onClose();
  }

  const counting = countdown !== null;
  const showCameraControls = status === 'streaming' && !preview && !counting;
  // Front: the screen flash always works. Rear: only when the camera has a torch.
  const flashAvailable = frontCamera || torchSupported;
  const flashOn = frontCamera ? screenFlash : torchOn;
  const exposureChanged = Math.abs(exposure) >= 0.05;

  return (
    <div
      className="fixed inset-0 z-[70] flex flex-col bg-black landscape:flex-row"
      role="dialog"
      aria-modal="true"
      aria-label={title ?? 'Ambil foto'}
    >
      {/* Header — a top bar in portrait, a left rail in landscape so the video keeps the wide space */}
      <div
        className={cn(
          'flex items-center justify-between px-4 pb-3 pt-[calc(0.75rem+env(safe-area-inset-top))]',
          'landscape:h-full landscape:w-16 landscape:flex-col landscape:justify-start landscape:gap-4',
          'landscape:px-0 landscape:pb-3 landscape:pt-[calc(0.75rem+env(safe-area-inset-top))] landscape:pl-[env(safe-area-inset-left)]',
        )}
      >
        <button
          type="button"
          onClick={handleClose}
          aria-label="Tutup kamera"
          className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-white/10 text-white active:scale-95"
        >
          <X className="h-5 w-5" />
        </button>
        {title && (
          <p className="max-w-[45%] truncate text-sm font-semibold text-white landscape:max-w-[56px] landscape:text-center landscape:text-[10px] landscape:leading-tight">
            {title}
          </p>
        )}

        <div className="flex items-center gap-2 landscape:flex-col">
          {showCameraControls && flashAvailable && (
            <button
              type="button"
              onClick={handleFlash}
              aria-pressed={flashOn}
              aria-label={frontCamera
                ? (flashOn ? 'Matikan flash layar' : 'Nyalakan flash layar')
                : (flashOn ? 'Matikan senter' : 'Nyalakan senter')}
              className={cn(
                'flex h-9 w-9 items-center justify-center rounded-full active:scale-95',
                flashOn ? 'bg-amber-300 text-black' : 'bg-white/10 text-white',
              )}
            >
              {frontCamera
                ? (flashOn ? <Zap className="h-5 w-5" /> : <ZapOff className="h-5 w-5" />)
                : (flashOn ? <Flashlight className="h-5 w-5" /> : <FlashlightOff className="h-5 w-5" />)}
            </button>
          )}
          {allowSwitchCamera && showCameraControls ? (
            <button
              type="button"
              onClick={switchCamera}
              aria-label="Ganti kamera"
              className="flex h-9 w-9 items-center justify-center rounded-full bg-white/10 text-white active:scale-95"
            >
              <SwitchCamera className="h-5 w-5" />
            </button>
          ) : (
            <div className="h-9 w-9" aria-hidden="true" />
          )}
        </div>
      </div>

      {/* Viewport */}
      <div className="relative flex-1 overflow-hidden bg-black">
        {preview ? (
          // eslint-disable-next-line @next/next/no-img-element
          <img src={preview.url} alt="Hasil foto" className="h-full w-full object-contain" />
        ) : (
          <video
            ref={videoRef}
            autoPlay
            playsInline
            muted
            style={previewFilter ? { filter: previewFilter } : undefined}
            className={cn('h-full w-full object-contain', liveFacingMode === 'user' && 'scale-x-[-1]')}
          />
        )}

        {/* Cahaya / Timer panel — over the bottom of the picture, right above the shutter */}
        {showCameraControls && panel && (
          <div className="absolute inset-x-0 bottom-0 z-20 p-3">
            <div className="mx-auto max-w-sm rounded-2xl bg-black/70 p-3 text-white backdrop-blur-sm">
              {panel === 'light' ? (
                <>
                  <div className="flex items-center justify-between gap-2">
                    <p className="flex items-center gap-1.5 text-xs font-bold">
                      <Sun className="h-4 w-4" />
                      Kecerahan
                      <span className="tabular-nums text-white/70">{exposureChanged ? `${formatEv(exposure)} EV` : 'Otomatis'}</span>
                    </p>
                    <button
                      type="button"
                      onClick={() => setExposure(0)}
                      disabled={!exposureChanged}
                      className="rounded-full bg-white/15 px-3 py-1 text-[11px] font-bold disabled:opacity-40 active:scale-95"
                    >
                      Reset
                    </button>
                  </div>
                  <div className="mt-2 flex items-center gap-2">
                    <Sun className="h-3.5 w-3.5 shrink-0 text-white/60" aria-hidden="true" />
                    <input
                      type="range"
                      min={exposureControl.min}
                      max={exposureControl.max}
                      step={exposureControl.step}
                      value={exposure}
                      onChange={e => setExposure(Number(e.target.value))}
                      aria-label="Kecerahan"
                      className="h-8 w-full cursor-pointer accent-white"
                    />
                    <Sun className="h-5 w-5 shrink-0" aria-hidden="true" />
                  </div>
                  <p className="mt-1 text-[11px] leading-snug text-white/60">
                    Geser ke kanan bila foto terlalu gelap, ke kiri bila terlalu terang.
                  </p>
                </>
              ) : (
                <>
                  <p className="flex items-center gap-1.5 text-xs font-bold">
                    <Timer className="h-4 w-4" />
                    Timer
                  </p>
                  <div className="mt-2 grid grid-cols-4 gap-2">
                    {TIMER_OPTIONS.map(sec => (
                      <button
                        key={sec}
                        type="button"
                        onClick={() => { setTimerSec(sec); setPanel(null); }}
                        aria-pressed={timerSec === sec}
                        className={cn(
                          'h-10 rounded-xl text-xs font-bold active:scale-95',
                          timerSec === sec ? 'bg-white text-black' : 'bg-white/15 text-white',
                        )}
                      >
                        {sec === 0 ? 'Off' : `${sec} dtk`}
                      </button>
                    ))}
                  </div>
                </>
              )}
            </div>
          </div>
        )}

        {status === 'starting' && !preview && (
          <div className="absolute inset-0 flex items-center justify-center">
            <Loader2 className="h-8 w-8 animate-spin text-white" />
          </div>
        )}

        {/* Self-timer countdown — tap anywhere to cancel */}
        {counting && (
          <button
            type="button"
            onClick={clearCountdown}
            aria-label="Batalkan timer"
            className="absolute inset-0 z-10 flex flex-col items-center justify-center gap-3"
          >
            <span
              key={countdown}
              className="flex h-28 w-28 animate-[camera-tick_1s_ease-out] items-center justify-center rounded-full bg-black/55 text-6xl font-bold tabular-nums text-white"
            >
              {countdown}
            </span>
            <span className="rounded-full bg-black/55 px-3 py-1 text-xs font-semibold text-white/90">Ketuk untuk batal</span>
          </button>
        )}

        {status === 'error' && (
          <div className="absolute inset-0 flex flex-col items-center justify-center gap-3 px-8 text-center">
            <CameraOff className="h-10 w-10 text-white/70" />
            <p className="text-sm text-white/90">{error}</p>
            <button
              type="button"
              onClick={() => start(facingMode)}
              className="rounded-xl bg-white px-4 py-2 text-xs font-bold text-black active:scale-95"
            >
              Coba lagi
            </button>
          </div>
        )}
      </div>

      {/* Front-camera screen flash: the whole screen goes white while the frame is grabbed */}
      {flashing && <div className="pointer-events-none fixed inset-0 z-[80] bg-white" aria-hidden="true" />}

      {/* Controls — a bottom bar in portrait, a right rail in landscape */}
      <div
        className={cn(
          'flex items-center justify-center gap-4 px-6 pb-[calc(1.5rem+env(safe-area-inset-bottom))] pt-4',
          'landscape:h-full landscape:w-36 landscape:flex-col landscape:justify-center landscape:gap-3',
          'landscape:px-3 landscape:py-6 landscape:pr-[calc(0.75rem+env(safe-area-inset-right))]',
        )}
      >
        {preview ? (
          <>
            <button
              type="button"
              onClick={handleRetake}
              className="flex h-12 w-full flex-1 max-w-[160px] items-center justify-center gap-1.5 rounded-full border border-white/30 text-xs font-bold text-white active:scale-[0.98] landscape:max-w-none landscape:flex-none"
            >
              <RotateCcw className="h-4 w-4" />
              Ambil Ulang
            </button>
            <button
              type="button"
              onClick={handleUsePhoto}
              className="flex h-12 w-full flex-1 max-w-[200px] items-center justify-center gap-1.5 rounded-full bg-white text-xs font-bold text-black active:scale-[0.98] landscape:max-w-none landscape:flex-none"
            >
              <Check className="h-4 w-4" strokeWidth={3} />
              Gunakan Foto
            </button>
          </>
        ) : (
          <>
            <SideButton
              label="Cahaya"
              active={panel === 'light' || exposureChanged}
              open={panel === 'light'}
              hidden={!showCameraControls}
              onClick={() => togglePanel('light')}
              badge={exposureChanged ? formatEv(exposure) : null}
            >
              <Sun className="h-5 w-5" />
            </SideButton>
            <button
              type="button"
              onClick={handleShutter}
              disabled={status !== 'streaming' || capturing || counting}
              aria-label={timerSec > 0 ? `Ambil foto dengan timer ${timerSec} detik` : 'Ambil foto'}
              className="flex h-16 w-16 shrink-0 items-center justify-center rounded-full border-4 border-white/80 disabled:opacity-40"
            >
              {capturing
                ? <Loader2 className="h-6 w-6 animate-spin text-white" />
                : <span className="h-12 w-12 rounded-full bg-white" />}
            </button>
            <SideButton
              label="Timer"
              active={panel === 'timer' || timerSec > 0}
              open={panel === 'timer'}
              hidden={!showCameraControls}
              onClick={() => togglePanel('timer')}
              badge={timerSec > 0 ? `${timerSec}s` : null}
            >
              {timerSec > 0 ? <Timer className="h-5 w-5" /> : <TimerOff className="h-5 w-5" />}
            </SideButton>
          </>
        )}
      </div>
    </div>
  );
}

/** A round button beside the shutter (Cahaya / Timer); keeps its space while hidden so the shutter stays centred. */
function SideButton({
  label, active, open, hidden, onClick, badge, children,
}: {
  label: string;
  active: boolean;
  open: boolean;
  hidden: boolean;
  onClick: () => void;
  badge: string | null;
  children: React.ReactNode;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      aria-expanded={open}
      aria-label={badge ? `${label} (${badge})` : label}
      className={cn(
        'flex w-16 shrink-0 flex-col items-center gap-1 text-white active:scale-95',
        hidden && 'invisible',
      )}
    >
      <span
        className={cn(
          'relative flex h-11 w-11 items-center justify-center rounded-full',
          open ? 'bg-white text-black' : active ? 'bg-white/25' : 'bg-white/10',
        )}
      >
        {children}
        {badge && (
          <span className="absolute -right-1.5 -top-1 rounded-full bg-amber-300 px-1 text-[10px] font-bold leading-4 tabular-nums text-black">
            {badge}
          </span>
        )}
      </span>
      <span className="text-[10px] font-semibold text-white/80">{label}</span>
    </button>
  );
}
