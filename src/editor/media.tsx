import { createReactBlockSpec } from "@blocknote/react";
import {
  ArrowSquareOut,
  BookmarkSimple,
  DownloadSimple,
  File as FileIcon,
  FileX,
  FilmStrip,
  type Icon,
  ImageSquare,
  Play,
  SpeakerHigh,
  Timer,
  WifiSlash,
} from "@phosphor-icons/react";
import { type PointerEvent, type ReactNode, use, useEffect, useRef, useState } from "react";
import { useTranslate } from "../i18n";
import { abilities } from "../shell/abilities";
import { backend, FILES_CAME, fileUrl } from "../store/backend";
import { useFile } from "../ui/useFile";
import { putBlock, writeAfter } from "./blocks";
import { type Embed, readEmbed } from "./embeds";
import { HostContext } from "./host";
import type { Editor, EditorBlockOf } from "./schema";
import { VoiceBlock } from "../voice/VoiceBlock";

const FILE_PROPS = { file: { default: "" }, name: { default: "" } };

export function formatSize(bytes: number, language: string): string {
  const units = ["byte", "kilobyte", "megabyte"] as const;
  const step = bytes < 1000 ? 0 : bytes < 1_000_000 ? 1 : 2;
  const format = { style: "unit", unit: units[step], maximumFractionDigits: step === 2 ? 1 : 0 };
  return new Intl.NumberFormat(language, format as Intl.NumberFormatOptions).format(bytes / 1000 ** step);
}

const kindOfFile = (mime: string) => /^(image|video|audio)\//.exec(mime)?.[1] ?? "file";

/** Dosyaları saklar ve sırayla sayfaya koyar. Olmayanı `onProblem` ile bildirir. */
export async function addFiles(editor: Editor, files: File[], onProblem: (file: File, error: unknown) => void, at?: string) {
  let place = at;
  for (const file of files) {
    try {
      const saved = await backend.addFile(file);
      // Dosya saklanırken satır silinmiş olabilir; o zaman imlecin yerine konur.
      const target = (place && editor.getBlock(place)) || editor.getTextCursorPosition().block;
      const type = kindOfFile(saved.mime);
      const props = { file: saved.id, name: file.name, ...(type === "file" && { size: saved.size }) };
      place = putBlock(editor, { type, props } as never, target as EditorBlockOf).id;
    } catch (error) {
      onProblem(file, error);
    }
  }
}

/** Ekrandaki oynatıcılar; zaman notuna tıklanınca ilgili ana gidilir. */
const players = new Map<string, (seconds: number) => void>();
const TIME_LINK = /^mindfern:\/\/time\/([\w-]+)\/(\d+)$/;

/** Zaman bağlantısıysa videoyu o ana götürür. */
export function followTimeLink(href: string): boolean {
  const [, block, seconds] = TIME_LINK.exec(href) ?? [];
  if (!block) return false;
  players.get(block)?.(Number(seconds));
  return true;
}

export function clock(seconds: number): string {
  const [h, m, s] = [Math.floor(seconds / 3600), Math.floor(seconds / 60) % 60, Math.floor(seconds) % 60];
  const two = (n: number) => String(n).padStart(2, "0");
  return h ? `${h}:${two(m)}:${two(s)}` : `${m}:${two(s)}`;
}

/** Videonun altına, o ana bağlı bir satır açar. Önceki zaman notlarının sonuna eklenir. */
export function addTimeNote(editor: Editor, id: string, seconds: number) {
  const mine = `mindfern://time/${id}/`;
  let last = id;
  for (let next = editor.getNextBlock(id); next; next = editor.getNextBlock(next)) {
    const [first] = (Array.isArray(next.content) ? next.content : []) as { type: string; href?: string }[];
    if (first?.type !== "link" || !first.href?.startsWith(mine)) break;
    last = next.id;
  }
  const content = [
    { type: "link", href: `${mine}${Math.floor(seconds)}`, content: clock(seconds) },
    { type: "text", text: " ", styles: {} },
  ];
  const [line] = editor.insertBlocks([{ type: "paragraph", content } as never], last, "after");
  editor.setTextCursorPosition(line!, "end");
  editor.focus();
}

