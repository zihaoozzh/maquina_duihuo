/**
 * «Foto de albarán»: para los proveedores que solo dan el albarán en papel. Se hacen una o varias
 * fotos (páginas) y la IA lee las líneas. La IA para fotos es un extra de pago por cuenta: si no está
 * activado, se explica con amabilidad y la foto se puede leer igual con el lector básico (OCR).
 */
import { useEffect, useMemo, useRef, useState } from "react";
import { useNavigate } from "react-router-dom";
import { MAX_PHOTO_PAGES, photoAiStatus, photoReadsLeft, type PhotoAiStatus } from "../lib/ai";
import { useCloud } from "../lib/cloud";
import { t } from "../lib/i18n";
import { setPendingPhotos } from "../lib/pendingPhotos";
import Icon from "../components/Icon";

export default function PhotoPage() {
  const navigate = useNavigate();
  const { session, device } = useCloud();
  const cameraRef = useRef<HTMLInputElement>(null);
  const galleryRef = useRef<HTMLInputElement>(null);
  const [photos, setPhotos] = useState<File[]>([]);
  const [status, setStatus] = useState<PhotoAiStatus | null | undefined>(undefined);

  useEffect(() => {
    let alive = true;
    void photoAiStatus().then((s) => alive && setStatus(s));
    return () => {
      alive = false;
    };
  }, [session?.user.id, device.status]);

  const urls = useMemo(() => photos.map((f) => URL.createObjectURL(f)), [photos]);
  useEffect(() => () => urls.forEach((u) => URL.revokeObjectURL(u)), [urls]);

  // «Otra página» sigue por donde se empezó: con la cámara o con las fotos que ya hay
  const lastRef = useRef(cameraRef);
  const pick = (from: typeof cameraRef) => {
    lastRef.current = from;
    from.current?.click();
  };
  const add = (list: FileList | null) => {
    const images = [...(list ?? [])].filter((f) => f.type.startsWith("image/") || /\.(jpe?g|png|webp|heic|heif)$/i.test(f.name));
    setPhotos((prev) => [...prev, ...images].slice(0, MAX_PHOTO_PAGES));
  };

  // Sin sesión o sin saberlo (sin conexión, base de datos sin el extra): no se dice nada, decide el servidor
  const noExtra = status != null && !status.enabled;
  const noReadsLeft = status != null && status.enabled && photoReadsLeft(status) === 0;
  const full = photos.length >= MAX_PHOTO_PAGES;

  return (
    <div className="space-y-4">
      <h1 className="px-1 text-2xl font-extrabold leading-snug text-slate-900">{photos.length === 0 ? t("Haz una foto del albarán") : t("¿Tiene más páginas?")}</h1>

      {status && status.enabled && !noReadsLeft && photoReadsLeft(status) <= 10 && (
        <p className="flex items-center gap-2 rounded-2xl bg-violet-50 px-3 py-2 text-sm font-semibold text-violet-800">
          <Icon name="sparkle" className="h-4 w-4" />
          {t("Lectura con IA")} · {t("te quedan")} {photoReadsLeft(status)} / {status.limit} {t("este mes")}
        </p>
      )}

      {(noExtra || noReadsLeft) && (
        <div className="card space-y-2 bg-violet-50 ring-violet-200">
          <h2 className="flex items-center gap-2 font-bold text-violet-900">
            <Icon name="sparkle" className="h-5 w-5" /> {noExtra ? t("Leer fotos con IA es un extra") : t("Ya has usado las lecturas con IA de este mes")}
          </h2>
          <p className="text-sm text-violet-900">
            {noExtra
              ? t("Con él, la app lee sola todas las líneas del albarán de papel (códigos, cantidades y precios). Si lo quieres, contacta con nosotros y lo activamos en tu cuenta.")
              : t("El mes que viene vuelven a empezar. Si necesitas más, contacta con nosotros.")}
          </p>
          <p className="text-sm text-violet-800">{t("Mientras tanto puedes subir la foto igual: se lee con el lector básico y tendrás que revisar cada línea.")}</p>
        </div>
      )}

      {photos.length > 0 && (
        <ul className="grid grid-cols-3 gap-2">
          {photos.map((f, i) => (
            <li key={`${f.name}-${i}`} className="relative overflow-hidden rounded-2xl bg-slate-100 ring-1 ring-slate-200">
              <img src={urls[i]} alt={`${t("Página")} ${i + 1}`} className="aspect-[3/4] w-full object-cover" />
              <span className="absolute left-1 top-1 rounded-md bg-black/60 px-1.5 text-sm font-bold text-white">{i + 1}</span>
              <button
                type="button"
                aria-label={t("Quitar")}
                className="absolute right-1 top-1 grid h-12 w-12 place-items-center rounded-full bg-white/90 text-slate-700 shadow"
                onClick={() => setPhotos((prev) => prev.filter((_, j) => j !== i))}
              >
                <Icon name="x" className="h-5 w-5" />
              </button>
            </li>
          ))}
        </ul>
      )}

      {photos.length === 0 ? (
        <>
          <button type="button" className="btn-primary min-h-24 w-full gap-3" onClick={() => pick(cameraRef)}>
            <Icon name="camera" className="h-8 w-8" />
            {t("Hacer foto")}
          </button>
          <button type="button" className="btn-secondary min-h-15 w-full" onClick={() => pick(galleryRef)}>
            {t("Ya tengo la foto en el móvil")}
          </button>
        </>
      ) : (
        <>
          <button type="button" className="btn-secondary min-h-18 w-full gap-3 text-xl" disabled={full} onClick={() => pick(lastRef.current)}>
            <Icon name="camera" className="h-8 w-8" />
            {t("Sí, foto de otra página")}
          </button>
          <button
            type="button"
            className="btn-primary min-h-18 w-full"
            onClick={() => {
              setPendingPhotos(photos);
              navigate("/subir?fotos=1");
            }}
          >
            {t("No, leer el albarán")}
          </button>
        </>
      )}
      {full && (
        <p className="text-center text-sm text-slate-600">
          {t("Máximo de páginas por albarán")}: {MAX_PHOTO_PAGES}
        </p>
      )}

      <input
        ref={cameraRef}
        type="file"
        className="hidden"
        accept="image/*"
        capture="environment"
        onChange={(e) => {
          add(e.target.files);
          e.target.value = "";
        }}
      />
      <input
        ref={galleryRef}
        type="file"
        className="hidden"
        accept="image/*"
        multiple
        onChange={(e) => {
          add(e.target.files);
          e.target.value = "";
        }}
      />
    </div>
  );
}
