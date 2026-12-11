"use client";

import { type CardAdjust, untouchedCard } from "./card-adjust";
import type { FormData, Pet, PetPhoto } from "./types";

/**
 * The card's own source — what it takes to build the SAME card again — and the
 * two places it travels to and from:
 *
 *   - an ordinary order uploads it, with the original pictures, next to the
 *     order (`uploadMeishiSources`), before the order goes to GAS;
 *   - a member of staff who opens the form with `?edit=<token>` gets it back
 *     (`loadMeishiEdit`), fixes the card on the very same screens, and sends the
 *     new print file and the new source back (`postMeishiEdit`).
 *
 * The receiving end is the ops app. Its address can be pointed elsewhere with
 * NEXT_PUBLIC_OPS_URL (a local stand-in, for instance).
 */
export const OPS_URL = (
  process.env.NEXT_PUBLIC_OPS_URL || "https://aninavi-search.vercel.app"
).replace(/\/+$/, "");

/** One picture of the card, stored by the pet it belongs to. */
export type SourcePhoto = { file: string; width: number; height: number };

/**
 * source.json. Every value the screens hold that the card is drawn from, and
 * nothing that is drawn FROM them (the QR is made again from the handle, the
 * composed picture again from the pictures and `adjust`).
 */
export type MeishiSource = {
  version: 1;
  petCount: 1 | 2 | 3;
  /** One per pet, in order. */
  pets: Pet[];
  ig_handle: string;
  ig_name: string;
  owner_name: string;
  /**
   * One per pet, in order: the picture that pet carries, or null. The file is
   * named after the pet's place (photo-2.jpg is the second pet's), so a pet
   * without a picture leaves no gap to misread.
   */
  photos: (SourcePhoto | null)[];
  /** Where every slot's picture, every pet's column and the type size were
   *  left — the same object the GAS payload carries as `adjust`. */
  adjust: CardAdjust;
};

export const photoFileName = (index: number) => `photo-${index + 1}.jpg`;
const SOURCE_FILE = "source.json";

