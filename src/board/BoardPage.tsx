import { type ReactNode, useEffect, useState } from "react";
import type { Commands } from "../commands";
import { UnreadableContent } from "../editor/format";
import { useTranslate } from "../i18n";
import { PageTools } from "../shell/PageView";
import type { Page } from "../store/types";
import type { Workspace } from "../store/workspace";
import type { Anchor } from "../ui/Menu";
import { PLAIN_TYPING } from "../ui/plain";
import type { Board, Boards } from "./board";
import { type BoardHost, BoardView } from "./BoardView";

interface Props {
  page: Page;
  boards: Boards;
  space: Workspace;
  commands: Commands;
  host: BoardHost;
  tools: ReactNode;
  focusTitle: number;
  onMenu: (anchor: Anchor) => void;
  onReady: (board: Board | undefined) => void;
}

/** Tahta sayfası: adı üst çubukta, tahta bütün kâğıtta. */
export function BoardPage({ page, boards, space, commands, host, tools, focusTitle, onMenu, onReady }: Props) {
  const t = useTranslate();
  const [state, setState] = useState<Board | "unreadable" | "failed">();
  const [tries, setTries] = useState(0);
  useEffect(() => {
    let current = true;
    boards.get(page.id).then(
      (board) => {
        if (!current) return;
        setState(board);
        onReady(board);
      },
      (error) => {
        console.error("Tahta açılamadı", error);
        if (current) setState(error instanceof UnreadableContent ? "unreadable" : "failed");
      },
    );
    return () => {
      current = false;
      onReady(undefined);
    };
  }, [boards, page.id, tries, onReady]);
  return (
    <div className="page-look board-page" data-kind={page.kind}>
      <div className="topbar" data-tauri-drag-region>
        {tools}
        <input
          key={focusTitle}
          autoFocus={focusTitle > 0}
          data-app-undo
          className="board-title"
          aria-label={t("page.title")}
          placeholder={t("board.untitled")}
          {...PLAIN_TYPING}
          readOnly={page.locked}
          size={Math.max(12, page.title.length)}
          value={page.title}
          onChange={(event) => commands.renamePage(page.id, event.target.value)}
          onKeyDown={(event) => {
            if (event.key !== "Enter" && event.key !== "Escape") return;
            event.preventDefault();
            document.querySelector<HTMLElement>("[data-board]")?.focus();
          }}
        />
        <span className="board-drag" data-tauri-drag-region />
        <PageTools page={page} commands={commands} onMenu={onMenu} />
      </div>
      {typeof state === "object" && <BoardView key={page.id} page={page} board={state} space={space} host={host} />}
      {typeof state === "string" && (
        <div className="editor-problem" role="alert">
          <p>{t(state === "unreadable" ? "editor.unreadable" : "editor.failed")}</p>
          <button type="button" className="button" onClick={() => (setState(undefined), setTries(tries + 1))}>
            {t("error.retry")}
          </button>
        </div>
      )}
    </div>
  );
}