export function usePlayer(block: string, seek: (seconds: number) => void) {
  const latest = useRef(seek);
  latest.current = seek;
  useEffect(() => {
    const go = (seconds: number) => latest.current(seconds);
    players.set(block, go);
    return () => {
      if (players.get(block) === go) players.delete(block);
    };
  }, [block]);
}

/** Dosya sonradan web'den inerse yeniden denenir. */
function useArrival(file: string, run: () => void) {
  const latest = useRef(run);
  latest.current = run;
  useEffect(() => {
    const hear = (event: Event) => (event as CustomEvent<string[]>).detail.includes(file) && latest.current();
    addEventListener(FILES_CAME, hear);
    return () => removeEventListener(FILES_CAME, hear);
  }, [file]);
}

/** Gösterilemeyen dosyanın yerinde duran yazı. `offline`: dosya duruyor olabilir, yalnız sunucuya ulaşılamadı. */
export function Missing({ name, offline }: { name: string; offline?: boolean }) {
  const t = useTranslate();
  return (
    <p className="unknown-block">
      {offline ? <WifiSlash aria-hidden /> : <FileX aria-hidden />}
      {t(offline ? "file.offline" : "file.missing", { name: name || t("file.unnamed") })}
    </p>
  );
}

export function Tool({ label, Icon, onClick }: { label: string; Icon: Icon; onClick: () => void }) {
  return (
    <button type="button" aria-label={label} title={label} onClick={onClick}>
      <Icon />
    </button>
  );
}

function Caption({ text, editable, onSave, onDone }: { text: string; editable: boolean; onSave: (text: string) => void; onDone: () => void }) {
  const t = useTranslate();
  const [now, setNow] = useState(text);
  useEffect(() => setNow(text), [text]);
  if (!editable) return text ? <figcaption>{text}</figcaption> : null;
  const save = () => {
    if (now.trim() !== text) onSave(now.trim());
  };
  return (
    <input
      className="caption"
      data-empty={!now || undefined}
      aria-label={t("media.caption")}
      placeholder={t("media.caption")}
      value={now}
      onChange={(event) => setNow(event.target.value)}
      onBlur={save}
      onKeyDown={(event) => {
        if (event.key !== "Enter" || event.nativeEvent.isComposing) return;
        event.preventDefault();
        save();
        onDone();
      }}
    />
  );
}

const SMALLEST = 80;

/** Resmin iki yanındaki tutamaçlar. Sürükleme bitince tek adımda kaydedilir. */
function Sized({ width, editable, onResize, children }: { width: number; editable: boolean; onResize: (width: number) => void; children: ReactNode }) {
  const t = useTranslate();
  const box = useRef<HTMLDivElement>(null);
  const [draft, setDraft] = useState<number>();
  const limit = () => box.current!.parentElement!.clientWidth;
  const clamp = (value: number) => Math.round(Math.max(SMALLEST, Math.min(value, limit())));
  const start = (event: PointerEvent<HTMLElement>, side: 1 | -1) => {
    if (event.button !== 0) return;
    event.preventDefault();
    const handle = event.currentTarget;
    handle.setPointerCapture(event.pointerId);
    const from = event.clientX;
    const before = box.current!.offsetWidth;
    let now = before;
    const move = ({ clientX }: { clientX: number }) => setDraft((now = clamp(before + (clientX - from) * side * 2)));
    const stop = () => {
      handle.removeEventListener("pointermove", move);
      handle.removeEventListener("pointerup", stop);
      handle.removeEventListener("pointercancel", stop);
      setDraft(undefined);
      // Tam genişlikte sayı saklanmaz; pencere büyüyünce resim de büyür.
      if (now !== before) onResize(now >= limit() ? 0 : now);
    };
    handle.addEventListener("pointermove", move);
    handle.addEventListener("pointerup", stop);
    handle.addEventListener("pointercancel", stop);
  };
  const shown = draft ?? width;
  return (
    <div ref={box} className="sized" style={shown ? { width: shown } : undefined}>
      {children}
      {editable &&
        ([-1, 1] as const).map((side) => (
          <button
            key={side}
            type="button"
            className="size-handle"
            data-side={side === 1 ? "end" : "start"}
            aria-label={t("media.resize")}
            onPointerDown={(event) => start(event, side)}
            onKeyDown={(event) => {
              const step = { ArrowLeft: -20, ArrowRight: 20 }[event.key];
              if (!step) return;
              event.preventDefault();
              onResize(clamp(box.current!.offsetWidth + step));
            }}
          />
        ))}
    </div>
  );
}