/** A fresh id for one order. */
export function newClientOrderId(): string {
  const c = globalThis.crypto;
  if (c?.randomUUID) return c.randomUUID();
  const b = c.getRandomValues(new Uint8Array(16));
  b[6] = (b[6] & 0x0f) | 0x40;
  b[8] = (b[8] & 0x3f) | 0x80;
  const h = Array.from(b, (x) => x.toString(16).padStart(2, "0")).join("");
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-${h.slice(12, 16)}-${h.slice(16, 20)}-${h.slice(20)}`;
}

/** The form's own values as source.json. */
export function buildMeishiSource(form: FormData): MeishiSource {
  const n = form.petCount;
  return {
    version: 1,
    petCount: n,
    pets: form.pets.slice(0, n).map((p) => ({ breed: p.breed, name: p.name })),
    ig_handle: form.ig_handle,
    ig_name: form.ig_name,
    owner_name: form.owner_name,
    photos: form.photos.slice(0, n).map((p, i) =>
      p ? { file: photoFileName(i), width: p.width, height: p.height } : null,
    ),
    adjust: form.adjust,
  };
}

/** A data URL's own bytes, unchanged. */
function dataUrlToBlob(dataUrl: string): Blob {
  const comma = dataUrl.indexOf(",");
  const head = dataUrl.slice(5, comma); // after "data:"
  const type = head.split(";")[0] || "application/octet-stream";
  const bin = atob(dataUrl.slice(comma + 1));
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  return new Blob([bytes], { type });
}

/**
 * Reads the upload address for one file out of the ops answer, which names an
 * address per file. Both an object keyed by file name and a list of
 * `{ name, url }` are read, so a change of wrapping on that side does not
 * silently stop the uploads.
 */
function uploadUrlFor(body: unknown, name: string): string | null {
  const pick = (v: unknown): string | null => {
    if (typeof v === "string") return v;
    if (v && typeof v === "object") {
      const o = v as Record<string, unknown>;
      for (const k of ["url", "upload_url", "signed_url", "signedUrl"]) {
        if (typeof o[k] === "string") return o[k] as string;
      }
    }
    return null;
  };
  const scan = (v: unknown): string | null => {
    if (Array.isArray(v)) {
      for (const item of v) {
        if (item && typeof item === "object" && (item as { name?: unknown }).name === name) {
          return pick(item);
        }
      }
      return null;
    }
    if (v && typeof v === "object") {
      const o = v as Record<string, unknown>;
      if (name in o) return pick(o[name]);
      for (const k of ["urls", "files", "upload_urls", "uploads"]) {
        if (k in o) {
          const found = scan(o[k]);
          if (found) return found;
        }
      }
    }
    return null;
  };
  return scan(body);
}

/**
 * Puts the original pictures and source.json beside the order.
 *
 * The pictures are the ones the talent chose, exactly as the form already holds
 * them — no longer than 2000 px on either side and JPEG, which is what
 * `loadAndNormalizeImage` made them — sent byte for byte, so the card built from
 * them later is the card built from them now.
 *
 * NEVER THROWS. This is a copy kept for fixing the card later; the order itself
 * is what goes to GAS next, and a failure here must not hold it back. Resolves
 * true only when every file went up.
 */
export async function uploadMeishiSources(
  clientOrderId: string,
  form: FormData,
): Promise<boolean> {
  try {
    const source = buildMeishiSource(form);
    const files: { name: string; blob: Blob }[] = [];
    form.photos.slice(0, form.petCount).forEach((p, i) => {
      if (p) files.push({ name: photoFileName(i), blob: dataUrlToBlob(p.dataUrl) });
    });
    files.push({
      name: SOURCE_FILE,
      blob: new Blob([JSON.stringify(source)], { type: "application/json" }),
    });

    const res = await fetch(`${OPS_URL}/api/meishi-sources/upload-urls`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        client_order_id: clientOrderId,
        files: files.map((f) => ({ name: f.name, content_type: f.blob.type })),
      }),
    });
    if (!res.ok) throw new Error(`upload-urls ${res.status}`);
    const body: unknown = await res.json();

    const results = await Promise.all(
      files.map(async (f) => {
        const url = uploadUrlFor(body, f.name);
        if (!url) throw new Error(`no upload url for ${f.name}`);
        const put = await fetch(url, {
          method: "PUT",
          headers: { "Content-Type": f.blob.type },
          body: f.blob,
        });
        if (!put.ok) throw new Error(`upload ${f.name} ${put.status}`);
        return true;
      }),
    );
    return results.every(Boolean);
  } catch (e) {
    console.error("[meishi-source] upload failed", e);
    return false;
  }
}

/** A downloaded file as a data URL, its bytes untouched. */
function blobToDataUrl(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const r = new FileReader();
    r.onload = () => resolve(r.result as string);
    r.onerror = () => reject(r.error);
    r.readAsDataURL(blob);
  });
}

function imageSize(dataUrl: string): Promise<{ width: number; height: number }> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => resolve({ width: img.naturalWidth, height: img.naturalHeight });
    img.onerror = reject;
    img.src = dataUrl;
  });
}

/** Which of the read addresses is this file's: by its name in the address,
 *  else by its place among the pictures. */
function readUrlFor(urls: string[], file: string, order: number): string | null {
  const byName = urls.find((u) => {
    try {
      return new URL(u).pathname.split("/").pop() === file;
    } catch {
      return false;
    }
  });
  return byName ?? urls[order] ?? null;
}

/** What the form needs to start again where the card was left. */
export type EditStart = Pick<
  FormData,
  "petCount" | "pets" | "photos" | "adjust" | "ig_handle" | "ig_name" | "owner_name"
> & { source: MeishiSource };

const SLOTS = 3;

/**
 * Fetches an order's source and pictures, and turns them back into the form's
 * own values. Throws when the token is not good or anything cannot be read.
 */
export async function loadMeishiEdit(token: string): Promise<EditStart> {
  const res = await fetch(`${OPS_URL}/api/meishi-edit/${encodeURIComponent(token)}`);
  if (!res.ok) throw new Error(`meishi-edit ${res.status}`);
  const body = (await res.json()) as { source?: MeishiSource; photos?: unknown };
  const source = body.source;
  if (!source || typeof source !== "object") throw new Error("no source");
  const n = source.petCount;
  if (n !== 1 && n !== 2 && n !== 3) throw new Error("bad petCount");
  const urls = Array.isArray(body.photos)
    ? body.photos.filter((u): u is string => typeof u === "string")
    : [];

  const photos: (PetPhoto | null)[] = Array(SLOTS).fill(null);
  let order = 0;
  for (let i = 0; i < Math.min(n, (source.photos ?? []).length); i++) {
    const entry = source.photos[i];
    if (!entry) continue;
    const url = readUrlFor(urls, entry.file, order++);
    if (!url) throw new Error(`no read url for ${entry.file}`);
    const got = await fetch(url);
    if (!got.ok) throw new Error(`photo ${entry.file} ${got.status}`);
    const dataUrl = await blobToDataUrl(await got.blob());
    photos[i] = { dataUrl, ...(await imageSize(dataUrl)) };
  }

  const pets: Pet[] = Array.from({ length: SLOTS }, (_, i) => ({
    breed: source.pets?.[i]?.breed ?? "",
    name: source.pets?.[i]?.name ?? "",
  }));

  return {
    source,
    petCount: n,
    pets,
    photos,
    adjust: source.adjust?.front ? source.adjust : untouchedCard(),
    ig_handle: source.ig_handle ?? "",
    ig_name: source.ig_name ?? "",
    owner_name: source.owner_name ?? "",
  };
}

/** Sends the fixed card back in place of the order's print file. Throws on
 *  anything but a good answer. */
export async function postMeishiEdit(
  token: string,
  print_base64: string,
  source: MeishiSource,
): Promise<void> {
  const res = await fetch(`${OPS_URL}/api/meishi-edit/${encodeURIComponent(token)}`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ print_base64, source }),
  });
  if (!res.ok) throw new Error(`meishi-edit POST ${res.status}`);
}
