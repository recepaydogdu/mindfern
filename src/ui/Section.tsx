import { Component, type ReactNode } from "react";
import { useTranslate } from "../i18n";

function Failed({ onRetry }: { onRetry: () => void }) {
  const t = useTranslate();
  return (
    <div className="failed" role="alert">
      <strong>{t("error.title")}</strong>
      <p>{t("error.body")}</p>
      <button type="button" className="button" onClick={onRetry}>
        {t("recover.retry")}
      </button>
    </div>
  );
}

/** İçindeki bölüm çökerse yalnız o bölümün yerinde hata gösterir. */
export class Section extends Component<{ children: ReactNode }, { failed: boolean }> {
  override state = { failed: false };

  static getDerivedStateFromError() {
    return { failed: true };
  }

  override render() {
    return this.state.failed ? <Failed onRetry={() => this.setState({ failed: false })} /> : this.props.children;
  }
}