export const imageBlock = createReactBlockSpec(
  { type: "image", propSchema: { ...FILE_PROPS, width: { default: 0 }, caption: { default: "" } }, content: "none" },
  {
    render: function ImageBlock({ block, editor }) {
      const t = useTranslate();
      const host = use(HostContext);
      const { file, name, width, caption } = block.props;
      const { key, lost, offline, onError, retry } = useFile(file);
      const set = (props: { width?: number; caption?: string }) => editor.updateBlock(block, { props });
      useArrival(file, retry);
      if (lost) return <Missing name={name} offline={offline} />;
      return (
        <figure className="media" contentEditable={false}>
          <Sized width={width} editable={editor.isEditable} onResize={(next) => set({ width: next })}>
            <button
              type="button"
              className="media-image"
              aria-label={t("media.enlarge", { name: caption || name })}
              onClick={() => host?.edit({ name: "viewer", block: block.id, anchor: { x: 0, y: 0 } })}
            >
              <img key={key} src={fileUrl(file)} alt={caption || name} draggable={false} onError={onError} />
            </button>
          </Sized>
          <Caption
            text={caption}
            editable={editor.isEditable}
            onSave={(next) => set({ caption: next })}
            onDone={() => {
              writeAfter(editor as unknown as Editor, block.id);
              editor.focus();
            }}
          />
        </figure>
      );
    },
    toExternalHTML: ({ block }) => <p>{block.props.caption || block.props.name}</p>,
  },
);

export const videoBlock = createReactBlockSpec(
  { type: "video", propSchema: { ...FILE_PROPS, caption: { default: "" } }, content: "none" },
  {
    render: function VideoBlock({ block, editor }) {
      const t = useTranslate();
      const player = useRef<HTMLVideoElement>(null);
      const { file, name, caption } = block.props;
      const { key, lost, offline, onError, retry } = useFile(file);
      usePlayer(block.id, (seconds) => {
        if (!player.current) return;
        player.current.currentTime = seconds;
        player.current.scrollIntoView({ block: "nearest", behavior: "smooth" });
        // Sona gelmiş videoyu oynatmak onu başa sarardı.
        if (!(seconds >= Math.floor(player.current.duration))) void player.current.play();
      });
      useArrival(file, retry);
      if (lost) return <Missing name={name} offline={offline} />;
      return (
        <figure className="media" contentEditable={false}>
          <div className="media-frame">
            {/* Adresin sonundaki an, oynatmadan önce ilk karenin görünmesini sağlar. */}
            <video key={key} ref={player} src={`${fileUrl(file)}#t=0.001`} controls preload="metadata" aria-label={name} onError={onError} />
            {editor.isEditable && (
              <div className="media-tools">
                <Tool
                  label={t("media.timeNote")}
                  Icon={Timer}
                  onClick={() => {
                    player.current!.pause();
                    addTimeNote(editor as unknown as Editor, block.id, player.current!.currentTime);
                  }}
                />
              </div>
            )}
          </div>
          <Caption
            text={caption}
            editable={editor.isEditable}
            onSave={(next) => editor.updateBlock(block, { props: { caption: next } })}
            onDone={() => {
              writeAfter(editor as unknown as Editor, block.id);
              editor.focus();
            }}
          />
        </figure>
      );
    },
    toExternalHTML: ({ block }) => <p>{block.props.caption || block.props.name}</p>,
  },
);

