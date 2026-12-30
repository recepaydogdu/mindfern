import type { CSSProperties, ReactNode } from "react";
import type { Translate } from "../i18n";
import { abilities } from "../shell/abilities";

/*
 * Tanıtımın küçük canlandırmaları. Hepsi burada, tema renkleriyle çizilir.
 * Çizimin duran hâli son karesidir: hareket yalnız oraya nasıl gelindiğini gösterir.
 */
const ALL = ["write", "search", "add", "database", "boards", "calendar", "voice", "assistant", "claude", "spaces", "backup", "ready"] as const;
export type Scene = (typeof ALL)[number];
/** Sahnesi bir özelliği anlatıyorsa o özellik bu sürümde olmalı. */
const NEEDS: Partial<Record<Scene, keyof typeof abilities>> = { voice: "voice", assistant: "assistant", claude: "apps", spaces: "spaces", backup: "keeps" };
export const SCENES = ALL.filter((scene: Scene) => !NEEDS[scene] || abilities[NEEDS[scene]]);
/** Yalnız not isteyene gösterilenler. */
export const BRIEF = SCENES.filter((scene) => ["write", "search", "backup", "ready"].includes(scene));

const at = (seconds: number): CSSProperties => ({ "--at": `${seconds}s` }) as CSSProperties;

/** Sırası gelince beliren parça. */
const Pop = ({ after, children }: { after: number; children: ReactNode }) => (
  <g className="pop" style={at(after)}>
    {children}
  </g>
);
/** Soldan sağa yazılıyormuş gibi açılan çizgi. */
const Line = ({ x, y, w, after, kind = "" }: { x: number; y: number; w: number; after: number; kind?: string }) => <rect className={`line write ${kind}`} style={at(after)} x={x} y={y} width={w} height="6" rx="3" />;
const Draw = ({ d, after, kind = "" }: { d: string; after: number; kind?: string }) => <path className={`draw ${kind}`} style={at(after)} pathLength={1} d={d} />;
const Card = ({ x, y, w, h, kind = "" }: { x: number; y: number; w: number; h: number; kind?: string }) => <rect className={`card ${kind}`} x={x} y={y} width={w} height={h} rx="8" />;
const Text = ({ x, y, kind = "", children }: { x: number; y: number; kind?: string; children: ReactNode }) => (
  <text className={kind} x={x} y={y}>
    {children}
  </text>
);
const Tick = ({ x, y, done, after = 0 }: { x: number; y: number; done?: boolean; after?: number }) => (
  <>
    <circle className="ring" cx={x} cy={y} r="7" />
    {done && (
      <Pop after={after}>
        <circle className="ink" cx={x} cy={y} r="7" />
        <path className="on" d={`M${x - 3} ${y}L${x - 0.5} ${y + 2.6}L${x + 3.4} ${y - 2.6}`} />
      </Pop>
    )}
  </>
);
/** Logonun tek çizgilik işareti. */
const Fern = ({ x, y, size }: { x: number; y: number; size: number }) => (
  <g className="fern" transform={`translate(${x} ${y}) scale(${size / 256})`}>
    <path d="M206 164V196A22 22 0 0 1 184 218H72A22 22 0 0 1 50 196V72A22 22 0 0 1 72 50H164A42 42 0 0 1 206 92V96A33 33 0 0 1 140 96A12 12 0 0 1 152 84M86 178H146" />
  </g>
);

