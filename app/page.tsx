"use client";

import { useEffect, useState } from "react";
import { StepIndicator } from "./components/StepIndicator";
import { Step1PetCount } from "./components/Step1PetCount";
import { Step2PetInfo } from "./components/Step2PetInfo";
import { Step3Account } from "./components/Step3Account";
import { Step4Photos } from "./components/Step4Photos";
import { Step5Confirm } from "./components/Step5Confirm";
import type { FormData, Pet, PetPhoto } from "@/lib/types";
import { type FaceAdjust, untouchedCard } from "@/lib/card-adjust";
import { getLineUserId, initLiff } from "@/lib/liff";
import { generateMeishiCardImage } from "@/lib/card-image";
import { generateMeishiQr } from "@/lib/qr";
import { buildSubmitPayload, postMeishiOrder, toPrintInput } from "@/lib/submit";
import { generateMeishiPrintPdf } from "@/lib/print";
import {
  buildMeishiSource,
  loadMeishiEdit,
  newClientOrderId,
  postMeishiEdit,
  uploadMeishiSources,
} from "@/lib/meishi-source";

const TOTAL_STEPS = 5;

/** The step a card that is being fixed opens on: the card itself. */
const PREVIEW_STEP = 4;

/**
 * A card opened to be fixed — `?edit=<token>` — rather than ordered.
 * `loading` while its source and pictures are fetched, `ready` once the form
 * holds them, `failed` when the token is no good or anything cannot be read.
 */
type Edit = { token: string; status: "loading" | "ready" | "failed" };

const editTokenInUrl = (): string | null => {
  const token = new URLSearchParams(window.location.search).get("edit");
  return token && token.trim() ? token.trim() : null;
};

const initialPet = (): Pet => ({ breed: "", name: "" });

const initialData: FormData = {
  petCount: 1,
  pets: [initialPet(), initialPet(), initialPet()],
  photos: [null, null, null],
  composedPhoto: null,
  adjust: untouchedCard(), // every part exactly where the design put it
  qr: null,
  ig_handle: "",
  ig_name: "",
  owner_name: "",
};