/** Ses dosyası ve sesli not. Dosyası olmayan, henüz kaydedilmemiş sesli nottur. */
export const audioBlock = createReactBlockSpec(
  { type: "audio", propSchema: { ...FILE_PROPS, seconds: { default: 0 }, peaks: { default: "" } }, content: "none" },
  {
    render: ({ block, editor }) => <VoiceBlock block={block} editor={editor as unknown as Editor} />,
    toExternalHTML: ({ block }) => <p>{block.props.name}</p>,
  },
);

export const fileBlock = createReactBlockSpec(
  { type: "file", propSchema: { ...FILE_PROPS, size: { default: 0 } }, content: "none" },
  {
    render: function FileBlock({ block }) {
      const t = useTranslate();
      const host = use(HostContext);
      const [lost, setLost] = useState(false);
      const { file, name, size } = block.props;
      useEffect(() => {
        let current = true;
        const look = () =>
          void backend.fileExists(file).then(
            (exists) => current && setLost(!exists),
            () => {},
          );
        look();
        addEventListener(FILES_CAME, look);
        return () => {
          current = false;
          removeEventListener(FILES_CAME, look);
        };
      }, [file]);
      if (lost) return <Missing name={name} />;
      return (
        <div className="file-card" contentEditable={false} onDoubleClick={() => host?.openFile(file, name)}>
          <FileIcon weight="duotone" aria-hidden />
          <span className="file-name">{name || t("file.unnamed")}</span>
          <span className="file-size">{formatSize(size, host?.language ?? "en")}</span>
          {abilities.openFiles && <Tool label={t("file.open")} Icon={ArrowSquareOut} onClick={() => host?.openFile(file, name)} />}
          <Tool label={t("file.save")} Icon={DownloadSimple} onClick={() => host?.saveFile(file, name)} />
        </div>
      );
    },
    toExternalHTML: ({ block }) => <p>{block.props.name}</p>,
  },
);

const shortAddress = (url: string) => url.replace(/^https?:\/\/(www\.)?/, "").replace(/\/$/, "");

const YOUTUBE = "https://www.youtube-nocookie.com/embed";

/** YouTube iç adresten açılmaz; oynatıcısı küçük bir ara sayfanın içinde çalışır. */
function useFrameSource(embed: Embed): string | undefined {
  const [address, setAddress] = useState<string>();
  useEffect(() => {
    if (embed.timed) backend.playerAddress().then(setAddress, () => setAddress(YOUTUBE));
  }, [embed.timed]);
  if (!embed.timed) return embed.src;
  return address && embed.src.replace(YOUTUBE, address === YOUTUBE ? address : `${address}/youtube`);
}

function EmbedFrame({ block, embed, editor }: { block: string; embed: Embed; editor: Editor }) {
  const t = useTranslate();
  const frame = useRef<HTMLIFrameElement>(null);
  const time = useRef(0);
  const src = useFrameSource(embed);
  const origin = src ? new URL(src).origin : "";
  const say = (message: object) => origin && frame.current?.contentWindow?.postMessage(JSON.stringify(message), origin);
  // Oynatıcı bulunduğu saniyeyi kendisi bildirir.
  useEffect(() => {
    if (!embed.timed) return;
    const listen = (event: MessageEvent) => {
      if (event.source !== frame.current?.contentWindow || event.origin !== origin) return;
      try {
        const { info } = JSON.parse(event.data as string) as { info?: { currentTime?: unknown } };
        if (typeof info?.currentTime === "number") time.current = info.currentTime;
      } catch {
        // Başka biçimde bir ileti; bizi ilgilendirmiyor.
      }
    };
    addEventListener("message", listen);
    return () => removeEventListener("message", listen);
  }, [embed.timed, origin]);
  usePlayer(block, (seconds) => {
    say({ event: "command", func: "seekTo", args: [seconds, true] });
    say({ event: "command", func: "playVideo", args: [] });
  });
  return (
    <div className="media-frame">
      <iframe
        ref={frame}
        allowFullScreen
        src={src}
        title={embed.site}
        style={embed.height ? { height: embed.height } : { aspectRatio: String(embed.ratio) }}
        sandbox="allow-scripts allow-same-origin allow-popups allow-presentation allow-forms"
        allow="fullscreen; encrypted-media; picture-in-picture"
        referrerPolicy="strict-origin-when-cross-origin"
      />
      {embed.timed && editor.isEditable && (
        <div className="media-tools">
          <Tool label={t("media.timeNote")} Icon={Timer} onClick={() => addTimeNote(editor, block, time.current)} />
        </div>
      )}
    </div>
  );
}

