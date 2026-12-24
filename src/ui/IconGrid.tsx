import { type KeyboardEvent, memo, type ReactNode, useRef } from "react";

export interface GridItem {
  id: string;
  label: string;
  content: ReactNode;
}

const COLUMNS = 8;

interface Props {
  label: string;
  items: GridItem[];
  selected?: string;
  onPick: (id: string) => void;
}

/** Ok tuşlarıyla gezilen simge ızgarası. Tab ile tek durak sayılır. */
export const IconGrid = memo(function IconGrid({ label, items, selected, onPick }: Props) {
  const box = useRef<HTMLDivElement>(null);
  const stop = Math.max(
    0,
    items.findIndex(({ id }) => id === selected),
  );
  const onKeyDown = (event: KeyboardEvent) => {
    const buttons = [...box.current!.children] as HTMLElement[];
    const at = buttons.indexOf(document.activeElement as HTMLElement);
    const to = {
      ArrowRight: at + 1,
      ArrowLeft: at - 1,
      ArrowDown: at + COLUMNS,
      ArrowUp: at - COLUMNS,
      Home: 0,
      End: buttons.length - 1,
    }[event.key];
    if (to === undefined) return;
    event.preventDefault();
    buttons[to]?.focus();
  };
  return (
    <div ref={box} role="group" aria-label={label} className="icon-grid" onKeyDown={onKeyDown}>
      {items.map(({ id, label: name, content }, i) => (
        <button
          key={id}
          type="button"
          tabIndex={i === stop ? 0 : -1}
          aria-label={name}
          title={name}
          aria-pressed={id === selected}
          onClick={() => onPick(id)}
        >
          {content}
        </button>
      ))}
    </div>
  );
});
