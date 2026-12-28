import "./share.css";
import { useEffect, useRef, useState } from "react";
import type { Capture } from "../home/capture";
import { type MessageKey, useTranslate } from "../i18n";
import { shares, wouldLose } from "../store/backend";
import type { Workspace } from "../store/workspace";
import { Layer } from "../ui/Layer";
import type { ToastMessage } from "../ui/Toast";
import type { Share } from "./shares";

/** Kutu açılır açılmaz gelen dokunuş sayılmaz: başka bir sayfada iki kez dokunan kişi görmediği yazıyı kaydetmesin. */
const CALM = 600;

interface Props {
  space: Workspace;
  capture: Capture;
  /** Birden çok alan varsa açık olanın adı. */
  spaceName?: string;
  onOpen: (page: string) => void;
  onSay: (message: ToastMessage) => void;
}

/** Telefondan gönderilen yazı, kişi görüp onaylayınca Gelenler'e yazılır. Hiçbir durumda kendiliğinden kaydolmaz. */
export function ShareBox(props: Props) {
  const { space } = props;
  const [list, setList] = useState<Share[]>([]);
  /** Bu ekranda yanıtlananlar; silinmeleri gecikse de yeniden sorulmaz. */
  const answered = useRef(new Set<string>());
  const [empty, setEmpty] = useState(false);
  useEffect(() => {
    if (!shares) return;
    const look = async () => {
      const waiting = await shares!.waiting();
      // Satırı çoktan yazılmışsa (uygulama tam o anda kapanmıştır) yeniden sorulmaz.
      const done = waiting.filter(({ id }) => space.page(id));
      for (const { id } of done) if (!answered.current.has(id)) answered.current.add(id), void shares!.drop(id);
      setList(waiting.filter(({ id }) => !answered.current.has(id)));
      if (shares!.arrived && !waiting.length) setEmpty(true);
      shares!.arrived = false;
    };
    void look();
    return shares.subscribe(() => void look());
  }, [space]);
  // En son paylaşılan önce sorulur; kişinin az önce yaptığı odur.
  const share = list.at(-1);
  const close = ({ id }: Share, forget: boolean) => {
    answered.current.add(id);
    setList((now) => now.filter((each) => each.id !== id));
    if (forget) void shares!.drop(id);
  };
  if (!share) return empty ? <EmptyBox onClose={() => setEmpty(false)} /> : null;
  return <AskBox key={share.id} {...props} share={share} onClose={(forget) => close(share, forget)} />;
}

function EmptyBox({ onClose }: { onClose: () => void }) {
  const t = useTranslate();
  return (
    <Layer label={t("share.box")} className="box confirm" onClose={onClose}>
      <h2>{t("share.empty")}</h2>
      <p>{t("share.empty.body")}</p>
      <div className="actions">
        <button type="button" className="button-main" data-autofocus onClick={onClose}>
          {t("dialog.close")}
        </button>
      </div>
    </Layer>
  );
}

function AskBox({ share, space, capture, spaceName, onOpen, onSay, onClose }: Props & { share: Share; onClose: (forget: boolean) => void }) {
  const t = useTranslate();
  const [text, setText] = useState(share.text);
  const [busy, setBusy] = useState(false);
  /** Aynı yazının Gelenler'deki satırı. */
  const [same, setSame] = useState<string>();
  const [problem, setProblem] = useState<MessageKey>();
  const shown = useRef(performance.now());
  useEffect(() => {
    let on = true;
    void capture.received(share.text).then((found) => on && setSame(found));
    return () => void (on = false);
  }, []);
  const place = capture.inboxName();
  const save = async () => {
    if (busy || !text.trim() || performance.now() - shown.current < CALM) return;
    setBusy(true);
    try {
      const found = await capture.received(text);
      if (found) return setSame(found);
      const saved = capture.receive(share.id, text);
      // Yazı giden kutusunda saklanmadan bekleyen kopyası silinmez; silinemezse kimliğinden tanınır.
      const safe = (await space.saver.flush()) && !wouldLose();
      onClose(safe);
      onSay({ text: t("capture.added", { place: saved.place }), action: { label: t("capture.open"), run: () => onOpen(saved.page) } });
    } catch (error) {
      console.error("Paylaşılan yazı kaydedilemedi", error);
      setProblem("share.failed");
    } finally {
      setBusy(false);
    }
  };
  const later = () => {
    onClose(false);
    onSay({ text: t("share.later") });
  };
  return (
    <Layer label={t("share.box")} className="box confirm share-box" onClose={later}>
      {/* Odak bir düğmede başlamaz: basılı kalan Enter bir şey kaydetmesin ya da silmesin. */}
      <h2 tabIndex={-1} data-autofocus>
        {t("share.box")}
      </h2>
      <textarea
        className="field"
        aria-label={t("share.text")}
        value={text}
        rows={6}
        onChange={(event) => {
          setText(event.target.value);
          setSame(undefined);
          setProblem(undefined);
        }}
      />
      {share.cut && <p className="problem">{t("share.cut")}</p>}
      <p role="status">{same ? t("share.same", { place }) : t("share.place", { place: spaceName ? `${place} · ${spaceName}` : place })}</p>
      {problem && (
        <p role="alert" className="problem">
          {t(problem)}
        </p>
      )}
      <div className="actions">
        <button type="button" className="button" disabled={busy} onClick={() => onClose(true)}>
          {t("dialog.cancel")}
        </button>
        {same ? (
          <button
            type="button"
            className="button-main"
            onClick={() => {
              onClose(true);
              onOpen(same);
            }}
          >
            {t("share.openSame")}
          </button>
        ) : (
          <button type="button" className="button-main" disabled={busy || !text.trim()} onClick={() => void save()}>
            {t("capture.save")}
          </button>
        )}
      </div>
    </Layer>
  );
}
