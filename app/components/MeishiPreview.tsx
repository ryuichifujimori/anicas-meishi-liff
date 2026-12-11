"use client";

import { useEffect, useRef, useState, type CSSProperties, type PointerEvent } from "react";
import type { Pet, PetPhoto } from "@/lib/types";
import { COMPOSED, drawSlots, usablePhotos } from "@/lib/photo-slots";
import { dataUrlToImage } from "@/lib/image";
import {
  type Adjust,
  type CardRect,
  type FaceAdjust,
  type Guide,
  type MeasureRun,
  type PartKey,
  type PlacedRun,
  type ResolvedCard,
  petIndex,
  photoIndex,
  readPart,
  resolveCard,
  writePart,
} from "@/lib/card-adjust";
import {
  ASSETS,
  LAYOUT,
  LINE_HEIGHT,
  PHOTO_WINDOW,
  photoClip,
  TEMPLATE_ASPECT,
  cardText,
  cqw,
  hToW,
  inkOffset,
  pct,
  wToH,
} from "@/lib/meishi-layout";
import { useMeasureRun } from "@/lib/card-metrics";
import { RIBBON_SPAN, RIBBON_TOP } from "@/lib/ribbon-profile";

type Props = {
  /** The pictures themselves, one per pet. The card composes them. */
  photos: (PetPhoto | null)[];
  qrSrc: string | null;
  pets: Pet[];
  petCount: 1 | 2 | 3;
  igHandle: string;
  igName: string;
  ownerName: string;
  /** Where the talent has put the card's movable parts. */
  adjust: FaceAdjust;
  /**
   * Supply this to let them move and resize those parts on the preview.
   * Without it the preview is only a preview — step 5 shows it that way.
   */
  onAdjustChange?: (adjust: FaceAdjust) => void;
  /**
   * Handed the composed picture whenever it settles — what the print file and
   * the payload are made from. Only step 4 asks for it; step 5 is showing a
   * card that has already been composed.
   */
  onComposed?: (dataUrl: string) => void;
};

/** How long the picture has to stand still before it is turned into a data URL
 *  — long enough that a drag does not pay for one on every move of the finger,
 *  short enough that it is always ready by the time the next screen is. */
const SETTLE_MS = 150;

/**
 * On-screen preview of the finished card — and, in step 4, the surface the
 * talent lays it out on.
 *
 * Every position, size, weight and colour — and every string, separators
 * included — comes from `lib/meishi-layout.ts` by way of `lib/card-adjust.ts`,
 * which `lib/print.ts` also renders from, so the print-ready PDF and this
 * preview can never drift apart. Fractions are turned into CSS percentages
 * (`pct`) and container-query units (`cqw`) here; the print renderer turns the
 * same fractions into PDF points.
 */
export function MeishiPreview({
  photos,
  qrSrc,
  pets,
  petCount,
  igHandle,
  igName,
  ownerName,
  adjust,
  onAdjustChange,
  onComposed,
}: Props) {
  const measure = useMeasureRun();
  const text = cardText({ pets, petCount, ownerName, igName, igHandle });
  const pictures = usablePhotos(photos, petCount);
  const card = resolveCard({
    text,
    measure,
    adjust,
    photos: pictures.map((p) => ({ aspect: p.width / p.height })),
  });

  return (
    <div className="relative w-full max-w-[360px] mx-auto">
      <div
        className="relative w-full bg-white shadow-sm rounded overflow-hidden"
        style={{ aspectRatio: TEMPLATE_ASPECT, containerType: "inline-size" }}
      >
        {/* Background template */}
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img
          src={ASSETS.template}
          alt=""
          className="absolute inset-0 w-full h-full object-contain pointer-events-none"
        />

        {/* The pictures, composed onto one canvas: each pet's picture in its
            own share of the window, cover-fit and then moved and grown by
            whatever the talent did to THAT share. Drawn ON TOP of the template
            and intentionally extended into the ribbon band; the ribbon overlay
            below is then drawn over it.

            The canvas fills the design's own window exactly and is cut to it
            (photoClip), whose lower edge is the ribbon's outline — so whatever
            happens inside a share, none of it reaches the card outside the
            window. It is the SAME canvas the print file is made from, so what
            is on screen and what is printed cannot come apart. */}
        {pictures.length > 0 && (
          <div className="absolute overflow-hidden" style={photoFrame(card.photo)}>
            <Composed photos={pictures} adjust={adjust} onComposed={onComposed} />
          </div>
        )}

        {/* Ribbon overlay — the ribbon graphic on a transparent background,
            positioned identically to the template so it aligns pixel-perfectly
            with the baked ribbon. Drawn AFTER the photo so the white band sits
            IN FRONT of the photo and hides its lower edge. */}
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img
          src={ASSETS.ribbon}
          alt=""
          className="absolute inset-0 w-full h-full object-contain pointer-events-none"
        />

        {/* The pet text block: the breed row, the name row and the owner line,
            stacked exactly as the design stacks them. Both rows keep their
            BOXES in that stack however the talent moves and resizes the pets
            inside them — so every breed shares one baseline, every name shares
            another, and the owner, which is not hers to move, cannot be pushed
            about by anything done above it. */}
        <div
          className="absolute text-center"
          style={{
            top: pct(LAYOUT.textBlock.top),
            left: pct(LAYOUT.textBlock.left),
            width: pct(LAYOUT.textBlock.width),
            lineHeight: LINE_HEIGHT,
          }}
        >
          <PetRow run={card.breed} />
          <PetRow run={card.name} />
          <OwnerLine run={card.owner} text={text.owner} measure={measure} />
        </div>

        {/* The Instagram line, where the design flows it. The glyph beside it
            is the template's own, drawn into /meishi-template.png: the line no
            longer moves, so nothing has to be painted out and put back. */}
        {card.ig.runs.map((run, i) => (
          <Run key={i} run={run} />
        ))}

        {/* QR code, bottom-right. Its height is left to `aspect-ratio` rather
            than stated as a percentage of the card: the QR is square by
            construction, and a percentage of the card's height lands a
            sixteenth of a pixel away from a percentage of its width, which is
            enough to resample the code differently. */}
        {qrSrc && (
          // eslint-disable-next-line @next/next/no-img-element
          <img
            src={qrSrc}
            alt="QR"
            className="absolute"
            style={{
              left: pct(card.qr.x),
              top: pct(card.qr.y),
              width: pct(card.qr.width),
              aspectRatio: "1 / 1",
            }}
          />
        )}
      </div>

      {/* The frame and its handles sit OUTSIDE the card's clipping box, so a
          part dragged flush against an edge still has grabbable corners. */}
      {onAdjustChange && (
        <Editor card={card} adjust={adjust} onChange={onAdjustChange} />
      )}
    </div>
  );
}

