'use client';
// lib/hooks/useCameraCapture.ts
//
// Wraps getUserMedia so the app can capture a photo directly from the device
// camera without ever handing control to the OS file/gallery picker. Used by
// components/shared/CameraCapture.tsx — not meant to be used standalone.
//
// Lighting (2026-12-03): a brightness control in EV and the rear torch.
//  - Brightness uses the camera's own exposure compensation when the browser
//    exposes it (Chrome on Android) — the sensor really takes a lighter /
//    darker picture. Elsewhere (Safari, most WebViews) it falls back to a
//    software gain: the preview gets a CSS brightness() filter and capture()
//    multiplies the saved pixels by the same factor, so the photo matches the
//    preview either way.
//  - The torch is only offered when the active track reports `torch` (rear
//    camera on Android). The front camera's "flash" is a white screen drawn
//    by CameraCapture, not here.

import { useCallback, useEffect, useRef, useState } from 'react';

export type CameraFacingMode = 'environment' | 'user';
export type CameraStatus = 'idle' | 'starting' | 'streaming' | 'error';

// Long edge cap for a saved photo. Well above what a receipt or any task
// photo needs to stay legible (document-scanner apps typically target
// 1500-2000px on the long edge for small print) — downscaling to this does
// most of the work in staying under MAX_FILE_SIZE_BYTES; the JPEG quality
// step-down in capture() below is just a safety net on top of it.
const MAX_DIMENSION = 1920;
const MAX_FILE_SIZE_BYTES = 1_000_000;
// Never step down further than this — below it, small receipt print starts
// turning to mush before file size buys much more headroom.
const MIN_JPEG_QUALITY = 0.5;

// A single orientation-independent resolution hint. Earlier this swapped to
// a tall {1080, 1920} "ideal" whenever the device was held in portrait, on
// the theory that it would nudge the browser into handing back an
// already-rotated frame. In practice mobile browsers already rotate the
// live frame to match how the phone is physically held on their own —
// requesting a non-native aspect ratio just made some devices satisfy the
// constraint by digitally cropping into the sensor image instead (the
// reported "zoom in" behaviour, on both the front and back camera). Letting
// the platform pick its native aspect for the requested facing mode avoids
// that crop entirely; the live preview and captured photo are sized to fit
// whatever the camera actually returns (see CameraCapture's object-contain
// video/canvas layout).
const IDEAL_DIMENSIONS = { width: 1920, height: 1080 };

/** The brightness range the UI offers, in EV, whatever the camera allows beyond it. */
export const EXPOSURE_UI_LIMIT = 2;
const SOFTWARE_EXPOSURE_STEP = 0.1;

/** Software brightness: ±2 EV maps to ×0.5 … ×2 (half a stop of gain per EV keeps +2 from blowing out). */
export function softwareGain(ev: number): number {
  return Math.pow(2, ev / 2);
}

export interface ExposureControl {
  /** `hardware` = the camera's exposure compensation; `software` = a gain on the picture. */
  mode: 'hardware' | 'software';
  min: number;
  max: number;
  step: number;
}

/** Camera capabilities that lib.dom doesn't type yet. */
interface ExtendedCapabilities {
  exposureCompensation?: { min?: number; max?: number; step?: number };
  torch?: boolean;
}

const SOFTWARE_EXPOSURE: ExposureControl = {
  mode: 'software', min: -EXPOSURE_UI_LIMIT, max: EXPOSURE_UI_LIMIT, step: SOFTWARE_EXPOSURE_STEP,
};

function exposureFromCaps(caps: ExtendedCapabilities): ExposureControl {
  const ec = caps.exposureCompensation;
  if (!ec || typeof ec.min !== 'number' || typeof ec.max !== 'number') return SOFTWARE_EXPOSURE;
  const min = Math.max(ec.min, -EXPOSURE_UI_LIMIT);
  const max = Math.min(ec.max, EXPOSURE_UI_LIMIT);
  // A camera that reports a token range (or none around 0) is no better than the gain.
  if (max - min < 1 || min > 0 || max < 0) return SOFTWARE_EXPOSURE;
  const step = ec.step && ec.step > 0 ? Math.max(ec.step, 0.05) : SOFTWARE_EXPOSURE_STEP;
  return { mode: 'hardware', min, max, step };
}

