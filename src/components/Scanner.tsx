/**
 * Lector de códigos de barras con la cámara.
 * Usa el lector nativo del navegador si existe (Android/Chrome) y si no ZXing (iPhone).
 * Abre la lente trasera principal (no el teleobjetivo ni el gran angular); si hay varias,
 * el botón 切换镜头 cambia de una a otra y el móvil recuerda la elegida.
 */
import { useEffect, useRef, useState } from "react";
import { listBackCameras, openCamera, refocus, saveCamera, savedCamera, tuneTrack, type CameraInfo } from "../lib/camera";
import { t } from "../lib/i18n";
import Icon from "./Icon";
import { createDedupe } from "../lib/scanDedupe";

interface Props {
  onCode: (code: string) => void;
  paused?: boolean;
  /** Imagen baja: deja sitio en la pantalla para la lista de productos */
  compact?: boolean;
  /** No se ha podido abrir la cámara */
  onNoCamera?: () => void;
}

const FORMATS = ["ean_13", "ean_8", "upc_a", "upc_e", "code_128", "code_39", "itf"];

type Detector = { detect: (src: CanvasImageSource) => Promise<{ rawValue: string }[]> };

export default function Scanner({ onCode, paused, compact, onNoCamera }: Props) {
  const videoRef = useRef<HTMLVideoElement>(null);
  const trackRef = useRef<MediaStreamTrack | null>(null);
  const [error, setError] = useState("");
  const [deviceId, setDeviceId] = useState<string | null>(() => savedCamera());
  const [cameras, setCameras] = useState<CameraInfo[]>([]);
  const onCodeRef = useRef(onCode);
  onCodeRef.current = onCode;
  const onNoCameraRef = useRef(onNoCamera);
  onNoCameraRef.current = onNoCamera;
  const pausedRef = useRef(paused);
  pausedRef.current = paused;

  useEffect(() => {
    let stopped = false;
    let stream: MediaStream | null = null;
    let zxingControls: { stop: () => void } | null = null;
    let raf = 0;
    const dedupe = createDedupe(2500);

    const emit = (code: string) => {
      if (pausedRef.current) return dedupe.seen(code, Date.now());
      if (!dedupe.accept(code, Date.now())) return; // evitar repetir el mismo código
      navigator.vibrate?.(60);
      onCodeRef.current(code);
    };

    const closeCamera = () => stream?.getTracks().forEach((tr) => tr.stop());

    async function start() {
      const video = videoRef.current!;
      setError("");
      stream = await openCamera(deviceId);
      if (stopped) return closeCamera(); // se salió de la pantalla mientras se abría

      // Con el permiso ya dado, las cámaras tienen nombre: si Chrome abrió otra lente, cambiar a la principal
      const list = await listBackCameras().catch(() => [] as CameraInfo[]);
      if (stopped) return;
      setCameras(list);
      const openedId = stream.getVideoTracks()[0]?.getSettings().deviceId;
      if (!deviceId && list.length > 1 && list[0].deviceId && openedId !== list[0].deviceId) {
        closeCamera();
        stream = await openCamera(list[0].deviceId);
        if (stopped) return closeCamera();
      }
      const track = stream.getVideoTracks()[0];
      trackRef.current = track;
      await tuneTrack(track);
      if (stopped) return;
      video.srcObject = stream;
      await video.play().catch(() => {});

      const Native = (globalThis as unknown as { BarcodeDetector?: { new (o: { formats: string[] }): Detector; getSupportedFormats?: () => Promise<string[]> } }).BarcodeDetector;
      let supported: string[] = [];
      try {
        supported = (await Native?.getSupportedFormats?.()) ?? [];
      } catch {
        supported = [];
      }
      if (Native && supported.includes("ean_13")) {
        const detector = new Native({ formats: FORMATS.filter((f) => supported.includes(f)) });
        let busy = false;
        const loop = async () => {
          if (stopped) return;
          if (!busy && video.readyState >= 2) {
            busy = true;
            try {
              const found = await detector.detect(video);
              if (found[0]?.rawValue) emit(found[0].rawValue);
            } catch {
              /* frame no válido */
            }
            busy = false;
          }
          raf = requestAnimationFrame(loop);
        };
        loop();
      } else {
        const [{ BrowserMultiFormatReader }, { BarcodeFormat, DecodeHintType }] = await Promise.all([
          import("@zxing/browser"),
          import("@zxing/library"),
        ]);
        const hints = new Map();
        hints.set(DecodeHintType.POSSIBLE_FORMATS, [
          BarcodeFormat.EAN_13,
          BarcodeFormat.EAN_8,
          BarcodeFormat.UPC_A,
          BarcodeFormat.UPC_E,
          BarcodeFormat.CODE_128,
          BarcodeFormat.CODE_39,
          BarcodeFormat.ITF,
        ]);
        const reader = new BrowserMultiFormatReader(hints, { delayBetweenScanAttempts: 80 });
        if (stopped) return;
        zxingControls = await reader.decodeFromStream(stream, video, (result) => {
          if (result) emit(result.getText());
        });
        if (stopped) zxingControls.stop();
      }
    }

    start().catch(() => {
      if (stopped) return;
      setError("No se pudo abrir la cámara. Permite la cámara en el navegador o escribe el código abajo.");
      onNoCameraRef.current?.();
    });

    return () => {
      stopped = true;
      cancelAnimationFrame(raf);
      zxingControls?.stop();
      closeCamera();
      trackRef.current = null;
    };
  }, [deviceId]);

  function nextCamera() {
    if (cameras.length < 2) return;
    const current = trackRef.current?.getSettings().deviceId ?? deviceId;
    const i = cameras.findIndex((c) => c.deviceId === current);
    const next = cameras[(i + 1) % cameras.length].deviceId;
    saveCamera(next);
    setDeviceId(next);
  }

  return (
    <div className={`relative overflow-hidden rounded-2xl ${error ? "bg-amber-50" : "bg-black"}`}>
      <video ref={videoRef} className={`${error ? "hidden" : compact ? "aspect-[2/1]" : "aspect-[4/3]"} w-full object-cover`} muted playsInline onClick={() => trackRef.current && refocus(trackRef.current)} />
      {!error && <div className="pointer-events-none absolute inset-x-8 top-1/2 h-24 -translate-y-1/2 rounded-2xl border-2 border-white/80 shadow-[0_0_0_9999px_rgba(0,0,0,0.25)]" />}
      {!error && <div className="pointer-events-none absolute inset-x-10 top-1/2 h-0.5 -translate-y-1/2 bg-red-500/80" />}
      {!error && !compact && <p className="pointer-events-none absolute inset-x-0 bottom-0 bg-black/50 py-1.5 text-center text-sm font-semibold text-white">{t("Toca la imagen para enfocar")}</p>}
      {cameras.length > 1 && (
        <button type="button" className="absolute right-2 top-2 inline-flex min-h-12 items-center gap-1.5 rounded-lg bg-black/70 px-4 py-2 text-base font-semibold text-white focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-white" onClick={nextCamera}>
          <Icon name="refresh" className="h-4 w-4" /> {t("Cambiar lente")}
        </button>
      )}
      {error && (
        <div role="alert" className="p-4 text-center text-base font-semibold text-amber-900">
          {t(error)}
        </div>
      )}
    </div>
  );
}
