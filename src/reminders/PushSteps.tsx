import { type MessageKey, useTranslate } from "../i18n";

const STEPS = {
  install: ["push.install.share", "push.install.add", "push.install.open"],
  denied: ["push.denied.open", "push.denied.allow", "push.denied.back"],
} as const satisfies Record<string, readonly MessageKey[]>;

/** Bildirimin açılamadığı yerde ne yapılacağı, sırasıyla. */
export function PushSteps({ state }: { state: keyof typeof STEPS }) {
  const t = useTranslate();
  return (
    <div className="push-steps">
      <p>{t(`push.${state}`)}</p>
      <ol>
        {STEPS[state].map((step) => (
          <li key={step}>{t(step)}</li>
        ))}
      </ol>
      {state === "install" && <p>{t("push.install.version")}</p>}
    </div>
  );
}
