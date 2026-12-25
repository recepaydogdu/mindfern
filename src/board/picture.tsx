import "./board.css";
import { createRoot } from "react-dom/client";
import { flushSync } from "react-dom";
import { type Language, LanguageContext, translate } from "../i18n";
import type { Workspace } from "../store/workspace";
import { ArrowView, BoxView } from "./ItemView";
import { boxesOf, isArrow, type Item, twins } from "./model";
import { drawBoard } from "./png";

const nothing = () => {};

/** Ekranda açık olmayan tahtayı görünmeyen bir yerde kurup resme çevirir. */
export async function pictureOf(items: readonly Item[], space: Workspace, language: Language): Promise<Blob> {
  const home = document.createElement("div");
  home.className = "whiteboard";
  home.inert = true;
  home.style.cssText = "position: fixed; inset: 0 auto auto -20000px; width: 1000px; height: 1000px;";
  document.body.append(home);
  const root = createRoot(home);
  const boxes = boxesOf(items);
  const double = twins(items);
  try {
    flushSync(() =>
      root.render(
        <LanguageContext value={language}>
          <div className="board-world">
            {items.map((item) =>
              isArrow(item) ? (
                <ArrowView
                  key={item.id}
                  arrow={item}
                  from={"item" in item.from ? boxes.get(item.from.item) : undefined}
                  to={"item" in item.to ? boxes.get(item.to.item) : undefined}
                  twin={double.has(item.id)}
                  chosen={false}
                  editing={false}
                  onText={nothing}
                  onDone={nothing}
                />
              ) : (
                <BoxView key={item.id} box={item} chosen={false} aimed={false} editing={false} page={item.page ? space.page(item.page) : undefined} onText={nothing} />
              ),
            )}
          </div>
        </LanguageContext>,
      ),
    );
    return await drawBoard(items, home.querySelector<HTMLElement>(".board-world")!, (id) => space.page(id)?.title || translate(language, "page.untitled"));
  } finally {
    root.unmount();
    home.remove();
  }
}