/** İnternetin olup olmadığını izler. */
function useOnline() {
  const [online, setOnline] = useState(abilities.outside && navigator.onLine);
  useEffect(() => {
    const look = () => setOnline(abilities.outside && navigator.onLine);
    addEventListener("online", look);
    addEventListener("offline", look);
    return () => {
      removeEventListener("online", look);
      removeEventListener("offline", look);
    };
  }, []);
  return online;
}

export const embedBlock = createReactBlockSpec(
  { type: "embed", propSchema: { url: { default: "" } }, content: "none" },
  {
    render: function EmbedBlock({ block, editor }) {
      const t = useTranslate();
      const host = use(HostContext);
      const online = useOnline();
      const [shown, setShown] = useState(false);
      const { url } = block.props;
      const embed = readEmbed(url);
      return (
        <div className="embed" contentEditable={false}>
          {embed && shown && online && <EmbedFrame block={block.id} embed={embed} editor={editor as unknown as Editor} />}
          <div className="embed-bar">
            <span className="file-name">
              {embed && <b>{embed.site}</b>} {shortAddress(url)}
            </span>
            {embed && !online && <span className="file-size">{t("embed.offline")}</span>}
            {embed && online && !shown && (
              <button type="button" className="embed-load" onClick={() => setShown(true)}>
                <Play weight="fill" aria-hidden />
                {t("embed.load")}
              </button>
            )}
            <Tool label={t("embed.browser")} Icon={ArrowSquareOut} onClick={() => host?.openLink(url)} />
          </div>
        </div>
      );
    },
    toExternalHTML: ({ block }) => (
      <p>
        <a href={block.props.url}>{block.props.url}</a>
      </p>
    ),
  },
);

export const bookmarkBlock = createReactBlockSpec(
  {
    type: "bookmark",
    propSchema: { url: { default: "" }, title: { default: "" }, description: { default: "" }, file: { default: "" } },
    content: "none",
  },
  {
    render: function Bookmark({ block }) {
      const host = use(HostContext);
      const { url, title, description, file } = block.props;
      const { key, lost, onError, retry } = useFile(file);
      useArrival(file, retry);
      return (
        <button type="button" className="bookmark" onClick={() => host?.openLink(url)}>
          <span className="bookmark-text">
            <b>{title || shortAddress(url)}</b>
            {description && <span className="bookmark-about">{description}</span>}
            <span className="bookmark-address">
              <BookmarkSimple weight="fill" aria-hidden />
              {shortAddress(url)}
            </span>
          </span>
          {file && !lost && <img key={key} src={fileUrl(file)} alt="" loading="lazy" draggable={false} onError={onError} />}
        </button>
      );
    },
    toExternalHTML: ({ block }) => (
      <p>
        <a href={block.props.url}>{block.props.title || block.props.url}</a>
      </p>
    ),
  },
);

export const FILE_KINDS = [
  { id: "image", label: "block.image", Icon: ImageSquare, words: "resim görsel fotoğraf image photo picture", accept: "image/*" },
  { id: "video", label: "block.video", Icon: FilmStrip, words: "video film movie", accept: "video/*" },
  { id: "audio", label: "block.audio", Icon: SpeakerHigh, words: "ses müzik audio sound music", accept: "audio/*" },
  { id: "file", label: "block.file", Icon: FileIcon, words: "dosya ek belge pdf file attachment", accept: "" },
] as const;