/** Multiply every RGB value by `gain` (same maths as CSS brightness()). */
function applyGain(ctx: CanvasRenderingContext2D, w: number, h: number, gain: number) {
  const lut = new Uint8ClampedArray(256);
  for (let i = 0; i < 256; i++) lut[i] = Math.round(i * gain);
  const img = ctx.getImageData(0, 0, w, h);
  const d = img.data;
  for (let i = 0; i < d.length; i += 4) {
    d[i] = lut[d[i]];
    d[i + 1] = lut[d[i + 1]];
    d[i + 2] = lut[d[i + 2]];
  }
  ctx.putImageData(img, 0, 0);
}

function canvasToBlob(canvas: HTMLCanvasElement, quality: number): Promise<Blob | null> {
  return new Promise((resolve) => canvas.toBlob((b) => resolve(b), 'image/jpeg', quality));
}

export function useCameraCapture() {
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const trackRef = useRef<MediaStreamTrack | null>(null);
  /** Bumped by every start()/stop() so an older, still-awaiting start() knows it was superseded. */
  const runId = useRef(0);
  /** Hardware exposure writes are serialised: one in flight, the latest wanted value queued. */
  const exposureWanted = useRef<number | null>(null);
  const exposureBusy = useRef(false);

  const [status, setStatus] = useState<CameraStatus>('idle');
  const [error, setError] = useState<string | null>(null);
  const [facingMode, setFacingMode] = useState<CameraFacingMode>('environment');
  const [exposureControl, setExposureControl] = useState<ExposureControl>(SOFTWARE_EXPOSURE);
  const [exposure, setExposureState] = useState(0);
  const [torchSupported, setTorchSupported] = useState(false);
  const [torchOn, setTorchOn] = useState(false);

  const resetLight = useCallback(() => {
    trackRef.current = null;
    exposureWanted.current = null;
    setExposureState(0);
    setExposureControl(SOFTWARE_EXPOSURE);
    setTorchSupported(false);
    setTorchOn(false);
  }, []);

  const stop = useCallback(() => {
    runId.current++;
    streamRef.current?.getTracks().forEach(track => track.stop());
    streamRef.current = null;
    resetLight();
    setStatus('idle');
  }, [resetLight]);

  const start = useCallback(async (mode: CameraFacingMode) => {
    const id = ++runId.current;
    const superseded = () => id !== runId.current;
    streamRef.current?.getTracks().forEach(track => track.stop());
    streamRef.current = null;
    resetLight();
    setStatus('starting');
    setError(null);

    if (!navigator.mediaDevices?.getUserMedia) {
      setError('Perangkat ini tidak mendukung akses kamera.');
      setStatus('error');
      return;
    }

    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        video: {
          facingMode: { ideal: mode },
          width: { ideal: IDEAL_DIMENSIONS.width },
          height: { ideal: IDEAL_DIMENSIONS.height },
        },
        audio: false,
      });
      if (superseded()) {
        // stop()/another start() came in while the permission prompt was open.
        stream.getTracks().forEach(t => t.stop());
        return;
      }
      streamRef.current = stream;
      const track = stream.getVideoTracks()[0] ?? null;
      trackRef.current = track;
      const caps = ((track?.getCapabilities?.() ?? {}) as unknown) as ExtendedCapabilities;
      setExposureControl(exposureFromCaps(caps));
      setTorchSupported(!!caps.torch);

      if (videoRef.current) {
        videoRef.current.srcObject = stream;
        await videoRef.current.play();
      }
      if (superseded()) return;
      setFacingMode(mode);
      setStatus('streaming');
    } catch (err) {
      if (superseded()) return; // an interrupted play() of a replaced stream isn't a failure
      const denied = err instanceof DOMException
        && (err.name === 'NotAllowedError' || err.name === 'PermissionDeniedError');
      setError(
        denied
          ? 'Izin kamera ditolak. Aktifkan akses kamera di pengaturan browser untuk melanjutkan.'
          : 'Tidak dapat mengakses kamera. Pastikan perangkat memiliki kamera yang tersedia.',
      );
      setStatus('error');
    }
  }, [resetLight]);

  /** Push the latest wanted exposure to the camera, one applyConstraints at a time. */
  const flushExposure = useCallback(async () => {
    if (exposureBusy.current) return;
    exposureBusy.current = true;
    try {
      while (exposureWanted.current !== null) {
        const ev = exposureWanted.current;
        exposureWanted.current = null;
        const track = trackRef.current;
        if (!track) break;
        try {
          await track.applyConstraints({ advanced: [{ exposureCompensation: ev }] } as unknown as MediaTrackConstraints);
        } catch {
          // The camera advertised it but refused it — fall back to the software gain from here on.
          exposureWanted.current = null;
          setExposureControl(SOFTWARE_EXPOSURE);
          break;
        }
      }
    } finally {
      exposureBusy.current = false;
    }
  }, []);

  /** Brightness in EV (0 = the camera's own auto exposure). */
  const setExposure = useCallback((ev: number) => {
    const clamped = Math.max(-EXPOSURE_UI_LIMIT, Math.min(EXPOSURE_UI_LIMIT, ev));
    setExposureState(clamped);
    if (exposureControl.mode === 'hardware') {
      exposureWanted.current = clamped;
      void flushExposure();
    }
  }, [exposureControl.mode, flushExposure]);

  const setTorch = useCallback(async (on: boolean) => {
    const track = trackRef.current;
    if (!track || !torchSupported) return;
    try {
      await track.applyConstraints({ advanced: [{ torch: on }] } as unknown as MediaTrackConstraints);
      setTorchOn(on);
    } catch {
      setTorchSupported(false);
      setTorchOn(false);
    }
  }, [torchSupported]);

  /** Software brightness factor in force (1 when the camera does it itself). */
  const gain = exposureControl.mode === 'software' && exposure !== 0 ? softwareGain(exposure) : 1;

  const switchCamera = useCallback(() => {
    void start(facingMode === 'environment' ? 'user' : 'environment');
  }, [facingMode, start]);

  const capture = useCallback((): Promise<File | null> => {
    const video = videoRef.current;
    if (!video || status !== 'streaming' || !video.videoWidth) return Promise.resolve(null);

    const scale = Math.min(1, MAX_DIMENSION / Math.max(video.videoWidth, video.videoHeight));
    const outW = Math.round(video.videoWidth * scale);
    const outH = Math.round(video.videoHeight * scale);

    const canvas = document.createElement('canvas');
    canvas.width = outW;
    canvas.height = outH;
    const ctx = canvas.getContext('2d');
    if (!ctx) return Promise.resolve(null);

    // Match what the user saw in the live preview: the front camera is
    // mirrored there for a natural "selfie" feel, so flip the saved frame
    // the same way. Only the front camera is flipped — the back camera is
    // saved as-is.
    if (facingMode === 'user') {
      ctx.translate(outW, 0);
      ctx.scale(-1, 1);
    }
    ctx.drawImage(video, 0, 0, outW, outH);
    if (gain !== 1) {
      ctx.setTransform(1, 0, 0, 1, 0, 0);
      applyGain(ctx, outW, outH, gain);
    }

    return (async () => {
      let quality = 0.85;
      let blob = await canvasToBlob(canvas, quality);
      while (blob && blob.size > MAX_FILE_SIZE_BYTES && quality > MIN_JPEG_QUALITY) {
        quality = Math.max(MIN_JPEG_QUALITY, quality - 0.1);
        blob = await canvasToBlob(canvas, quality);
      }
      if (!blob) return null;
      return new File([blob], `capture-${Date.now()}.jpg`, { type: 'image/jpeg' });
    })();
  }, [status, facingMode, gain]);

  useEffect(() => stop, [stop]);

  return {
    videoRef, status, error, facingMode, start, stop, switchCamera, capture,
    // Lighting
    exposure, exposureControl, setExposure,
    /** CSS filter for the live preview while the software gain is in use. */
    previewFilter: gain !== 1 ? `brightness(${gain.toFixed(3)})` : undefined,
    torchSupported, torchOn, setTorch,
  };
}