/**
 * The pets' pictures on one canvas — drawn here, in the card, rather than on a
 * screen of its own above it.
 *
 * The drawing is cheap and runs on every change, so a finger on a picture moves
 * it without waiting. Turning the canvas into a data URL is not cheap, so that
 * waits until the picture has stood still for a moment; the print file and the
 * payload are made from what it hands back.
 */
function Composed({
  photos,
  adjust,
  onComposed,
}: {
  photos: PetPhoto[];
  adjust: FaceAdjust;
  onComposed?: (dataUrl: string) => void;
}) {
  const canvas = useRef<HTMLCanvasElement | null>(null);
  const [imgs, setImgs] = useState<HTMLImageElement[]>([]);
  const settle = useRef<ReturnType<typeof setTimeout> | null>(null);
  const urls = photos.map((p) => p.dataUrl).join("|");

  useEffect(() => {
    let dropped = false;
    Promise.all(photos.map((p) => dataUrlToImage(p.dataUrl))).then((loaded) => {
      if (!dropped) setImgs(loaded);
    });
    return () => {
      dropped = true;
    };
    // The pictures themselves are what matters, not the array they arrive in.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [urls]);

  const slots = adjust.photos;
  useEffect(() => {
    const cv = canvas.current;
    const ctx = cv?.getContext("2d");
    if (!cv || !ctx || imgs.length !== photos.length || !imgs.length) return;
    drawSlots(ctx, imgs, slots);
    if (!onComposed) return;
    if (settle.current) clearTimeout(settle.current);
    settle.current = setTimeout(() => onComposed(cv.toDataURL("image/png")), SETTLE_MS);
    return () => {
      if (settle.current) clearTimeout(settle.current);
    };
    // `onComposed` is a callback, not a reason to redraw.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [imgs, slots, photos.length]);

  return (
    <canvas
      ref={canvas}
      width={COMPOSED.width}
      height={COMPOSED.height}
      aria-label="pet"
      className="w-full h-full pointer-events-none"
    />
  );
}

/**
 * One pet row — the breeds, or the names — inside the text block.
 *
 * The row's box stays where the design's flow puts it and keeps the design's
 * height. Inside it every pet is placed by `lib/card-adjust.ts`, and each may
 * be set at its own size: the OUTER span is struck at the row's own size and
 * holds the line box, so its baseline is the row's baseline, and the inner
 * span — which takes no height of its own — hangs the pet's words on that same
 * baseline whatever size they are set at. That is what keeps three names level
 * with each other while each is sized on its own.
 */
function PetRow({ run }: { run: PlacedRun }) {
  if (!run.lines.length) return null;

  const style: CSSProperties = {
    position: "relative",
    height: cqw(LINE_HEIGHT * run.spec.size),
  };
  if (run.spec.marginTop) style.marginTop = cqw(run.spec.marginTop);

  return (
    <div style={style}>
      {run.lines.map((line, i) => (
        <span
          key={i}
          style={{
            position: "absolute",
            top: 0,
            left: cqw(line.x - LAYOUT.textBlock.left),
            fontSize: cqw(run.size),
            lineHeight: cqw(run.lineBox),
            fontWeight: run.spec.weight,
            color: run.spec.color,
            whiteSpace: "nowrap",
          }}
        >
          {line.size === run.size ? (
            line.text
          ) : (
            <span style={{ fontSize: cqw(line.size), lineHeight: 0 }}>{line.text}</span>
          )}
        </span>
      ))}
    </div>
  );
}

/** One run of type placed straight onto the card: each line exactly where
 *  `lib/card-adjust.ts` put it, with nothing left for CSS to flow or break. */
function Run({ run }: { run: PlacedRun }) {
  if (!run.lines.length) return null;
  return (
    <>
      {run.lines.map((line, i) => (
        <span
          key={i}
          className="absolute"
          style={{
            left: cqw(line.x),
            top: pct(line.top),
            fontSize: cqw(line.size),
            lineHeight: cqw(run.lineBox),
            fontWeight: run.spec.weight,
            color: run.spec.color,
            whiteSpace: "nowrap",
          }}
        >
          {line.text}
        </span>
      ))}
    </>
  );
}

/**
 * The owner line — the one run on the card the talent cannot pick up.
 *
 * It flows under the two pet rows inside the text block, centred by CSS and
 * nudged onto its ink, exactly as it always has. The print file places it from
 * `run.lines` instead, where `lib/card-adjust.ts` has centred it on the same
 * ink by the same rule — but on screen a computed centre and a CSS one
 * disagree in the last sixteenth of a pixel, which is enough to redraw the
 * line, and a card nobody has touched has to come out of here unchanged.
 */
function OwnerLine({
  run,
  text,
  measure,
}: {
  run: PlacedRun;
  text: string;
  measure: MeasureRun;
}) {
  if (!text) return null;

  const style: CSSProperties = {
    fontSize: cqw(run.size),
    fontWeight: run.spec.weight,
    color: run.spec.color,
  };
  if (run.spec.marginTop) style.marginTop = cqw(run.spec.marginTop);
  const shift = inkOffset(measure(run.spec, text));
  if (shift) style.transform = `translateX(${shift}em)`;

  return <div style={style}>{text}</div>;
}

/**
 * The photo's box as CSS, cut to the design's own window — the ribbon's outline
 * for its lower edge. The window is fixed on the CARD, so it is restated here
 * in the box's own coordinates: move the photo or make it bigger and the
 * picture slides and grows BEHIND a cut that does not budge. Nothing outside
 * the window is ever drawn, at any size.
 */
function photoFrame(rect: CardRect): CSSProperties {
  const at = (v: number, from: number, size: number) => `${((v - from) / size) * 100}%`;
  return {
    ...frame(rect),
    clipPath: `polygon(${photoClip(rect)
      .map(([x, y]) => `${at(x, rect.x, rect.width)} ${at(y, rect.y, rect.height)}`)
      .join(", ")})`,
  };
}

/** A card rectangle as the CSS that puts a box exactly there. */
function frame(rect: CardRect): CSSProperties {
  return {
    left: pct(rect.x),
    top: pct(rect.y),
    width: pct(rect.width),
    height: pct(rect.height),
  };
}

/* ------------------------------------------------------------------ *
 * Laying the card out by hand
 * ------------------------------------------------------------------ */

/** How much slop a touch gets around a part, in card widths (~3 px at the
 *  preview's size). A single row of small type would be hard to land on
 *  otherwise. */
const TOUCH_SLOP = 0.008;

/**
 * Which parts two fingers may size: the photo, and only the photo. A pet's
 * column is set at the size the whole card's type is set at, from the control
 * under the preview — three names the same size is the thing a card of three
 * pets is judged on, and two hands can only approximate it.
 */
const PINCHABLE = (key: PartKey) => photoIndex(key) !== null;

/**
 * How fast the wheel sizes a picture, per pixel of scroll. A mouse's notch is
 * about 100 px, which makes it a fifth bigger or smaller per notch.
 */
const WHEEL_RATE = 0.002;

/**
 * The same for two fingers on a trackpad, which reports far smaller steps than
 * a wheel does — so that spreading them sizes the picture about as fast as
 * spreading two fingers on a phone.
 */
const PINCH_RATE = 0.01;

/**
 * The green the editing marks are drawn in — the app's own, so the card is
 * never marked up in a colour that could be mistaken for the design.
 */
const MARK = "#2D6A4F";

type Point = { x: number; y: number };

/**
 * The corner handles on every picture: how big the square is drawn, and how far
 * from its middle a press still takes it — both in screen pixels, since a
 * finger and a mouse are the same size whatever the card is shown at. The
 * reach is a fingertip's (48 px across), so a phone can find the corner
 * without aiming for it.
 */
const HANDLE_PX = 14;
const HANDLE_REACH_PX = 24;

type Corner = "tl" | "tr" | "bl" | "br";
const CORNERS: readonly Corner[] = ["tl", "tr", "bl", "br"];

/**
 * The part of a picture's slot that can actually be seen: the slot, cut to the
 * ribbon's ends at the sides and to the top of the ribbon's band at the
 * bottom. The slot itself runs on down underneath the ribbon, where a corner
 * could not be seen, let alone found.
 */
const PHOTO_SEEN_BOTTOM = Math.min(...RIBBON_TOP.map(([, y]) => y));

function seenRect(slot: CardRect): CardRect {
  const left = Math.max(slot.x, PHOTO_WINDOW.left, RIBBON_SPAN.left);
  const right = Math.min(slot.x + slot.width, PHOTO_WINDOW.right, RIBBON_SPAN.right);
  const top = slot.y;
  const bottom = Math.min(slot.y + slot.height, PHOTO_SEEN_BOTTOM);
  return { x: left, y: top, width: right - left, height: bottom - top };
}

/** A corner of a rectangle, in card fractions. */
const cornerOf = (rect: CardRect, corner: Corner): Point => ({
  x: corner[1] === "l" ? rect.x : rect.x + rect.width,
  y: corner[0] === "t" ? rect.y : rect.y + rect.height,
});

/** The corner across from this one — what a corner is pulled away from. */
const OPPOSITE: Record<Corner, Corner> = { tl: "br", tr: "bl", bl: "tr", br: "tl" };

/** The cursor a corner shows: the diagonal it pulls along. */
const CORNER_CURSOR: Record<Corner, string> = {
  tl: "nwse-resize",
  br: "nwse-resize",
  tr: "nesw-resize",
  bl: "nesw-resize",
};

/**
 * What two fingers are doing, as one reading: the point between them, how far
 * apart they are, and the angle of the line joining them. Distances are in
 * card WIDTHS on both axes, so a spread that is mostly up-and-down counts the
 * same as one that is mostly side-to-side.
 *
 * The angle is read although nothing uses it yet. Turning the photo is the
 * obvious next thing to ask of two fingers, and when it is asked for it is a
 * line in `onMove` — not another way of listening to the hand.
 */
type Grip = { centre: Point; spread: number; angle: number };

const grip = (a: Point, b: Point): Grip => ({
  centre: { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 },
  spread: Math.hypot(b.x - a.x, hToW(b.y - a.y)),
  angle: Math.atan2(hToW(b.y - a.y), b.x - a.x),
});

/**
 * What the hand is doing to one part.
 *
 * ONE finger moves it. TWO fingers on the same part size it, and so does
 * pulling one of a picture's corner handles — the handles are there to be
 * SEEN: nothing about a bare picture says it can be grabbed, and the squares
 * on its corners are what say so.
 */
type Drag =
  | { kind: "move"; key: PartKey; from: Adjust; start: Point }
  | { kind: "pinch"; key: PartKey; from: Adjust; start: Grip }
  /** A picture's corner handle pulled: sized by how far the pointer is from
   *  the corner across from it, against how far it was at the start. */
  | { kind: "corner"; key: PartKey; corner: Corner; from: Adjust; anchor: Point; reach: number };

/** How far apart two card points are, in card widths on both axes. */
const apart = (a: Point, b: Point) => Math.hypot(b.x - a.x, hToW(b.y - a.y));

/**
 * The one thing the talent has to keep in their head is which part they are
 * holding, so that is the only state kept here. Touching a part selects it and
 * starts moving it; touching anywhere outside it lets go.
 */
function Editor({
  card,
  adjust,
  onChange,
}: {
  card: ResolvedCard;
  adjust: FaceAdjust;
  onChange: (adjust: FaceAdjust) => void;
}) {
  const [selected, setSelected] = useState<PartKey | null>(null);
  /** How the part being dragged has lined itself up, while it is being dragged
   *  and no longer — see `lib/card-adjust.ts`'s table. */
  const [guide, setGuide] = useState<Guide | null>(null);
  /** The mouse pointer over the card — the hand over a picture, the closed
   *  hand while one is being dragged, a diagonal over a corner. */
  const [cursor, setCursor] = useState<string | undefined>(undefined);
  const host = useRef<HTMLDivElement | null>(null);
  const drag = useRef<Drag | null>(null);
  /** Every finger currently on the card, in the order they arrived. */
  const fingers = useRef(new Map<number, Point>());
  /**
   * What the wheel and the trackpad size the picture from. They are listened
   * to by hand (see below), so they read the card through this rather than
   * through a closure caught when the listener was hung. `adjust` is
   * overwritten the moment a step is sent, not only when the card comes back
   * re-rendered: a wheel turned quickly sends several steps between renders,
   * and each has to grow from the one before it.
   */
  const live = useRef({ card, adjust, onChange });
  live.current = { card, adjust, onChange };

  /** Pointer position in card fractions: x across the width, y down the height. */
  const at = (e: PointerEvent): Point | null => pointAt(e);

  const rectOf = (key: PartKey) => card.parts.find((part) => part.key === key)?.rect ?? null;

  /**
   * What one unit of a part's `dx`/`dy` is worth on the card.
   *
   * A pet's column is slid across the CARD, so its unit is the card. A
   * picture is moved inside its own share of the photo window, so its unit is
   * that share — which is what makes the picture keep up with the finger
   * whatever the share is sized at.
   */
  const travelOf = (key: PartKey): Point => {
    const slot = photoIndex(key) === null ? null : rectOf(key);
    return slot ? { x: slot.width, y: slot.height } : { x: 1, y: 1 };
  };

  // Held to what the card allows before it is stored, not after — so a finger
  // that runs past an edge does not build up travel it has to give back before
  // the part moves again, and the value that reaches the payload is one the
  // card can actually be printed from. A pet's column drops its `dy` on the way
  // in, which is what stops one pet drifting off its row's baseline.
  const set = (key: PartKey, value: Adjust) =>
    onChange(writePart(adjust, key, card.clamp(key, value)));

  /**
   * Every move of the finger is sent to the CARD, not to the page.
   *
   * A phone decides what a touch is FOR from the first move: if it settles on
   * "this is a scroll", it takes the pointer away — `pointercancel` — and
   * whatever was being dragged is left where it stood, which is what "the page
   * scrolls and the photo does not move" looks like. `touch-action: none` is
   * supposed to settle that question in the card's favour and on a desktop
   * browser it does, but it cannot be relied on alone on a phone. So the move
   * is refused outright as well.
   *
   * It has to be hung on the element by hand: React registers its own touch
   * listeners as PASSIVE, and a passive listener's `preventDefault` does
   * nothing at all.
   */
  useEffect(() => {
    const surface = host.current;
    if (!surface) return;
    const refuse = (e: TouchEvent) => {
      if (drag.current) e.preventDefault();
    };
    // Whether a finger is on the glass. Safari announces a two-finger zoom
    // with the same events whether it comes from a phone's screen or from a
    // Mac's trackpad; only the trackpad's is read below, because on a phone
    // the two fingers are already sizing the picture through `onMove`.
    let touching = false;
    const touchStart = () => {
      touching = true;
    };
    const touchEnd = (e: TouchEvent) => {
      touching = e.touches.length > 0;
    };
    // The trackpad's zoom, in Safari: sized from where it started, by the
    // scale Safari reports, about the pointer.
    let zoom: { key: PartKey; from: Adjust } | null = null;
    let pointer: Point | null = null;
    const gestureStart = (e: Event) => {
      e.preventDefault();
      zoom = null;
      if (touching || !pointer) return;
      const { card, adjust } = live.current;
      const key = photoAt(card, pointer);
      if (key) zoom = { key, from: readPart(adjust, key) };
    };
    const gestureChange = (e: Event) => {
      e.preventDefault();
      const scale = (e as Event & { scale?: number }).scale;
      if (touching || !zoom || !pointer || !scale) return;
      zoomTo(zoom.key, zoom.from, zoom.from.scale * scale, pointer);
    };
    const track = (e: MouseEvent) => {
      pointer = pointAt(e);
    };

    /**
     * The wheel, and two fingers spread or closed on a trackpad — which Chrome
     * and Edge hand the page as a wheel with Ctrl held. Over a picture it sizes
     * that picture about the pointer and the page stays where it is; anywhere
     * else it is left alone, and the page scrolls as it always does.
     *
     * Hung by hand for the same reason as `touchmove`: React's wheel listener
     * is passive, so it could not keep the page from scrolling.
     */
    const wheel = (e: WheelEvent) => {
      const point = pointAt(e);
      if (!point) return;
      const { card, adjust } = live.current;
      const key = photoAt(card, point);
      if (!key) return;
      e.preventDefault();
      // Lines and pages are turned into pixels, so a mouse that reports in
      // notches grows the picture by as much as one that reports in pixels.
      const px = e.deltaY * (e.deltaMode === 1 ? 16 : e.deltaMode === 2 ? 400 : 1);
      if (!px) return;
      const from = readPart(adjust, key);
      zoomTo(key, from, from.scale * Math.exp(-px * (e.ctrlKey ? PINCH_RATE : WHEEL_RATE)), point);
    };

    surface.addEventListener("touchmove", refuse, { passive: false });
    surface.addEventListener("touchstart", touchStart, { passive: true });
    surface.addEventListener("touchend", touchEnd, { passive: true });
    surface.addEventListener("touchcancel", touchEnd, { passive: true });
    surface.addEventListener("gesturestart", gestureStart);
    surface.addEventListener("gesturechange", gestureChange);
    surface.addEventListener("mousemove", track);
    surface.addEventListener("wheel", wheel, { passive: false });
    return () => {
      surface.removeEventListener("touchmove", refuse);
      surface.removeEventListener("touchstart", touchStart);
      surface.removeEventListener("touchend", touchEnd);
      surface.removeEventListener("touchcancel", touchEnd);
      surface.removeEventListener("gesturestart", gestureStart);
      surface.removeEventListener("gesturechange", gestureChange);
      surface.removeEventListener("mousemove", track);
      surface.removeEventListener("wheel", wheel);
    };
    // Everything it reads changes on every render, so it is read through
    // `live` and `host`; hanging the listeners again each time would only
    // drop a gesture already in progress.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  /** A pointer's position in card fractions, from any mouse or wheel event. */
  const pointAt = (e: { clientX: number; clientY: number }): Point | null => {
    const box = host.current?.getBoundingClientRect();
    if (!box?.width || !box.height) return null;
    return {
      x: (e.clientX - box.left) / box.width,
      y: (e.clientY - box.top) / box.height,
    };
  };

  /**
   * Sizes one picture to `scale`, keeping the spot under `point` where it is —
   * the way a picture grows under the pointer anywhere else on a computer.
   * Held to what the slot allows on the way in, exactly as a drag is: never
   * smaller than its slot, never pulled off any of its edges.
   */
  const zoomTo = (key: PartKey, from: Adjust, scale: number, point: Point) => {
    const { card, adjust, onChange: send } = live.current;
    const slot = card.parts.find((part) => part.key === key)?.rect;
    if (!slot || !from.scale) return;
    // The pointer, in the slot's own fractions from its centre — the units the
    // picture's `dx`/`dy` are kept in.
    const u = (point.x - (slot.x + slot.width / 2)) / slot.width;
    const v = (point.y - (slot.y + slot.height / 2)) / slot.height;
    const grow = scale / from.scale;
    const next = writePart(
      adjust,
      key,
      card.clamp(key, {
        scale,
        dx: u + (from.dx - u) * grow,
        dy: v + (from.dy - v) * grow,
      }),
    );
    live.current = { ...live.current, adjust: next };
    setSelected(key);
    send(next);
  };

  /**
   * Every later move of this finger is delivered to the SURFACE, wherever the
   * finger actually is — so a corner pulled right off the card keeps resizing,
   * and a part dragged past the edge keeps moving.
   *
   * The surface takes the capture rather than the handle that was touched: a
   * handle is a few millimetres across and the finger leaves it immediately,
   * and an element that stops being the pointer's target stops being told
   * where the pointer went.
   */
  const capture = (e: PointerEvent<HTMLElement>) => {
    // A phone can have taken the pointer away before this runs; the drag can
    // still be followed from the events that reach the surface by bubbling.
    try {
      host.current?.setPointerCapture(e.pointerId);
    } catch {
      /* nothing to capture */
    }
  };

  /**
   * The corner handle under a pointer, if any: the nearest one within reach.
   * Measured in screen pixels, from where the square is DRAWN — tucked inside
   * its corner — so two pictures side by side each keep their own corner on
   * their own side of the line between them.
   */
  const handleAt = (e: { clientX: number; clientY: number }): { key: PartKey; corner: Corner } | null => {
    const box = host.current?.getBoundingClientRect();
    if (!box?.width || !box.height) return null;
    let best: { key: PartKey; corner: Corner; d: number } | null = null;
    for (const part of card.parts) {
      if (photoIndex(part.key) === null) continue;
      const seen = seenRect(part.rect);
      for (const corner of CORNERS) {
        const c = cornerOf(seen, corner);
        const inX = corner[1] === "l" ? 1 : -1;
        const inY = corner[0] === "t" ? 1 : -1;
        const cx = box.left + c.x * box.width + (inX * HANDLE_PX) / 2;
        const cy = box.top + c.y * box.height + (inY * HANDLE_PX) / 2;
        const d = Math.hypot(e.clientX - cx, e.clientY - cy);
        if (d <= HANDLE_REACH_PX && (!best || d < best.d)) best = { key: part.key, corner, d };
      }
    }
    return best && { key: best.key, corner: best.corner };
  };

  /** What the mouse pointer shows when nothing is held: see `cursor`. */
  const hoverCursor = (e: PointerEvent): string | undefined => {
    const handle = handleAt(e);
    if (handle) return CORNER_CURSOR[handle.corner];
    const point = at(e);
    const key = point && hit(card, point, selected);
    return key && photoIndex(key) !== null ? "grab" : undefined;
  };

  /** The two fingers a pinch is being read from, oldest first. */
  const pair = () => [...fingers.current.values()].slice(0, 2);

  const onDown = (e: PointerEvent<HTMLDivElement>) => {
    const point = at(e);
    if (!point) return;
    fingers.current.set(e.pointerId, point);
    const held = drag.current;

    // A second finger on the part already in hand turns the drag into a pinch:
    // the same part, now sized by how far apart the two fingers are.
    if (held && fingers.current.size === 2 && PINCHABLE(held.key)) {
      const [a, b] = pair();
      capture(e);
      drag.current = {
        kind: "pinch",
        key: held.key,
        from: readPart(adjust, held.key),
        start: grip(a, b),
      };
      return;
    }
    // A third finger, or a second on a part that is not sized this way, is
    // left to rest: the drag already in hand carries on unchanged.
    if (held) return;

    // A picture's corner, before the picture itself: the corner sits on it.
    const handle = handleAt(e);
    if (handle) {
      const slot = rectOf(handle.key);
      if (slot) {
        const seen = seenRect(slot);
        const anchor = cornerOf(seen, OPPOSITE[handle.corner]);
        const reach = apart(anchor, point);
        if (reach) {
          setSelected(handle.key);
          capture(e);
          drag.current = {
            kind: "corner",
            key: handle.key,
            corner: handle.corner,
            from: readPart(adjust, handle.key),
            anchor,
            reach,
          };
          setCursor(CORNER_CURSOR[handle.corner]);
          return;
        }
      }
    }

    const key = hit(card, point, selected);
    setSelected(key);
    if (!key) return;
    capture(e);
    drag.current = { kind: "move", key, from: readPart(adjust, key), start: point };
    if (photoIndex(key) !== null) setCursor("grabbing");
  };

  const onMove = (e: PointerEvent<HTMLDivElement>) => {
    const point = at(e);
    if (!point) return;
    if (fingers.current.has(e.pointerId)) fingers.current.set(e.pointerId, point);
    const d = drag.current;
    if (!d) {
      if (e.pointerType === "mouse") {
        const next = hoverCursor(e);
        if (next !== cursor) setCursor(next);
      }
      return;
    }

    if (d.kind === "corner") {
      // Pulled away from the corner across from it, the picture grows; pushed
      // towards it, it shrinks — about that far corner, which stays put.
      zoomTo(d.key, d.from, (d.from.scale * apart(d.anchor, point)) / d.reach, d.anchor);
      return;
    }

    const unit = travelOf(d.key);

    if (d.kind === "pinch") {
      const [a, b] = pair();
      if (!a || !b || !d.start.spread) return;
      const now = grip(a, b);
      // How much further apart the fingers are is how much bigger the picture
      // is, and the point between them takes the picture along with it.
      set(d.key, {
        scale: (d.from.scale * now.spread) / d.start.spread,
        dx: d.from.dx + (now.centre.x - d.start.centre.x) / unit.x,
        dy: d.from.dy + (now.centre.y - d.start.centre.y) / unit.y,
      });
      return;
    }

    // Lined up on the way IN, so what is stored is what the talent watched it
    // stop on — and the line that says why is drawn from the same answer.
    const { adjust: held, guide: line } = card.snap(d.key, {
      ...d.from,
      dx: d.from.dx + (point.x - d.start.x) / unit.x,
      dy: d.from.dy + (point.y - d.start.y) / unit.y,
    });
    setGuide(line);
    onChange(writePart(adjust, d.key, held));
  };

  const release = (e: PointerEvent<HTMLDivElement>) => {
    fingers.current.delete(e.pointerId);
    const d = drag.current;
    if (!d) return;
    setGuide(null);
    if (!fingers.current.size) {
      drag.current = null;
      setCursor(e.pointerType === "mouse" ? hoverCursor(e) : undefined);
      return;
    }
    // One finger of a pinch lifted and the other is still down: carry on from
    // where THAT one is, measured afresh, so nothing jumps.
    const [next] = pair();
    drag.current = { kind: "move", key: d.key, from: readPart(adjust, d.key), start: next };
  };

  const rect = selected ? rectOf(selected) : null;

  return (
    <div
      ref={host}
      // `select-none` matters as much as `touch-none`: without it a drag over
      // the card starts one of the browser's own gestures — a text selection,
      // and from a second press on that selection a native drag — which takes
      // the pointer away mid-move and leaves the part stranded. On a phone the
      // press-and-hold callout over the card's pictures does the same, so that
      // is turned off here too.
      className="absolute inset-0 touch-none select-none"
      style={{ WebkitTouchCallout: "none", cursor }}
      onPointerDown={onDown}
      onPointerMove={onMove}
      onPointerUp={release}
      onPointerCancel={release}
    >
      {/* What can be picked up. A faint dotted frame round every pet's column,
          for as long as the card is being laid out — this screen is the one
          that says what can be moved, and the confirmation screen (which has
          no editor at all) is where the finished card is seen. The pictures
          say it with their corner handles instead, below. */}
      {card.parts
        .filter((part) => part.key !== selected && photoIndex(part.key) === null)
        .map((part) => (
          <div
            key={part.key}
            aria-hidden
            data-movable=""
            className="absolute border border-dotted pointer-events-none"
            style={{ ...frame(part.rect), borderColor: MARK, opacity: 0.45 }}
          />
        ))}

      {/* How the part being dragged has lined itself up. It exists only while
          the finger is down: let go and it is gone. */}
      {guide && <GuideMark guide={guide} />}

      {selected && rect && (
        // The frame the part in hand is wearing. A picture's is cut to what
        // can be seen of it, so it meets the handles at their corners.
        <div
          data-selected=""
          className="absolute border-2 pointer-events-none"
          style={{
            ...frame(photoIndex(selected) === null ? rect : seenRect(rect)),
            borderColor: MARK,
          }}
        />
      )}

      {/* Every picture's four corners, always: the square handles anyone who
          has edited a picture anywhere knows to pull. Each is tucked inside
          its own corner, so two pictures side by side never share one. They
          are drawn on the editor only — the print file and the finished card
          are drawn from the card's values, not from this screen. */}
      {card.parts
        .filter((part) => photoIndex(part.key) !== null)
        .flatMap((part) => {
          const seen = seenRect(part.rect);
          return CORNERS.map((corner) => {
            const c = cornerOf(seen, corner);
            return (
              <div
                key={`${part.key}-${corner}`}
                aria-hidden
                data-handle={corner}
                data-part={part.key}
                className="absolute bg-white border-[1.5px] pointer-events-none shadow-sm"
                style={{
                  left: pct(c.x),
                  top: pct(c.y),
                  width: HANDLE_PX,
                  height: HANDLE_PX,
                  borderColor: MARK,
                  transform: `translate(${corner[1] === "l" ? 0 : -100}%, ${corner[0] === "t" ? 0 : -100}%)`,
                }}
              />
            );
          });
        })}
    </div>
  );
}

/**
 * The mark that says why a part stopped where it did.
 *
 * A line down the card means it is on the card's own middle; two short lines
 * of the same length, one in each gap, mean the gaps either side have come out
 * equal. They have to look different, or the two say nothing.
 */
function GuideMark({ guide }: { guide: Guide }) {
  if (guide.kind === "middle") {
    return (
      <div
        aria-hidden
        data-guide="middle"
        className="absolute top-0 bottom-0 w-px -translate-x-1/2 pointer-events-none"
        style={{ left: pct(guide.x), backgroundColor: MARK }}
      />
    );
  }
  return (
    <>
      {guide.spans.map((span, i) => (
        <div
          key={i}
          aria-hidden
          data-guide="gap"
          className="absolute h-px -translate-y-1/2 pointer-events-none"
          style={{
            left: pct(span.from),
            width: pct(span.to - span.from),
            top: pct(guide.y),
            backgroundColor: MARK,
          }}
        />
      ))}
    </>
  );
}

/**
 * The picture under a point, if any: only where the photo can actually be seen
 * — inside its slot and above the ribbon, with no slop — so the wheel never
 * takes the page's scroll anywhere that does not look like the photo.
 */
function photoAt(card: ResolvedCard, point: Point): PartKey | null {
  if (!inside(photoClip(card.photo), point)) return null;
  const part = card.parts.find(
    ({ key, rect }) =>
      photoIndex(key) !== null &&
      point.x >= rect.x &&
      point.x <= rect.x + rect.width &&
      point.y >= rect.y &&
      point.y <= rect.y + rect.height,
  );
  return part?.key ?? null;
}

/** Whether a point lies inside a polygon given in card fractions. */
function inside(polygon: readonly (readonly [number, number])[], { x, y }: Point): boolean {
  let hit = false;
  for (let i = 0, j = polygon.length - 1; i < polygon.length; j = i++) {
    const [xi, yi] = polygon[i];
    const [xj, yj] = polygon[j];
    if (yi > y !== yj > y && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) hit = !hit;
  }
  return hit;
}

/**
 * Which part a touch landed on: the topmost one whose box holds it. The parts
 * arrive from `lib/card-adjust.ts` already in that order, and the part already
 * being held wins a tie, so a finger coming back to it never jumps to a
 * neighbour.
 */
function hit(
  card: ResolvedCard,
  point: Point,
  selected: PartKey | null,
): PartKey | null {
  const padY = wToH(TOUCH_SLOP);
  const inside = ({ rect }: { rect: CardRect }) =>
    point.x >= rect.x - TOUCH_SLOP &&
    point.x <= rect.x + rect.width + TOUCH_SLOP &&
    point.y >= rect.y - padY &&
    point.y <= rect.y + rect.height + padY;

  const held = card.parts.find((part) => part.key === selected);
  if (held && inside(held)) return held.key;
  return card.parts.find(inside)?.key ?? null;
}
