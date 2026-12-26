import "./home.css";
import { CalendarBlank, Check, CheckSquare, FileText, KeyReturn, Sparkle } from "@phosphor-icons/react";
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { type Language, LanguageContext, useTranslate } from "../i18n";
import { setRegion } from "../i18n/region";
import { system } from "../shell/system";
import { applyLook } from "../theme/look";
import { watchMode } from "../theme/mode";
import { Water } from "../theme/Water";
import { type CaptureTarget, TARGETS } from "./capture";
import { KIND_ICONS } from "./CaptureBox";
import { describe } from "./describe";
import type { QuickEvents } from "./quickLink";
import { understand } from "./understand";
import { keyText, mainKey, otherKey } from "../actions/modifier";

const ICONS = { auto: Sparkle, tasks: CheckSquare, today: CalendarBlank, page: FileText } as const;
const REPLY_MS = 6000;
const KEEP_MS = 500;

export function Quick({ language: first }: { language: Language }) {
  const [language, setLanguage] = useState(first);
  return (
    <LanguageContext value={language}>
      <QuickBody language={language} onLanguage={setLanguage} />
    </LanguageContext>
  );
}

function QuickBody({ language, onLanguage }: { language: Language; onLanguage: (language: Language) => void }) {
  const t = useTranslate();
  const field = useRef<HTMLTextAreaElement>(null);
  const [setup, setSetup] = useState<Pick<QuickEvents["quick-setup"], "look" | "mode" | "space">>();
  const [text, setText] = useState("");
  const [target, setTarget] = useState<CaptureTarget>("auto");
  const [waiting, setWaiting] = useState<string>();
  const [result, setResult] = useState<{ page?: string; place?: string }>();
  const filled = useRef(false);

  useEffect(() => {
    const listening = [
      system.listen("quick-setup", ({ language, region, look, mode, target, draft, space }) => {
        setRegion(region);
        onLanguage(language);
        document.documentElement.lang = language;
        setSetup({ look, mode, space });
        // Taslak yalnız ilk açılışta gelir; sonra burada yazılan geçerlidir.
        if (filled.current) return;
        filled.current = true;
        setTarget(target);
        setText((now) => now || draft);
      }),
      system.listen("quick-saved", ({ id, page, place }) =>
        setWaiting((now) => {
          if (now !== id) return now;
          setResult({ page, place });
          if (page) setText("");
          return undefined;
        }),
      ),
    ];
    const ready = () => {
      field.current?.focus();
      void system.emit("main", "quick-ready", null);
    };
    void Promise.all(listening).then(ready);
    addEventListener("focus", ready);
    const left = () => setResult(undefined);
    addEventListener("blur", left);
    return () => {
      removeEventListener("focus", ready);
      removeEventListener("blur", left);
      for (const each of listening) void each.then((stop) => stop());
    };
  }, []);
  useLayoutEffect(
    () => setup && watchMode(matchMedia("(prefers-color-scheme: dark)"), setup.mode, (now) => applyLook(document.documentElement, setup.look, now)),
    [setup],
  );
  useEffect(() => {
    if (!filled.current) return;
    const keep = () => void system.emit("main", "quick-keep", { target, draft: text });
    const timer = setTimeout(keep, KEEP_MS);
    return () => clearTimeout(timer);
  }, [text, target]);
  useEffect(() => {
    if (!waiting) return;
    // Ana pencere yanıt vermezse yazılan burada kalır.
    const timer = setTimeout(() => {
      setWaiting(undefined);
      setResult({});
    }, REPLY_MS);
    return () => clearTimeout(timer);
  }, [waiting]);

  const save = () => {
    if (!text.trim() || waiting) return;
    const id = crypto.randomUUID();
    setWaiting(id);
    setResult(undefined);
    void system.emit("main", "quick-save", { id, text, target });
  };
  const found = useMemo(() => understand(text), [text]);
  const kind = target === "tasks" ? "task" : found.kind;
  const KindIcon = KIND_ICONS[kind];
  const detail = describe(found, kind, language, t);

  return (
    <div
      className="quick"
      data-tauri-drag-region
      onKeyDown={(event) => {
        if (event.nativeEvent.isComposing) return;
        if (event.key === "Escape") {
          event.preventDefault();
          void system.quickHide();
        }
        const chosen = mainKey(event) && !event.altKey && !otherKey(event) && TARGETS[Number(/^Digit([1-4])$/.exec(event.code)?.[1]) - 1];
        if (chosen) {
          event.preventDefault();
          setTarget(chosen);
        }
      }}
    >
      {setup && <Water on={setup.look.motion} />}
      <textarea
        ref={field}
        autoFocus
        aria-label={t("action.quickNote")}
        placeholder={t("capture.placeholder")}
        value={text}
        onChange={(event) => {
          setText(event.target.value);
          setResult(undefined);
        }}
        onKeyDown={(event) => {
          if (event.key !== "Enter" || event.shiftKey || event.nativeEvent.isComposing) return;
          event.preventDefault();
          save();
        }}
      />
      <p className="quick-found" role="status">
        {result?.page ? (
          <>
            <Check aria-hidden weight="bold" />
            {t("capture.added", { place: result.place ?? "" })}
            <button type="button" className="button" onClick={() => void system.emit("main", "quick-open", { page: result.page! })}>
              {t("capture.open")}
            </button>
          </>
        ) : result ? (
          t("capture.failed")
        ) : (
          text.trim() &&
          (target === "auto" || target === "tasks") && (
            <>
              <KindIcon aria-hidden />
              {t(`capture.kind.${kind}`)}
              {detail && <small>{detail}</small>}
            </>
          )
        )}
      </p>
      <footer>
        <div
          role="radiogroup"
          aria-label={t("quick.target")}
          onKeyDown={(event) => {
            const by = { ArrowRight: 1, ArrowDown: 1, ArrowLeft: -1, ArrowUp: -1 }[event.key];
            if (!by || mainKey(event)) return;
            event.preventDefault();
            const next = (TARGETS.indexOf(target) + by + TARGETS.length) % TARGETS.length;
            setTarget(TARGETS[next]!);
            event.currentTarget.querySelectorAll<HTMLElement>("[role=radio]")[next]!.focus();
          }}
        >
          {TARGETS.map((each, index) => {
            const Icon = ICONS[each];
            return (
              <button key={each} type="button" role="radio" aria-checked={each === target} tabIndex={each === target ? 0 : -1} title={keyText(`⌘${index + 1}`)} onClick={() => (setTarget(each), field.current?.focus())}>
                <Icon aria-hidden />
                {t(`quick.${each}`)}
              </button>
            );
          })}
        </div>
        {setup?.space && <small className="quick-space">{setup.space}</small>}
        <button type="button" className="button-main" disabled={!text.trim() || !!waiting} onClick={save}>
          {t("capture.save")}
          <KeyReturn aria-hidden />
        </button>
      </footer>
    </div>
  );
}