export default function Page() {
  const [step, setStep] = useState(1);
  const [data, setData] = useState<FormData>(initialData);
  const [lineUserId, setLineUserId] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [submitError, setSubmitError] = useState<string | null>(null);
  const [submitted, setSubmitted] = useState(false);
  // The finished card as one picture, for the talent to look at and to press
  // and hold. Drawn once the order is away and shown, nothing else: it is not
  // in the payload and nothing sent to GAS is built from it.
  const [cardImage, setCardImage] = useState<string | null>(null);
  // Set only when the form was opened to fix a card already ordered. Staff
  // open that link in an ordinary browser, so LINE is not asked to log anyone
  // in, and the card is sent back to the ops app instead of to GAS.
  const [edit, setEdit] = useState<Edit | null>(null);

  useEffect(() => {
    const token = editTokenInUrl();
    if (!token) {
      initLiff().then(() => {
        setLineUserId(getLineUserId());
      });
      return;
    }
    setEdit({ token, status: "loading" });
    let dropped = false;
    loadMeishiEdit(token)
      .then(({ source: _source, ...values }) => {
        if (dropped) return;
        setData((d) => ({ ...d, ...values, composedPhoto: null }));
        setStep(PREVIEW_STEP);
        setEdit({ token, status: "ready" });
      })
      .catch((e) => {
        console.error("[edit] could not open the card", e);
        if (!dropped) setEdit({ token, status: "failed" });
      });
    return () => {
      dropped = true;
    };
  }, []);

  // Regenerate the styled QR whenever the Instagram handle changes. One
  // result feeds both the preview and the print PDF, so the QR on screen and
  // the QR on the card are guaranteed to be the same one.
  useEffect(() => {
    let cancelled = false;
    const handle = data.ig_handle.trim();
    if (!handle) {
      setData((d) => (d.qr === null ? d : { ...d, qr: null }));
      return;
    }
    generateMeishiQr(handle)
      .then((qr) => {
        if (!cancelled) setData((d) => ({ ...d, qr }));
      })
      .catch((e) => console.error("QR generation failed", e));
    return () => {
      cancelled = true;
    };
  }, [data.ig_handle]);

  const setPetCount = (n: 1 | 2 | 3) => setData((d) => ({ ...d, petCount: n }));
  const setPets = (pets: Pet[]) => setData((d) => ({ ...d, pets }));
  const setPhotos = (photos: (PetPhoto | null)[]) =>
    setData((d) => ({ ...d, photos }));
  const setComposed = (composedPhoto: string) =>
    setData((d) => ({ ...d, composedPhoto }));
  const setFrontAdjust = (front: FaceAdjust) =>
    setData((d) => ({ ...d, adjust: { ...d.adjust, front } }));
  const setAccount = (v: { ig_handle: string; ig_name: string; owner_name: string }) =>
    setData((d) => ({ ...d, ...v }));

  const next = () => setStep((s) => Math.min(TOTAL_STEPS, s + 1));
  const back = () => setStep((s) => Math.max(1, s - 1));

  // Fixing a card: the same print file, drawn the same way, goes back to the
  // ops app in place of the one the order was sent with — and with it the
  // values it was drawn from, so the card can be fixed again from here.
  const resubmit = async (token: string) => {
    setSubmitError(null);
    if (!data.composedPhoto) {
      setSubmitError("写真が準備できていません。");
      return;
    }
    setSubmitting(true);
    try {
      const print = await generateMeishiPrintPdf(toPrintInput(data));
      await postMeishiEdit(token, print, buildMeishiSource(data));
      try {
        setCardImage(await generateMeishiCardImage(toPrintInput(data)));
      } catch (e) {
        console.error("card image failed", e);
      }
      setSubmitted(true);
    } catch (e) {
      console.error(e);
      setSubmitError("送信に失敗しました。電波の良い場所で再度お試しください。");
    } finally {
      setSubmitting(false);
    }
  };

  const submit = async () => {
    if (edit) {
      if (edit.status === "ready") await resubmit(edit.token);
      return;
    }
    setSubmitError(null);

    const gasUrl = process.env.NEXT_PUBLIC_GAS_URL;
    if (!gasUrl) {
      setSubmitError("送信先URLが設定されていません。管理者にお問い合わせください。");
      return;
    }
    if (!data.composedPhoto) {
      setSubmitError("写真が準備できていません。");
      return;
    }

    setSubmitting(true);
    try {
      // Rendering the print-ready PDF lives in lib/submit + lib/print, not in
      // this handler, so the same two calls can be made from a payment
      // completion handler later. It is the slow part of sending, and what
      // says so on screen is the turning mark on the button in Step5Confirm.
      //
      // The original pictures and source.json go up beside the order first,
      // so the card can be fixed later without asking the talent again. They
      // start going up while the PDF is drawn; the order waits for them, but
      // a failure there never stops it — `uploadMeishiSources` does not throw.
      const clientOrderId = newClientOrderId();
      const kept = uploadMeishiSources(clientOrderId, data);
      const payload = await buildSubmitPayload(data, lineUserId, clientOrderId);
      await kept;
      await postMeishiOrder(gasUrl, payload);
      // The order has gone. The picture of the card is for the talent to keep,
      // so failing to draw one must not turn a sent order into an error.
      try {
        setCardImage(await generateMeishiCardImage(toPrintInput(data)));
      } catch (e) {
        console.error("card image failed", e);
      }
      setSubmitted(true);
    } catch (e) {
      console.error(e);
      setSubmitError("送信に失敗しました。電波の良い場所で再度お試しください。");
    } finally {
      setSubmitting(false);
    }
  };

  // Nothing closes this screen but the talent: the order is away, and the card
  // they just made is on it to look at and to keep.
  if (submitted) {
    return (
      <main className="mx-auto w-full max-w-[480px] min-h-screen p-6 flex flex-col items-center justify-center text-center">
        <div className="w-16 h-16 rounded-full bg-[#2D6A4F] text-white flex items-center justify-center text-3xl mb-4">
          ✓
        </div>
        {edit ? (
          <h1 className="text-xl font-bold mb-2">差し替えました</h1>
        ) : (
          <>
            <h1 className="text-xl font-bold mb-2">送信完了しました</h1>
            <p className="text-sm text-gray-600">
              ご注文ありがとうございます。確認次第、ご連絡いたします。
            </p>
          </>
        )}
        {/* The finished card, as a picture of itself. A plain <img> carrying
            its own image data is what a phone offers to save on a
            press-and-hold, so there is no button to save it with — and
            nothing is laid over it that would take that press away. */}
        {cardImage && (
          <div className="relative mt-6 w-full max-w-[280px]">
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img
              src={cardImage}
              alt="完成した名刺"
              data-card-image=""
              className="block w-full rounded shadow-sm"
            />
            {/* The one line that says the press-and-hold is there — the card
                itself gives no sign of it. It hangs off the bottom of the
                card rather than sitting under it in the flow: this screen is
                centred vertically, so a line of ordinary text below the card
                would push the card up. Out of the flow, the card stays where
                it was to the pixel. It is set small and grey, like the other
                hints in the form, so the card is still the thing being
                looked at. */}
            <p className="absolute inset-x-0 top-full mt-2 text-xs text-gray-500">
              長押しで保存できます
            </p>
          </div>
        )}
      </main>
    );
  }

  // A card that cannot be opened says that and nothing else; one that is still
  // on its way shows nothing of the form yet, so no step is shown empty.
  if (edit && edit.status !== "ready") {
    return (
      <main className="mx-auto w-full max-w-[480px] min-h-screen p-6 flex items-center justify-center text-center">
        <p className="text-sm text-gray-600" data-edit-status={edit.status}>
          {edit.status === "failed" ? "この名刺は直せません" : "読み込み中…"}
        </p>
      </main>
    );
  }

  return (
    <main className="mx-auto w-full max-w-[480px] min-h-screen p-4 pb-12">
      <header className="text-center pt-2 pb-1">
        <h1 className="text-lg font-bold text-[#2D6A4F]">anicas 名刺フォーム</h1>
      </header>
      <StepIndicator current={step} total={TOTAL_STEPS} />

      <section className="mt-2">
        {step === 1 && (
          <Step1PetCount
            value={data.petCount}
            onChange={setPetCount}
            onNext={next}
          />
        )}
        {step === 2 && (
          <Step2PetInfo
            pets={data.pets.slice(0, data.petCount)}
            onChange={(pets) => {
              const merged = data.pets.slice();
              pets.forEach((p, i) => (merged[i] = p));
              setPets(merged);
            }}
            onNext={next}
            onBack={back}
          />
        )}
        {step === 3 && (
          <Step3Account
            igHandle={data.ig_handle}
            igName={data.ig_name}
            ownerName={data.owner_name}
            onChange={setAccount}
            onNext={next}
            onBack={back}
          />
        )}
        {step === 4 && (
          <Step4Photos
            petCount={data.petCount}
            pets={data.pets}
            photos={data.photos}
            qrSrc={data.qr?.png ?? null}
            igHandle={data.ig_handle}
            igName={data.ig_name}
            ownerName={data.owner_name}
            adjust={data.adjust.front}
            photosLocked={edit !== null}
            onPhotosChange={setPhotos}
            onComposed={setComposed}
            onAdjustChange={setFrontAdjust}
            onNext={next}
            onBack={back}
          />
        )}
        {step === 5 && (
          <Step5Confirm
            data={data}
            submitting={submitting}
            error={submitError}
            onSubmit={submit}
            onBack={back}
          />
        )}
      </section>
    </main>
  );
}
