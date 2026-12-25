import { Component, type ReactNode } from "react";
import { useTranslate } from "../i18n";

function Failed({ whole, onRetry }: { whole?: boolean; onRetry: () => void }) {
  const t = useTranslate();
  return (
    <div className="failed" role="alert" data-whole={whole ? "" : undefined} data-tauri-drag-region={whole ? "" : undefined}>
      <strong>{t(whole ? "error.wholeTitle" : "error.title")}</strong>
      <p>{t(whole ? "error.wholeBody" : "error.body")}</p>
      <button type="button" className="button" onClick={onRetry}>
        {t("recover.retry")}
      </button>
    </div>
  );
}

interface Props {
  children: ReactNode;
  /** Bütün pencereyi saran en dıştaki koruma. */
  whole?: boolean;
  onChange?: (failed: boolean) => void;
}

/** İçindeki bölüm çökerse yalnız o bölümün yerinde hata gösterir. */
export class Section extends Component<Props, { failed: boolean }> {
  override state = { failed: false };

  static getDerivedStateFromError() {
    return { failed: true };
  }

  override componentDidCatch() {
    this.props.onChange?.(true);
  }

  override render() {
    const { children, whole, onChange } = this.props;
    const retry = () => {
      this.setState({ failed: false });
      onChange?.(false);
    };
    return this.state.failed ? <Failed whole={whole} onRetry={retry} /> : children;
  }
}
