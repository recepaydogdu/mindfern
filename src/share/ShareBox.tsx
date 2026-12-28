import "./share.css";
import { useEffect, useRef, useState } from "react";
import type { Capture } from "../home/capture";
import { type MessageKey, useTranslate } from "../i18n";
import { shares, wouldLose } from "../store/backend";
import type { Workspace } from "../store/workspace";
import { Layer } from "../ui/Layer";
import type { ToastMessage } from "../ui/Toast";
import type { News, Share } from "./shares";

/** Kutu açılır açılmaz gelen dokunuş sayılmaz: başka bir sayfada iki kez dokunan kişi görmediği yazıyı kaydetmesin. */
const CALM = 600;

interface Props {
  space: Workspace;
  capture: Capture;
  /** Birden çok alan varsa açık olanın adı. */
  spaceName?: string;
  /** Önünde ilk açılışın karşılaması var; yazı onun bitmesini bekler. */
  paused?: boolean;
  onOpen: (page: string) => void;
  onSay: (message: ToastMessage) => void;
}

/** Telefondan gönderilen yazı, kişi görüp onaylayınca Gelenler'e yazılır. Hiçbir durumda kendiliğinden kaydolmaz. */
export function ShareBox({ paused = false, ...props }: Props) {
  const { space } = props;
  const [list, setList] = useState<Share[]>([]);
  const [news, setNews] = useState<News>();
  /** Kutusu açıkken düzeltilen yazı. */
  const edited = useRef<string>(undefined);
  const looked = useRef(false);
  // Kutu yalnız sayfa açılırken gelir. Sonradan duyulan haber açık kutuyu kapatır, yenisini açmaz: kişi yazıyor olabilir.
  useEffect(() => {
    if (!shares || paused || looked.current) return;
    looked.current = true;
    void shares.waiting().then((waiting) => {
      // Satırı çoktan yazılmışsa (uygulama tam o anda kapanmıştır) yeniden sorulmaz.
      for (const { id } of waiting) if (space.page(id)) void shares!.drop(id);
      setList(waiting.filter(({ id }) => !space.page(id)));
      if (shares!.news !== "empty" || !waiting.length) setNews(shares!.news);
      shares!.news = undefined;
    });
  }, [space, paused]);
  useEffect(
    () =>
      shares?.subscribe(async () => {
        const left = new Set((await shares!.waiting()).map(({ id }) => id));
        setList((now) => {
          const open = now.at(-1);
          // Öbür sekmede yanıtlandı; sıradakiler sonraki açılışı bekler. Düzeltilmekte olan yazı kişinin elinden alınmaz.
          if (open && !left.has(open.id) && edited.current !== open.id) return [];
          return now.filter((each) => each === open || left.has(each.id));
        });
      }),
    [],
  );
  if (paused) return null;
  if (news) return <NewsBox news={news} onClose={() => setNews(undefined)} />;
  // En son paylaşılan önce sorulur; kişinin az önce yaptığı odur.
  const share = list.at(-1);
  if (!share) return null;
  return (
    <AskBox
      key={share.id}
      {...props}
      share={share}
      count={list.length}
      onForgetAll={() => {
        setList([]);
        for (const { id } of list) void shares!.drop(id);
      }}
      onEdit={() => (edited.current = share.id)}
      onLater={() => setList([])}
      onClose={(forget) => {
        setList((now) => now.filter((each) => each !== share));
        if (forget) void shares!.drop(share.id);
      }}
    />
  );
}

const NEWS: Record<News, [MessageKey, MessageKey]> = {
  empty: ["share.empty", "share.empty.body"],
  long: ["share.missed", "share.long"],
  busy: ["share.missed", "share.busy"],
  full: ["share.missed", "share.full"],
};
function NewsBox({ news, onClose }: { news: News; onClose: () => void }) {
  const t = useTranslate();
  const [title, body] = NEWS[news];
  return (
    <Layer label={t(title)} className="box confirm" onClose={onClose}>
      <h2>{t(title)}</h2>
      <p>{t(body)}</p>
      <div className="actions">
        <button type="button" className="button-main" data-autofocus onClick={onClose}>
          {t("dialog.close")}
        </button>
      </div>
    </Layer>
  );
}

interface AskProps extends Omit<Props, "paused"> {
  share: Share;
  /** Bununla birlikte bekleyenler. */
  count: number;
  onForgetAll: () => void;
  onEdit: () => void;
  onLater: () => void;
  onClose: (forget: boolean) => void;
}
function AskBox({ share, count, space, capture, spaceName, onOpen, onSay, onEdit, onLater, onForgetAll, onClose }: AskProps) {
  const t = useTranslate();
  const [text, setText] = useState(share.text);
  const [busy, setBusy] = useState(false);
  /** Aynı yazının Gelenler'deki satırı. */
  const [same, setSame] = useState<string>();
  const [problem, setProblem] = useState<MessageKey>();
  const shown = useRef(performance.now());
  const touched = useRef(false);
  useEffect(() => {
    let on = true;
    void capture.received(share.text).then((found) => on && setSame(found));
    return () => void (on = false);
  }, []);
  // Kutu, pencere arkadayken açılmış olabilir; süre kişi onu görmeye başlayınca işler.
  useEffect(() => {
    const restart = () => void (shown.current = performance.now());
    window.addEventListener("focus", restart);
    document.addEventListener("visibilitychange", restart);
    return () => {
      window.removeEventListener("focus", restart);
      document.removeEventListener("visibilitychange", restart);
    };
  }, []);
  // Düzeltme, sekme kapansa da kaybolmaz.
  useEffect(() => {
    // Düzeltip ilk hâline dönen de saklanır; yoksa aradaki taslak geri gelirdi.
    if (!touched.current) return;
    const keep = () => void shares!.draft(share.id, text);
    const soon = setTimeout(keep, 150);
    window.addEventListener("pagehide", keep);
    return () => {
      clearTimeout(soon);
      window.removeEventListener("pagehide", keep);
    };
  }, [text]);
  const place = capture.inboxName();
  const save = async () => {
    if (busy || !text.trim() || document.visibilityState !== "visible" || !document.hasFocus() || performance.now() - shown.current < CALM) return;
    setBusy(true);
    try {
      const found = await capture.received(text);
      if (found) return setSame(found);
      // Öbür sekmede yanıtlandıysa buradaki düzeltilmiş hâli ayrı satır olur. Düzeltilmemişse kimliği aynı kalır, tek satır çıkar.
      const answered = text !== share.text && (!(await shares!.draft(share.id, text)) || !!space.page(share.id));
      const saved = capture.receive(answered ? crypto.randomUUID() : share.id, text);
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
  /** Öbür sekmede yanıtlanmışsa düzeltme ayrı bir yazı olarak bekler. */
  const keepEdit = async () => {
    if (!(await shares!.draft(share.id, text))) await shares!.put({ text });
  };
  const later = () => {
    onLater();
    if (text !== share.text && text.trim()) void keepEdit();
    else if (touched.current) void shares!.draft(share.id, text);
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
        readOnly={busy}
        onChange={(event) => {
          touched.current = true;
          onEdit();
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
      {count > 1 && (
        <button type="button" className="share-all" disabled={busy} onClick={onForgetAll}>
          {t("share.dropAll", { count: String(count) })}
        </button>
      )}
    </Layer>
  );
}