const DRAWINGS: Record<Scene, (t: Translate) => ReactNode> = {
  write: (t) => (
    <>
      <Card x={60} y={20} w={360} h={200} />
      <Text x={84} y={56} kind="big">{t("meet.write.title")}</Text>
      <Line x={84} y={74} w={230} after={0.2} />
      <Line x={84} y={90} w={170} after={0.5} />
      <Pop after={1}>
        <Text x={84} y={126} kind="lead">/</Text>
      </Pop>
      <Pop after={1.4}>
        <Card x={104} y={108} w={190} h={98} kind="over" />
        <rect className="wash" x="110" y="142" width="178" height="28" rx="5" />
        <path className="sign" d="M122 122V136M132 122V136M122 129H132" />
        <Text x={148} y={133}>{t("block.heading")}</Text>
        <circle className="sign" cx="127" cy="156" r="6" />
        <Text x={148} y={160}>{t("block.todo")}</Text>
        <path className="sign" d="M120 177H134V191H120ZM120 184H134M127 177V191" />
        <Text x={148} y={188}>{t("block.table")}</Text>
      </Pop>
    </>
  ),
  search: (t) => (
    <>
      <Card x={90} y={20} w={300} h={38} />
      <circle className="sign" cx="112" cy="38" r="6" />
      <path className="sign" d="M116.500 42.500L122 48" />
      <Pop after={0.4}>
        <Text x={134} y={44} kind="strong">{t("meet.search.word")}</Text>
      </Pop>
      {[0, 1, 2].map((i) => (
        <Pop key={i} after={1 + i * 0.25}>
          <Card x={90} y={72 + i * 50} w={300} h={42} kind={i ? "" : "chosen"} />
          <rect className="line dark" x="106" y={84 + i * 50} width={[96, 130, 74][i]} height="6" rx="3" />
          <rect className="line" x="106" y={98 + i * 50} width={[60, 34, 110][i]} height="6" rx="3" />
          <rect className="hit" x={[172, 146, 222][i]} y={95 + i * 50} width="46" height="12" rx="3" />
          <rect className="line" x={[224, 198, 274][i]} y={98 + i * 50} width={[90, 120, 50][i]} height="6" rx="3" />
        </Pop>
      ))}
    </>
  ),
  add: (t) => (
    <>
      <Card x={50} y={20} w={150} h={200} />
      <Text x={66} y={48} kind="quiet">{t("sidebar.pages")}</Text>
      <path className="lead-line" d="M176 37V51M169 44H183" />
      <rect className="line" x="66" y="68" width="90" height="6" rx="3" />
      <rect className="line" x="66" y="90" width="70" height="6" rx="3" />
      <rect className="line" x="66" y="112" width="100" height="6" rx="3" />
      <Pop after={0.5}>
        <Card x={186} y={44} w={150} h={110} kind="over" />
        {(["sidebar.new", "action.newDatabase", "action.newBoard", "action.newSheet"] as const).map((key, i) => (
          <Text key={key} x={204} y={68 + i * 24}>{t(key)}</Text>
        ))}
      </Pop>
      <Pop after={1.5}>
        <Card x={262} y={148} w={190} h={78} kind="over" />
        <Text x={278} y={173} kind="strong">{t("sample.ask")}</Text>
        <rect className="ink" x="278" y="187" width="62" height="26" rx="5" />
        <Text x={309} y={204} kind="on-text">{t("sample.yes")}</Text>
        <rect className="card" x="348" y="187" width="62" height="26" rx="5" />
        <Text x={379} y={204} kind="middle">{t("sample.no")}</Text>
      </Pop>
    </>
  ),
  database: (t) => (
    <>
      {(["view.table", "view.board"] as const).map((key, i) => (
        <Pop key={key} after={i * 1.2}>
          <Text x={i ? 256 : 40} y={36} kind="strong">{t(key)}</Text>
        </Pop>
      ))}
      <Card x={40} y={50} w={184} h={166} />
      {[0, 1, 2, 3].map((i) => (
        <Pop key={i} after={0.2 + i * 0.2}>
          <path className="rule" d={`M40 ${91.5 + i * 41.5}H224`} opacity={i === 3 ? 0 : 1} />
          <rect className="line dark" x="54" y={68 + i * 41.5} width={[80, 62, 90, 70][i]} height="6" rx="3" />
          <rect className={`chip tone-${i % 2}`} x="164" y={63 + i * 41.5} width="46" height="16" rx="8" />
        </Pop>
      ))}
      {[0, 1].map((column) => (
        <g key={column}>
          <rect className={`chip tone-${column}`} x={256 + column * 96} y="50" width="46" height="16" rx="8" />
          {[0, 1].map((row) => (
            <Pop key={row} after={1.4 + column * 0.2 + row * 0.35}>
              <Card x={256 + column * 96} y={76 + row * 58} w={86} h={48} />
              <rect className="line dark" x={268 + column * 96} y={90 + row * 58} width={[[52, 62], [44, 50]][column]![row]} height="6" rx="3" />
              <rect className="line" x={268 + column * 96} y={104 + row * 58} width="30" height="6" rx="3" />
            </Pop>
          ))}
        </g>
      ))}
    </>
  ),
  boards: () => (
    <>
      <ellipse className="note tone-1" cx="76" cy="118" rx="42" ry="26" />
      <Draw d="M118 118C140 118 134 66 158 66" after={0.4} />
      <Draw d="M118 118C140 118 134 170 158 170" after={0.7} />
      <Pop after={0.7}>
        <rect className="note tone-0" x="160" y="40" width="74" height="52" rx="4" />
        <rect className="line dark" x="172" y="58" width="44" height="6" rx="3" />
      </Pop>
      <Pop after={1}>
        <rect className="note tone-2" x="160" y="144" width="74" height="52" rx="4" />
        <rect className="line dark" x="172" y="162" width="36" height="6" rx="3" />
      </Pop>
      <Card x={270} y={36} w={176} h={164} />
      <path className="rule" d="M270 69H446M270 102H446M270 135H446M270 168H446M358 36V200" />
      {["120", "80", "45", "60"].map((value, i) => (
        <g key={value}>
          <rect className="line" x="284" y={50 + i * 33} width={[50, 38, 56, 30][i]} height="6" rx="3" />
          <Text x={434} y={58 + i * 33} kind="end">{value}</Text>
        </g>
      ))}
      <Pop after={1.6}>
        <rect className="ink" x="358" y="168" width="88" height="32" />
        <Text x={434} y={189} kind="on-end">305</Text>
      </Pop>
    </>
  ),
  calendar: (t) => (
    <>
      <Card x={50} y={18} w={230} h={36} />
      <Pop after={0.3}>
        <Text x={64} y={41} kind="strong">{t("meet.calendar.typed")}</Text>
      </Pop>
      <Card x={50} y={66} w={230} h={154} />
      <path className="rule" d="M50 104.500H280M50 143H280M50 181.500H280M107.500 66V220M165 66V220M222.500 66V220" />
      <Pop after={1.1}>
        <rect className="ink" x="170" y="112" width="48" height="22" rx="4" />
        <rect className="on-line" x="177" y="120" width="30" height="6" rx="3" />
      </Pop>
      <Pop after={1.9}>
        <Card x={290} y={24} w={170} h={64} kind="over" />
        <Fern x={298} y={38} size={36} />
        <Text x={340} y={52} kind="strong">{t("meet.calendar.what")}</Text>
        <Text x={340} y={71} kind="quiet">{t("meet.calendar.when")}</Text>
      </Pop>
    </>
  ),
  voice: () => (
    <>
      <circle className="ink" cx="96" cy="120" r="36" />
      <path className="on" d="M96 102A8 8 0 0 1 104 110V120A8 8 0 0 1 88 120V110A8 8 0 0 1 96 102ZM80 120A16 16 0 0 0 112 120M96 136V143" />
      {[14, 34, 52, 26, 60, 40, 18, 46, 30, 12].map((height, i) => (
        <rect key={i} className="wave" style={at(0.2 + i * 0.09)} x={152 + i * 10} y={120 - height / 2} width="5" height={height} rx="2.5" />
      ))}
      <Draw d="M260 120H282M275 113L282 120L275 127" after={1.2} />
      <Card x={296} y={56} w={144} h={128} />
      <Line x={312} y={78} w={106} after={1.4} kind="dark" />
      <Line x={312} y={98} w={84} after={1.7} />
      <Line x={312} y={118} w={112} after={2} />
      <Line x={312} y={138} w={64} after={2.3} />
    </>
  ),
  assistant: (t) => (
    <>
      <Pop after={0.2}>
        <rect className="ink" x="190" y="24" width="240" height="38" rx="14" />
        <Text x={310} y={48} kind="on-text">{t("meet.assistant.ask")}</Text>
      </Pop>
      <Pop after={1}>
        <Card x={50} y={78} w={270} h={136} />
        <Fern x={60} y={86} size={30} />
      </Pop>
      <Line x={100} y={98} w={190} after={1.3} kind="dark" />
      <Line x={100} y={116} w={150} after={1.6} kind="dark" />
      <Line x={100} y={134} w={176} after={1.9} kind="dark" />
      <Pop after={2.3}>
        <rect className="wash" x="100" y="162" width="158" height="32" rx="6" />
        <path className="sign" d="M112 170H120L124 174V186H112Z" />
        <Text x={134} y={183}>{t("meet.assistant.source")}</Text>
      </Pop>
    </>
  ),
  claude: (t) => (
    <>
      <Card x={36} y={50} w={138} h={140} />
      <Text x={105} y={80} kind="strong-middle">Claude</Text>
      <rect className="line" x="54" y="98" width="102" height="6" rx="3" />
      <rect className="line" x="54" y="114" width="76" height="6" rx="3" />
      <Text x={105} y={160} kind="quiet-middle">ChatGPT</Text>
      <Card x={306} y={50} w={138} h={140} />
      <Fern x={345} y={56} size={60} />
      <rect className="line" x="324" y="130" width="102" height="6" rx="3" />
      <rect className="line" x="324" y="146" width="72" height="6" rx="3" />
      <Draw d="M182 120H222" after={0.4} />
      <Draw d="M258 120H298M291 113L298 120L291 127" after={1.4} />
      <Pop after={0.8}>
        <circle className="ink" cx="240" cy="120" r="18" />
        <path className="on" d="M232.500 120.500L238 126L248 115" />
      </Pop>
      <Pop after={1.1}>
        <Text x={240} y={158} kind="quiet-middle">{t("meet.claude.allow")}</Text>
      </Pop>
    </>
  ),
  spaces: (t) => (
    <>
      {(["meet.spaces.home", "meet.spaces.work", "meet.spaces.school"] as const).map((key, i) => (
        <Pop key={key} after={0.2 + i * 0.45}>
          <Card x={40 + i * 140} y={40} w={120} h={160} kind={i ? "" : "chosen"} />
          <rect className={`note tone-${i}`} x={54 + i * 140} y="56" width="26" height="26" rx="7" />
          <Text x={88 + i * 140} y={74} kind="strong">{t(key)}</Text>
          {[0, 1, 2].map((row) => (
            <rect key={row} className="line" x={54 + i * 140} y={102 + row * 24} width={[[84, 60, 72], [58, 88, 66], [76, 50, 86]][i]![row]} height="6" rx="3" />
          ))}
        </Pop>
      ))}
    </>
  ),
  backup: (t) => (
    <>
      {[2, 1, 0].map((i) => (
        <Pop key={i} after={0.2 + (2 - i) * 0.4}>
          <Card x={60 + i * 22} y={120 - i * 38} w={190} h={78} kind="over" />
          <Text x={78 + i * 22} y={144 - i * 38} kind="strong">{t((["meet.backup.today", "meet.backup.yesterday", "meet.backup.before"] as const)[i]!)}</Text>
        </Pop>
      ))}
      <rect className="line" x="78" y="160" width="130" height="6" rx="3" />
      <rect className="line" x="78" y="176" width="90" height="6" rx="3" />
      <Draw d="M400 120A40 40 0 1 1 384 88M386 66V90H362" after={1.4} kind="thick" />
      <Draw d="M360 100V121L374 130" after={2} kind="thick" />
    </>
  ),
  ready: () => (
    <>
      <path className="rule" d="M120 206H360" />
      <Draw d="M240 206C240 160 246 142 266 122C290 98 284 50 248 50C216 50 208 88 234 97C254 103 262 76 246 72" after={0.1} kind="stem" />
      {[
        ["M246 164C222 162 204 146 200 124C226 126 242 140 246 164Z", 0.9],
        ["M250 144C272 152 296 146 308 128C286 116 262 122 250 144Z", 1.1],
        ["M241 190C262 194 284 186 296 168C272 162 250 170 241 190Z", 1.3],
      ].map(([d, after]) => (
        <path key={d} className="leaf pop" style={at(after as number)} d={d as string} />
      ))}
      <Tick x={150} y={96} done after={1.5} />
      <Tick x={150} y={124} done after={1.7} />
      <Tick x={150} y={152} />
    </>
  ),
};

export const Drawing = ({ scene, t }: { scene: Scene; t: Translate }) => (
  <svg className="scene" viewBox="0 0 480 240" aria-hidden>
    {DRAWINGS[scene](t)}
  </svg>
);
