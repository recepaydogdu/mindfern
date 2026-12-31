import type { ReactNode } from "react";
import { type Area, Box, Change, fit, Frame, Hand, Icon, Move, pageName, type Pair, type SceneLanguage, type Sheet, sheetOf, Struck, Text, Tick, Title, titleY, Typed, widthOf, wrap } from "./draw";
import { Board, Coming, Hello, Month, Section, Table, Tabs, Tag, TASK, Task, TODAY, VIEWS, dayName, DAYS } from "./pages";

/** `seconds`, son karede kalınan süreyle birliktedir; oynatıcının çizgisi bu kadar sürede dolar. */
export interface Scene {
  id: string;
  name: Pair;
  caption: Pair;
  seconds: number;
  draw: (sheet: Sheet) => ReactNode;
}

/* Yazı sayfası */
type Block = { h: Pair } | { p: Pair } | { quote: Pair } | { li: Pair } | { todo: Pair; done?: boolean; typed?: number } | { term: Pair; is: Pair; typed?: [after: number, each: number, slow: string]; glow?: number } | { ask: Pair; is: Pair };
function Doc({ sheet, title, blocks }: { sheet: Sheet; title: Pair; blocks: Block[] }) {
  const { t, narrow, w, h, pad } = sheet;
  const size = narrow ? 14.5 : 15.5;
  const step = narrow ? 20 : 23;
  const most = w - 2 * pad;
  let y = titleY(sheet) + 6;
  const out: ReactNode[] = [];
  for (const [i, block] of blocks.entries()) {
    if (y > h - 30) break;
    if ("h" in block) {
      y += narrow ? 28 : 36;
      out.push(<Text key={i} x={pad} y={y} kind="s-doc-head">{t(block.h)}</Text>);
      y += 3;
    } else if ("term" in block) {
      const [name, rest] = [t(block.term), t(block.is)];
      const lines = wrap(`${name}: ${rest}`, size, most - 20);
      const start = y + step + (narrow ? 4 : 7);
      const rich = (line: string, k: number) => (k ? line : <><tspan className="s-bold">{name}</tspan>{line.slice(name.length)}</>);
      out.push(
        <g key={i}>
          {block.glow !== undefined && <Move move="in" after={block.glow}><rect className="s-field" x={pad - 4} y={start - step + 5} width={most + 8} height={lines.length * step + 3} rx="4" /></Move>}
          <circle className="s-ink" cx={pad + 5} cy={start - 5} r="2.5" />
          {lines.map((line, k) => (block.typed ? <Typed key={k} x={pad + 18} y={start + k * step} size={size} kind="s-body" after={block.typed[0] + k * block.typed[1]} slow={block.typed[2]} rich={rich(line, k)}>{line}</Typed> : <Text key={k} x={pad + 18} y={start + k * step} kind={`s-body${block.glow === undefined ? "" : " s-text"}`}>{rich(line, k)}</Text>))}
        </g>,
      );
      y = start + (lines.length - 1) * step;
    } else if ("todo" in block) {
      y += narrow ? 27 : 32;
      const text = fit(t(block.todo), size, most - 28);
      out.push(
        <g key={i}>
          <Tick x={pad} y={y - 14} done={block.done} />
          {block.done ? <Struck x={pad + 29} y={y}>{text}</Struck> : block.typed === undefined ? <Text x={pad + 29} y={y} kind="s-body">{text}</Text> : <Typed x={pad + 29} y={y} size={size} kind="s-body" after={block.typed}>{text}</Typed>}
        </g>,
      );
    } else {
      const ask = "ask" in block;
      const text = t(ask ? block.ask : "p" in block ? block.p : "li" in block ? block.li : block.quote);
      const indent = "li" in block ? 18 : "quote" in block ? 16 : 0;
      const lines = wrap(text, size, most - indent);
      const start = y + step + (narrow ? 4 : 7);
      out.push(
        <g key={i}>
          {"li" in block && <circle className="s-ink" cx={pad + 5} cy={start - 5} r="2.5" />}
          {"quote" in block && <rect className="s-ink" x={pad} y={start - 16} width="3" height={lines.length * step} />}
          {lines.map((line, k) => <Text key={k} x={pad + indent} y={start + k * step} kind={`s-body${ask ? " s-bold" : "quote" in block ? " s-italic" : ""}`}>{line}</Text>)}
          {ask && <Text x={pad} y={start + lines.length * step} kind="s-body s-2">{fit(t(block.is), size, most)}</Text>}
        </g>,
      );
      y = start + (lines.length - (ask ? 0 : 1)) * step;
    }
  }
  return (
    <>
      <Title sheet={sheet}>{t(title)}</Title>
      {out}
    </>
  );
}

/** Ana sayfanın iki bölümü: genişte yan yana, darda alt alta. */
function Halves({ sheet, y, left, right }: { sheet: Sheet; y: number; left: (x: number, y: number, w: number) => [ReactNode, number]; right: (x: number, y: number, w: number) => [ReactNode, number] }) {
  const { narrow, w, pad } = sheet;
  const width = narrow ? w - 2 * pad : (w - 2 * pad - 30) / 2;
  const [first, bottom] = left(pad, y, width);
  const [second] = narrow ? right(pad, bottom + 30, width) : right(pad + width + 30, y, width);
  return (
    <>
      {first}
      {second}
    </>
  );
}
const Tasks = ({ sheet, x, y, w, list }: { sheet: Sheet; x: number; y: number; w: number; list: [Pair, Pair, boolean?][] }) => (
  <>
    <Section sheet={sheet} x={x} y={y} w={w}>{["Bitmemiş işler", "Unfinished tasks"]}</Section>
    {list.map(([name, from, fresh], i) => (fresh ? <Move key={i} move="pop" after={2.3}><Task sheet={sheet} x={x} y={y + 9 + i * TASK} w={w} name={name} from={from} fresh /></Move> : <Task key={i} sheet={sheet} x={x} y={y + 9 + i * TASK} w={w} name={name} from={from} />))}
  </>
);
const SOON: Pair = ["Yaklaşanlar", "Coming up"];

const Capture = ({ sheet, y, children }: { sheet: Sheet; y: number; children?: ReactNode }) => (
  <>
    {sheet.area === "personal" ? <rect className="s-capture" x={sheet.pad} y={y} width={sheet.w - 2 * sheet.pad} height="42" rx="14" /> : <rect className="s-ink" x={sheet.pad} y={y + 40} width={sheet.w - 2 * sheet.pad} height="1.5" />}
    {children ?? <Text x={sheet.pad} y={y + 27} kind="s-3 s-large">{sheet.t(["Not, iş ya da tarih yaz", "Type a note, to-do or date"])}</Text>}
  </>
);
/** Yılın eğreltisi. */
const LEAVES = Array.from({ length: 11 }, (_, i) => {
  const [x, y, r] = [61 - i * 2.2 + i * i * 0.18, 34 + i * 19, 20 + Math.min(i, 5) * 5 - Math.max(0, i - 6) * 7];
  return `M${x.toFixed(0)} ${y}q${-r * 0.6} -1 ${-r} -13q${r * 0.8} 0 ${r} 13q${r * 0.5} -8 ${r} -17q-2 13 ${-r} 17`;
}).join("");
const Fern = ({ x, y }: { x: number; y: number }) => (
  <g transform={`translate(${x} ${y})`}>
    <path className="s-ink" d={LEAVES} />
    <path className="s-stem" d="M57 262C50 180 50 90 62 28c4-20 26-20 27-5 0 11-14 12-15 3" />
  </g>
);

const Swap = ({ after, first, then }: { after: number; first: ReactNode; then: ReactNode }) => (
  <>
    <Move move="out" after={after}>{first}</Move>
    <Move move="slide" after={after + 0.2}>{then}</Move>
  </>
);

/* İş */
const REPORT: Pair = ["Rapor", "Reports"];
const WEEK = pageName("work", "tasks");
const MEETING = pageName("work", "meeting");
const ASK: Pair = ["Fuar masasının ölçülerini sor", "Ask for the table size at the fair"];
const COVER: Pair = ["Kapak için iki seçenek hazırla", "Prepare two options for the cover"];
const work: Scene[] = [
  {
    id: "tasks", name: WEEK, caption: ["Haftanın işleri tek panoda.", "Your week on one board."], seconds: 2.8,
    draw: (sheet) => (
      <Frame sheet={sheet} open="tasks" waiting={3}>
        <Board sheet={sheet} title={WEEK} columns={[
          [{ name: ["Haftalık raporu gönder", "Send the weekly report"], note: REPORT, day: 14 }, { name: ["Matbaadan fiyat iste", "Ask the printer for a quote"], note: ["Katalog", "Catalogue"], day: 15 }, { name: ["Fuar için otel ayır", "Book a hotel for the trade fair"], note: ["Fuar", "Trade fair"], day: 18 }],
          [],
          [{ name: ["Masraf fişlerini topla", "Collect the expense receipts"], note: REPORT, day: 13 }, { name: ["Sunumun ilk hâlini yaz", "Draft the presentation"], note: ["Sunum", "Presentation"], day: 14, from: "s-from-l1u1", after: 0.3 }],
        ]} />
      </Frame>
    ),
  },
  {
    id: "meeting", name: ["Toplantı notu", "Meeting notes"], caption: ["Toplantıda yaz, ana sayfanda gör.", "Write it in the meeting, see it on your home page."], seconds: 3.5,
    draw: (sheet) => (
      <Frame sheet={sheet} open="meeting" waiting={4} then={2.1}>
        <Swap after={2.1} first={
          <Doc sheet={sheet} title={MEETING} blocks={[
            { h: ["Konuşulanlar", "What we covered"] }, { li: ["Katalog ay sonuna yetişiyor, kapak daha seçilmedi.", "The catalogue is on track for the end of the month. No cover yet."] }, { li: ["Fuarda iki kişilik masa bize ayrıldı.", "We have a table for two at the trade fair."] },
            { h: ["Bana kalan işler", "On my list"] }, { todo: COVER }, { todo: ASK, typed: 0.3 }, { todo: ["Toplantı notunu temize çek", "Tidy up the meeting notes"], done: true },
            { h: ["Karar", "Decision"] }, { quote: ["Katalog 24 sayfa olacak.", "The catalogue will be 24 pages."] },
          ]} />
        } then={
          <>
            <Hello sheet={sheet} waiting={4} />
            <Halves sheet={sheet} y={sheet.narrow ? 90 : 132}
              left={(x, y, w) => [<Tasks sheet={sheet} x={x} y={y} w={w} list={[[["Haftalık raporu gönder", "Send the weekly report"], WEEK], [["Sunumun ilk hâlini yaz", "Draft the presentation"], WEEK], [COVER, MEETING], [ASK, MEETING, true]]} />, y + 9 + 4 * TASK]}
              right={(x, y, w) => [
                <>
                  <Section sheet={sheet} x={x} y={y} w={w}>{SOON}</Section>
                  <Coming sheet={sheet} x={x} y={y + 9} w={w} day={15} name={["Müşteri görüşmesi", "Client call"]} when={["Yarın, 14.00", "Tomorrow, 2:00 pm"]} />
                  <Coming sheet={sheet} x={x} y={y + 55} w={w} day={18} name={MEETING} when={["Pazartesi, 10.00", "Monday, 10:00 am"]} />
                  <Coming sheet={sheet} x={x} y={y + 101} w={w} day={18} name={["Bütçe sunumu", "Budget presentation"]} when={["Pazartesi, 11.00", "Monday, 11:00 am"]} />
                </>, 0]} />
            {!sheet.narrow && <Capture sheet={sheet} y={316} />}
          </>
        } />
      </Frame>
    ),
  },
  {
    id: "project", name: ["Proje panosu", "Project board"], caption: ["Projede ne kaldığını gör.", "See what's left in a project."], seconds: 2.8,
    draw: (sheet) => (
      <Frame sheet={sheet} open="project" waiting={4}>
        <Board sheet={sheet} title={pageName("work", "project")} tabs={VIEWS.slice(0, 2)} columns={[
          [{ name: ["Kapağı seç", "Choose the cover"], note: ["İki seçenek", "Two options"], day: 18, pop: 0.1 }, { name: ["Baskıya gönder", "Send to print"], note: "", day: 22, pop: 0.2 }],
          [],
          [{ name: ["Metinleri kısalt", "Shorten the text"], note: ["60 sözcük", "60 words"], day: 18, from: "s-from-l1", after: 0.7 }, { name: ["Fotoğrafları seç", "Choose the photos"], note: ["18 fotoğraf", "18 photos"], day: 12, pop: 0.4 }],
        ]} />
      </Frame>
    ),
  },
  {
    id: "calendar", name: ["Takvim", "Calendar"], caption: ["Toplantıların takvimde.", "Your meetings on a calendar."], seconds: 2.8,
    draw: (sheet) => (
      <Frame sheet={sheet} open="calendar" waiting={4}>
        <Month sheet={sheet} title={["Takvim", "Calendar"]} events={[
          { day: 11, name: MEETING, time: ["Pazartesi, 10.00", "Monday, 10:00 am"], color: "blue" }, { day: 15, name: ["Müşteri görüşmesi", "Client call"], time: ["Yarın, 14.00", "Tomorrow, 2:00 pm"], color: "orange" }, { day: 18, name: MEETING, time: ["Pazartesi, 10.00", "Monday, 10:00 am"], color: "blue" },
          { day: 18, name: ["Bütçe sunumu", "Budget presentation"], time: ["Pazartesi, 11.00", "Monday, 11:00 am"], color: "red", from: "s-from-r3u1", after: 0.3 }, { day: 25, name: MEETING, time: ["25 Ocak, 10.00", "January 25, 10:00 am"], color: "blue" },
        ]} />
      </Frame>
    ),
  },
];

/* Öğreniyorum */
const NOTES = pageName("learn", "notes");
const OPPORTUNITY: [Pair, Pair] = [["Fırsat maliyeti", "Opportunity cost"], ["Bir seçim yapınca vazgeçilen en iyi seçeneğin değeri", "The value of the best option you give up when you choose"]];
const terms = (first: object): Block[] => [
  { h: ["Kavramlar", "Key terms"] }, { term: OPPORTUNITY[0], is: OPPORTUNITY[1], ...first },
  { term: ["Talep kanunu", "Law of demand"], is: ["Fiyat artınca talep edilen miktar azalır", "When the price rises, the quantity demanded falls"] },
  { term: ["Arz kanunu", "Law of supply"], is: ["Fiyat artınca arz edilen miktar artar", "When the price rises, the quantity supplied rises"] },
  { term: ["Denge fiyatı", "Equilibrium price"], is: ["Talep ile arzın eşit olduğu fiyat", "The price at which demand equals supply"] },
  { h: ["Kendime sorular", "Questions for myself"] }, { ask: ["Enflasyon nedir?", "What is inflation?"], is: ["Fiyatların genel düzeyinin sürekli artması", "A sustained rise in the general level of prices"] },
];
/** Açılan kutunun yeri, başlığı ve ilerleme çizgisi. */
function boxOf({ narrow, w, h }: Sheet) {
  return narrow ? { x: 8, y: 8, w: w - 16, h: h - 16 } : { x: 38, y: 34, w: w - 76, h: h - 76 };
}
const Top = ({ sheet, name, count, share }: { sheet: Sheet; name: Pair; count: string; share: number }) => {
  const box = boxOf(sheet);
  return (
    <>
      <Text x={box.x + 18} y={box.y + 26} kind="s-2 s-bold">{sheet.t(name)}</Text>
      <Text x={box.x + box.w - 18} y={box.y + 26} kind="s-2 s-end">{count}</Text>
      <rect className="s-track" x={box.x} y={box.y + 40} width={box.w} height="5" />
      <rect className="s-ink" x={box.x} y={box.y + 40} width={box.w * share} height="5" />
    </>
  );
};
const Button = ({ x, y, w, main, children }: { x: number; y: number; w: number; main?: boolean; children: string }) => (
  <>
    <rect className={main ? "s-button s-ink" : "s-button s-edge"} x={x} y={y} width={w} height="36" />
    <Text x={x + w / 2} y={y + 23} kind={`s-mid s-bold${main ? " s-on-ink" : ""}`}>{children}</Text>
  </>
);
function Flash({ sheet }: { sheet: Sheet }) {
  const { t, narrow } = sheet;
  const box = boxOf(sheet);
  const card = { w: narrow ? 300 : 400, h: narrow ? 138 : 190 };
  const [x, y, mid] = [box.x + (box.w - card.w) / 2, box.y + (narrow ? 66 : 112), box.x + box.w / 2];
  const face = (back: boolean) => {
    const lines = back ? wrap(t(OPPORTUNITY[1]), 16, card.w - 44) : [];
    const top = y + card.h / 2 + 7 - (lines.length * 23 + (back ? 6 : 0)) / 2;
    return (
      <>
        <rect className="s-face" x={x} y={y} width={card.w} height={card.h} rx="9" />
        <Text x={mid} y={top} kind="s-mid s-term">{t(OPPORTUNITY[0])}</Text>
        {lines.map((line, i) => <Text key={i} x={mid} y={top + 30 + i * 23} kind="s-mid s-2 s-large">{line}</Text>)}
      </>
    );
  };
  const wide = narrow ? 104 : 116;
  return (
    <>
      <rect className="s-face s-low" x={x + 16} y={y + 13} width={card.w - 32} height={card.h} rx="9" />
      <rect className="s-face s-mid-low" x={x + 8} y={y + 7} width={card.w - 16} height={card.h} rx="9" />
      <Move move="turn" after={1.8}>{face(false)}</Move>
      <Move move="turned" after={2}>{face(true)}</Move>
      <Move move="in" after={2.3}>
        {([["Bilemedim", "Forgot"], ["Zorlandım", "Hard"], ["Bildim", "Knew it"]] as Pair[]).map((each, i) => <Button key={i} x={mid - 1.5 * wide - 8 + i * (wide + 8)} y={y + card.h + 32} w={wide}>{t(each)}</Button>)}
      </Move>
    </>
  );
}
/** Sınav gününün seçildiği kutu; gün ve düğme sayfanın ortasına göre durur. */
function ExamDay({ sheet }: { sheet: Sheet }) {
  const { t, narrow, w } = sheet;
  const box = { x: (w - 344) / 2, y: narrow ? 14 : 92, w: 344, h: narrow ? 322 : 352 };
  const [left, top] = [box.x + 32, box.y + (narrow ? 66 : 82)];
  return (
    <Box {...box}>
      <Text x={box.x + 20} y={box.y + 32} kind="s-bold s-large">{t(["Sınavın ne zaman?", "When is your exam?"])}</Text>
      {DAYS.map((day, i) => <Text key={i} x={left + i * 40 + 20} y={top} kind="s-mid s-small s-3">{t(day)}</Text>)}
      {Array.from({ length: 31 }, (_, i) => i + 1).map((n) => {
        const [x, y] = [left + ((n + 3) % 7) * 40, top + 10 + Math.floor((n + 3) / 7) * 33];
        return n === 26 ? (
          <g key={n}>
            <Text x={x + 20} y={y + 20} kind="s-mid">{n}</Text>
            <Move move="in" after={0.8}><rect className="s-button s-ink" x={x + 1} y={y} width="38" height="30" /><Text x={x + 20} y={y + 20} kind="s-mid s-bold s-on-ink">{n}</Text></Move>
          </g>
        ) : <Text key={n} x={x + 20} y={y + 20} kind={n <= 14 ? "s-mid s-3" : "s-mid"}>{n}</Text>;
      })}
      <Button x={w / 2 - 80} y={box.y + box.h - 54} w={160} main>{t(["Günlere dağıt", "Spread over days"])}</Button>
      <Hand x={left + 60} y={top + 10 + 4 * 33 + 14} after={0.2} from="s-from-far" brief />
      <Hand x={w / 2 + 20} y={box.y + box.h - 34} after={1.1} from="s-from-26" next brief />
    </Box>
  );
}
const learn: Scene[] = [
  {
    id: "notes", name: ["Ders notu", "Class notes"], caption: ["Dersi her zamanki gibi yaz.", "Take notes the way you always do."], seconds: 2.8,
    draw: (sheet) => <Frame sheet={sheet} open="notes" waiting={1}><Doc sheet={sheet} title={NOTES} blocks={terms({ typed: sheet.narrow ? [0.2, 0.9, "s-y9"] : [0.2, 0, "s-y18"] })} /></Frame>,
  },
  {
    id: "cards", name: ["Kartlar", "Cards"], caption: ["“Kavram: anlam” yazdığın satır kart olur.", "A “term: meaning” line becomes a card."], seconds: 3.4,
    draw: (sheet) => (
      <Frame sheet={sheet} open="notes" waiting={1}>
        <Doc sheet={sheet} title={NOTES} blocks={terms({ glow: 0.1 })} />
        <Move move="rise" after={0.8}><Box {...boxOf(sheet)}><Top sheet={sheet} name={NOTES} count="1 / 8" share={0.125} /><Flash sheet={sheet} /></Box></Move>
      </Frame>
    ),
  },
  {
    id: "exam", name: ["Sınava 12 gün", "12 days to go"], caption: ["Kartların sınav gününe kadar dağılır.", "Your cards are spread out until the exam."], seconds: 3.3,
    draw: (sheet) => {
      const { t, narrow, w, pad } = sheet;
      const y = titleY(sheet) + (narrow ? 30 : 42);
      return (
        <Frame sheet={sheet} open="home" waiting={1}>
          <Hello sheet={sheet} waiting={1} />
          <Move move="pop" after={1.9}>
            <rect className="s-field" x={pad} y={y} width={w - 2 * pad} height="70" rx="9" />
            <Move move="pop" after={2.1}><Text x={pad + 18} y={y + 50} kind="s-count s-on-field">12</Text></Move>
            <Text x={pad + (narrow ? 72 : 84)} y={y + 31} kind="s-bold s-on-field">{t(narrow ? ["İktisat sınavına 12 gün kaldı", "12 days until Economics exam"] : ["“İktisat sınavı” için 12 gün kaldı", "12 days until “Economics exam”"])}</Text>
            <Text x={pad + (narrow ? 72 : 84)} y={y + 52} kind="s-on-field">{t(["Bugün tekrar edilecek 2 kart var", "2 cards to review today"])}</Text>
            {!narrow && <Icon x={w - pad - 34} y={y + 26} name="right" kind="s-on-field-line" />}
          </Move>
          <Halves sheet={sheet} y={y + 104}
            left={(x, top, width) => [<Tasks sheet={sheet} x={x} y={top} w={width} list={[[["Problem setini bitir", "Finish the problem set"], pageName("learn", "homework")]]} />, top + 9 + TASK]}
            right={(x, top, width) => [
              <>
                <Section sheet={sheet} x={x} y={top} w={width}>{SOON}</Section>
                <Coming sheet={sheet} x={x} y={top + 9} w={width} day={18} name={["İktisat", "Economics"]} when={["Pazartesi, 10.00", "Monday, 10:00 am"]} />
                <Coming sheet={sheet} x={x} y={top + 55} w={width} day={26} name={["İktisat sınavı", "Economics exam"]} when={["26 Ocak, 10.00", "January 26, 10:00 am"]} />
              </>, 0]} />
          {!narrow && <Capture sheet={sheet} y={y + 250} />}
          <Move move="away" after={1.7}><ExamDay sheet={sheet} /></Move>
        </Frame>
      );
    },
  },
  {
    id: "homework", name: ["Ödevler", "Assignments"], caption: ["Ödevlerin günüyle birlikte.", "Assignments with their due dates."], seconds: 2.8,
    draw: (sheet) => {
      const { t, narrow, pad } = sheet;
      const list: [Pair, Pair, string, number][] = [[["Problem setini bitir", "Finish the problem set"], ["İktisat", "Economics"], "blue", 14], [["İstatistik ödevini yükle", "Hand in the statistics homework"], ["İstatistik", "Statistics"], "teal", 18], [["Tarih sunumunu hazırla", "Prepare the history presentation"], ["Tarih", "History"], "orange", 20], [["İktisat sınavı", "Economics exam"], ["İktisat", "Economics"], "blue", 26], [["Okuma özetini yaz", "Write the reading summary"], ["Tarih", "History"], "orange", 13]];
      const y = titleY(sheet) + (narrow ? 48 : 58);
      return (
        <Frame sheet={sheet} open="homework" waiting={0}>
          <Title sheet={sheet}>{t(pageName("learn", "homework"))}</Title>
          <Tabs sheet={sheet} names={[VIEWS[1]!, VIEWS[0]!, VIEWS[2]!]} />
          <Table sheet={sheet} y={y} pop={0.1} rows={5} columns={[{ name: ["Bitti", "Done"], part: narrow ? 18 : 10, align: "mid" }, { name: ["Ad", "Name"], part: narrow ? 58 : 46 }, { name: ["Ders", "Subject"], part: 22, wide: true }, { name: ["Tarih", "Date"], part: narrow ? 24 : 16 }]}
            cell={(r, c, spot) => {
              const [name, kind, color, day] = list[r]!;
              if (c === 0) return <Tick x={spot.mid - 9} y={spot.y - 14} done={r === 0 || r === 4} after={r === 0 ? 1.5 : undefined} />;
              if (c === 1) return r === 0 || r === 4 ? <Struck x={spot.x} y={spot.y} after={r === 0 ? 1.5 : undefined}>{fit(t(name), 15.2, spot.w)}</Struck> : <Text x={spot.x} y={spot.y}>{fit(t(name), 15.2, spot.w)}</Text>;
              return c === 2 ? <Tag x={spot.x} y={spot.y} color={color}>{t(kind)}</Tag> : <Text x={spot.x} y={spot.y}>{t(dayName(day))}</Text>;
            }} />
          <Hand x={pad + (narrow ? 31 : 36)} y={y + 34 + (narrow ? 20 : 22)} after={0.8} from="s-from-far" />
        </Frame>
      );
    },
  },
];

/* Öğretiyorum */
const FORCE = pageName("teach", "topic");
const teach: Scene[] = [
  {
    id: "lessons", name: ["Ders planı", "Lesson plan"], caption: ["Haftanın dersleri önünde.", "This week's lessons at a glance."], seconds: 3.2,
    draw: (sheet) => (
      <Frame sheet={sheet} open="lessons" waiting={2}>
        <Month sheet={sheet} title={["Ders planı", "Lesson plan"]} events={[
          { day: 15, name: ["Kuvvet nedir", "What is a force"], time: ["Yarın, 09.00 · 7A", "Tomorrow, 9:00 am · 7A"], color: "blue", drop: 0.3 }, { day: 18, name: ["Sürtünme deneyi", "Friction experiment"], time: ["Pazartesi, 10.00 · 7B", "Monday, 10:00 am · 7B"], color: "orange", drop: 0.8 }, { day: 19, name: ["Sürat problemleri", "Speed problems"], time: ["Salı, 09.00 · 7A", "Tuesday, 9:00 am · 7A"], color: "blue", drop: 1.3 },
        ]} />
      </Frame>
    ),
  },
  {
    id: "class", name: ["Sınıf listesi", "Class list"], caption: ["Kim ödevini getirdi, tek tabloda.", "Who handed in homework, in one table."], seconds: 3,
    draw: (sheet) => {
      const { t, narrow, pad, w } = sheet;
      const list: [Pair, string, boolean, number, Pair][] = [[["Elif", "Emma"], "7A", true, 85, ""], [["Can", "Leo"], "7A", true, 70, ""], [["Zeynep", "Maya"], "7A", true, 90, ""], [["Mert", "Sam"], "7B", true, 65, ["Birim çevirmeyi tekrar et", "Go over unit conversion"]], [["Selin", "Nora"], "7B", false, 80, ""]];
      const y = titleY(sheet) + (narrow ? 20 : 44);
      const parts = narrow ? [26, 22, 28, 24] : [20, 12, 18, 14];
      return (
        <Frame sheet={sheet} open="class" waiting={2}>
          <Title sheet={sheet}>{t(pageName("teach", "class"))}</Title>
          {!narrow && <Text x={pad} y={titleY(sheet) + 25} kind="s-small s-2">{t(["Yalnız gereken bilgiyi yaz; ad yerine numara da olur.", "Write only what you need; a number works instead of a name."])}</Text>}
          <Table sheet={sheet} y={y} pop={0.1} rows={5} columns={[{ name: ["Ad", "Name"], part: parts[0]! }, { name: ["Sınıf", "Class"], part: parts[1]! }, { name: narrow ? ["Ödev", "Reading"] : ["Okuma ödevi", "Reading"], part: parts[2]!, align: "mid" }, { name: narrow ? ["Sınav", "Quiz"] : ["Kısa sınav", "Quiz"], part: parts[3]!, align: "end" }, { name: ["Not", "Note"], part: 36, wide: true }]}
            cell={(r, c, spot) => {
              const [name, group, brought, mark, note] = list[r]!;
              if (c === 0) return <Text x={spot.x} y={spot.y} kind="s-bold">{t(name)}</Text>;
              if (c === 1) return <Tag x={spot.x} y={spot.y} color={group === "7A" ? "blue" : "orange"}>{group}</Tag>;
              if (c === 2) return <Tick x={spot.mid - 9} y={spot.y - 14} done={brought} after={r === 1 ? 1.5 : undefined} />;
              return c === 3 ? <Text x={spot.x} y={spot.y} kind="s-end">{mark}</Text> : <Text x={spot.x} y={spot.y} kind="s-3">{fit(t(note), 14, spot.w)}</Text>;
            }} />
          <Hand x={pad + (w - 2 * pad) * (narrow ? 0.62 : 0.41)} y={y + 34 + (narrow ? 38 + 20 : 42 + 22)} after={0.8} from="s-from-far" />
        </Frame>
      );
    },
  },
  {
    id: "quiz", name: ["Nottan sorular", "Quiz from notes"], caption: ["Notundan dört şıklı sorular, ekranda.", "Four-choice questions from your notes, on screen."], seconds: 3.6,
    draw: (sheet) => {
      const { t, narrow } = sheet;
      const box = boxOf(sheet);
      const width = narrow ? box.w - 28 : 500;
      const x = box.x + (box.w - width) / 2;
      const y = box.y + (narrow ? 100 : 158);
      const tall = narrow ? 50 : 54;
      const force: [Pair, Pair] = [["Kuvvet", "Force"], ["Bir cismin hareketini ya da şeklini değiştirebilen etki", "A push or pull that can change an object's motion or shape"]];
      const speed: Pair = ["Alınan yolun geçen zamana oranı", "The distance travelled divided by the time taken"];
      const friction: Pair = ["Birbirine değen yüzeylerin kaymasına karşı koyan kuvvet", "A force that resists surfaces sliding against each other"];
      const option = (text: Pair, i: number, right: boolean) => {
        const lines = wrap(t(text), 14, width - 62);
        const top = y + i * (tall + 6);
        return (
          <>
            <rect className={right ? "s-option s-done" : "s-option s-edge"} x={x + 0.5} y={top + 0.5} width={width - 1} height={tall - 1} />
            <Text x={x + 15} y={top + tall / 2 + 5} kind={`s-letter${right ? " s-on-done" : ""}`}>{"ABCD"[i]}</Text>
            {lines.map((line, k) => <Text key={k} x={x + 40} y={top + tall / 2 + 5 - (lines.length - 1) * 9 + k * 18} kind={right ? "s-on-done" : undefined}>{line}</Text>)}
          </>
        );
      };
      return (
        <Frame sheet={sheet} open="topic" waiting={2}>
          <Doc sheet={sheet} title={FORCE} blocks={[{ h: ["Kavramlar", "Key terms"] }, { term: force[0], is: force[1], glow: 0.1 }, { term: ["Sürtünme kuvveti", "Friction"], is: friction, glow: 0.3 }, { term: ["Sürat", "Speed"], is: speed, glow: 0.4 }, { h: ["Sorular", "Questions"] }, { ask: ["Kuvvetin birimi nedir?", "What is the unit of force?"], is: ["Newton", "The newton"] }]} />
          <Move move="rise" after={0.8}>
            <Box {...box}>
              <Top sheet={sheet} name={FORCE} count="1 / 4" share={0.25} />
              <Text x={box.x + box.w / 2} y={y - (narrow ? 20 : 34)} kind="s-mid s-question">{t(["Sürat", "Speed"])}</Text>
              {[force[1], ["Newton", "The newton"] as Pair, speed, friction].map((each, i) => <Move key={i} move="pop" after={1.1 + i * 0.1}>{option(each, i, false)}</Move>)}
              <Move move="in" after={2.1}>{option(speed, 2, true)}</Move>
              <Hand x={x + width * 0.7} y={y + 2 * (tall + 6) + tall / 2} after={1.5} from="s-from-far" />
            </Box>
          </Move>
        </Frame>
      );
    },
  },
];

/* Kişisel */
const DIARY: Pair = ["Bugün işten erken çıktım, sahilde yürüdüm. Uzun zamandır ilk kez telefona bakmadım.", "Left work early and walked by the sea. First time in ages I didn't check my phone."];
const personal: Scene[] = [
  {
    id: "diary", name: ["Günlük", "Journal"], caption: ["Her günün kendi sayfası var.", "Every day has its own page."], seconds: 3.2,
    draw: (sheet) => {
      const { t, narrow, w, pad } = sheet;
      const [rule, size] = [31, narrow ? 16.5 : 18.5];
      const top = titleY(sheet) + 14;
      const lines = wrap(t(DIARY), size * 0.98, w - 2 * pad - 10);
      const rows = narrow ? 5 : 7;
      const under = top + rows * rule + (narrow ? 34 : 42);
      const each = lines.length > 2 ? 0.7 : 1.1;
      return (
        <Frame sheet={sheet} open="diary" waiting={2}>
          <Title sheet={sheet}>{t(TODAY)}</Title>
          <path className="s-rule" d={Array.from({ length: rows }, (_, i) => `M${pad} ${top + (i + 1) * rule}h${w - 2 * pad}`).join("")} />
          {lines.map((line, i) => <Typed key={i} x={pad} y={top + (i + 1) * rule - 9} size={size} kind={`s-italic s-diary`} after={0.1 + i * each} slow={each < 1 ? "s-y7" : "s-y10"}>{line}</Typed>)}
          <Text x={pad} y={under} kind="s-section">{t(["13 Ocak, Çarşamba", "Wednesday, January 13"])}</Text>
          {wrap(t(["İşten çıkınca eve yürüdüm. Köşedeki fırın yeni açılmış, sıcak simit aldım.", "I walked home after work. The bakery on the corner has just opened, so I bought warm bread."]), 14.5, w - 2 * pad).map((line, i) => <Text key={i} x={pad} y={under + 24 + i * 21} kind="s-2">{line}</Text>)}
        </Frame>
      );
    },
  },
  {
    id: "quick", name: ["Hızlı not", "Quick note"], caption: ["Yaz, takvimine düşsün.", "Type it, and it's on your calendar."], seconds: 3.2,
    draw: (sheet) => {
      const { t, narrow, w, pad } = sheet;
      const y = titleY(sheet) + (narrow ? 32 : 46);
      const kind = t(["Takvim", "Calendar"]);
      const chip = Math.round(widthOf(kind, 13)) + 44;
      const right = w - pad - (narrow ? 0 : 130);
      const inner = { ...sheet, w: right + pad };
      return (
        <Frame sheet={sheet} open="home" waiting={2}>
          {!narrow && <Fern x={w - 142} y={30} />}
          <Hello sheet={sheet} waiting={2} evening />
          <Capture sheet={inner} y={y}>
            <Typed x={pad + 15} y={y + 27} size={16.5} kind="s-large" after={0.2} ground="s-raised-flat">{t(["yarın 20.00 berber", "barber tomorrow 8pm"])}</Typed>
            <Move move="pop" after={1.3}>
              <rect className="s-field" x={right - chip - 8} y={y + 8} width={chip} height="26" rx="13" />
              <Icon x={right - chip + 2} y={y + 12} name="calendar" kind="s-on-field-line" />
              <Text x={right - chip + 25} y={y + 25.5} kind="s-small s-bold s-on-field">{kind}</Text>
            </Move>
          </Capture>
          <Halves sheet={inner} y={y + 78}
            left={(x, top, width) => [
              <>
                <Section sheet={sheet} x={x} y={top} w={width}>{SOON}</Section>
                <Move move="push" after={2}>
                  <Coming sheet={sheet} x={x} y={top + 55} w={width} day={16} name={["Can'la kahvaltı", "Breakfast with Leo"]} when={["Cumartesi, 10.30", "Saturday, 10:30 am"]} />
                  <Coming sheet={sheet} x={x} y={top + 101} w={width} day={23} name={["Annemin doğum günü", "Mum's birthday"]} when={["23 Ocak, tüm gün", "January 23, all day"]} />
                </Move>
                <Move move="pop" after={2.2}><Coming sheet={sheet} x={x} y={top + 9} w={width} day={15} name={["Berber", "Barber"]} when={["Yarın, 20.00", "Tomorrow, 8:00 pm"]} fresh /></Move>
              </>, top + 147]}
            right={(x, top, width) => [<Tasks sheet={sheet} x={x} y={top} w={width} list={[[["Otobüs biletlerini al", "Buy the train tickets"], pageName("personal", "trip")], [["Ev anahtarını bırak", "Leave the house key"], pageName("personal", "trip")]]} />, 0]} />
        </Frame>
      );
    },
  },
  {
    id: "habits", name: ["Alışkanlıklar", "Habits"], caption: ["Alışkanlıklarını işaretle.", "Tick off your habits."], seconds: 3,
    draw: (sheet) => {
      const { t, narrow, w, pad } = sheet;
      const part = (n: number) => t([`%${n}`, `${n}%`]);
      const list: [Pair, boolean[], number][] = [[["Salı", "Tuesday"], [true, true, false], 67], [["Çarşamba", "Wednesday"], [true, false, true], 67], [["Perşembe", "Thursday"], [true, true, false], 67]];
      const y = titleY(sheet) + 22;
      const step = (w - 2 * pad) / 5;
      const middle = y + 34 + 2 * (narrow ? 38 : 42) + (narrow ? 20 : 22);
      return (
        <Frame sheet={sheet} open="habits" waiting={2}>
          <Title sheet={sheet}>{t(pageName("personal", "habits"))}</Title>
          <Table sheet={sheet} y={y} rows={3} now={2} columns={[{ name: ["Gün", "Day"], part: 1.35 }, { name: ["Su iç", "Water"], part: 0.9, align: "mid" }, { name: ["Yürü", "Walk"], part: 0.9, align: "mid" }, { name: narrow ? ["Oku", "Read"] : ["Kitap oku", "Read"], part: 0.9, align: "mid" }, { name: ["Tamam", "Done"], part: 0.95, align: "end" }]}
            cell={(r, c, spot) => {
              const [day, ticks, share] = list[r]!;
              if (c === 0) return <Text x={spot.x} y={spot.y}>{t(day)}</Text>;
              if (c < 4) return <Tick x={spot.mid - 9} y={spot.y - 14} done={ticks[c - 1]} after={r === 2 && c < 3 ? c * 0.9 - 0.1 : undefined} />;
              return r === 2 ? <Change x={spot.x} y={spot.y} kind="s-end s-bold" was={part(0)} after={1.8}>{part(share)}</Change> : <Text x={spot.x} y={spot.y} kind="s-end s-bold">{part(share)}</Text>;
            }} />
          <Hand x={pad + step * 1.8} y={middle} after={0.2} from="s-from-far" brief />
          <Hand x={pad + step * 2.7} y={middle} after={1.1} from="s-from-habit" next />
        </Frame>
      );
    },
  },
  {
    id: "budget", name: ["Aylık bütçe", "Monthly budget"], caption: ["Harcadığını yaz, kalanı gör.", "Enter what you spent, see what's left."], seconds: 3,
    draw: (sheet) => {
      const { t, language, narrow, pad, w } = sheet;
      const n = (value: number) => value.toLocaleString(language);
      const list: [Pair, number, number][] = language === "en" ? [["Rent", 1200, 1200], ["Groceries", 450, 310], ["Bills", 180, 165], ["Transport", 90, 60], ["Eating out", 160, 185]] : [["Kira", 15000, 15000], ["Market", 8000, 5200], ["Faturalar", 2500, 1900], ["Ulaşım", 1800, 1100], ["Dışarıda yemek", 2000, 2300]];
      const [plan, spent] = [list.reduce((sum, each) => sum + each[1], 0), list.reduce((sum, each) => sum + each[2], 0)];
      const fresh = list[1]![2];
      const y = titleY(sheet) + 20;
      const row = narrow ? 34 : 36;
      return (
        <Frame sheet={sheet} open="budget" waiting={2}>
          <Title sheet={sheet}>{t(pageName("personal", "budget"))}</Title>
          <Table sheet={sheet} y={y} rows={7} row={row} now={6} columns={[{ name: "", part: narrow ? 8 : 6, align: "mid" }, { name: "A", part: narrow ? 27 : 34, align: "mid" }, { name: "B", part: narrow ? 19 : 20, align: "mid" }, { name: "C", part: narrow ? 24 : 20, align: "mid" }, { name: "D", part: 20, align: "mid" }]}
            cell={(r, c, { y: base, mid, w: room }) => {
              const end = mid + (room + 14) / 2 - 10;
              const start = mid - (room + 14) / 2 + 10;
              if (c === 0) return <Text x={mid} y={base} kind="s-mid s-small s-3">{r + 1}</Text>;
              if (r === 0) return <Text x={c === 1 ? start : end} y={base} kind={c === 1 ? "s-bold" : "s-bold s-end"}>{t(([["Kalem", "Item"], "Plan", ["Harcanan", "Spent"], ["Kalan", "Left"]] as Pair[])[c - 1]!)}</Text>;
              if (r === 6) {
                if (c === 1) return <Text x={start} y={base} kind="s-bold">{t(["Toplam", "Total"])}</Text>;
                if (c === 2) return <Text x={end} y={base} kind="s-bold s-end">{n(plan)}</Text>;
                return <Change x={end} y={base} kind="s-bold s-end" was={n(c === 3 ? spent - fresh : plan - spent + fresh)} after={c === 3 ? 1.8 : 2}>{n(c === 3 ? spent : plan - spent)}</Change>;
              }
              const [name, planned, used] = list[r - 1]!;
              if (c === 1) return <Text x={start} y={base}>{fit(t(name), 14, room)}</Text>;
              if (c === 2) return <Text x={end} y={base} kind="s-end">{n(planned)}</Text>;
              if (c === 3) return r === 2 ? <Typed x={end - Math.round(widthOf(n(used), 14.5)) - 1} y={base} size={14.5} after={0.8} slow="s-y5" ground="s-raised-flat">{n(used)}</Typed> : <Text x={end} y={base} kind="s-end">{n(used)}</Text>;
              return r === 2 ? <Change x={end} y={base} kind="s-end s-bold" was={n(planned)} after={1.6}>{n(planned - used)}</Change> : <Text x={end} y={base} kind={planned < used ? "s-end s-neg" : "s-end"}>{n(planned - used)}</Text>;
            }} />
          <Hand x={pad + (w - 2 * pad) * (narrow ? 0.7 : 0.73)} y={y + 34 + 2 * row + 20} after={0.1} from="s-from-far" brief />
        </Frame>
      );
    },
  },
];

/* Kendim kurarım */
const blank: Scene[] = [
  {
    id: "start", name: ["Buradan başla", "Start here"], caption: ["Bas, dene, değiştir.", "Open it, try it, change it."], seconds: 4.8,
    draw: (sheet) => {
      const { t, narrow, w, pad } = sheet;
      const items: [Pair, Pair][] = [[["İlk notum", "My first note"], ["bir şey yaz", "write something"]], [["Yapılacaklar", "To-dos"], ["işlerini topla", "gather your tasks"]], [["Bir günüm", "A day of mine"], ["güne birkaç satır yaz", "write a few lines about a day"]], [["Küçük bütçe", "Small budget"], ["harcadığını hesapla", "work out what you spent"]], [["Hafta sonu fikirleri", "Weekend ideas"], ["aklındakini çiz", "sketch what's on your mind"]], [["Başkentler", "Capitals"], ["notunu kartla çalış", "study a note with cards"]]];
      const intro = wrap(t(["Altı küçük örnek. Merak ettiğine bas, içini değiştir.", "Six small examples. Open the one you're curious about and change it."]), 13.5, w - 2 * pad);
      const y = titleY(sheet) + 14 + intro.length * 19;
      const row = narrow ? 40 : 46;
      return (
        <Frame sheet={sheet} open="start">
          <Swap after={1.7} first={
            <>
              <Title sheet={sheet}>{t(pageName("blank", "start"))}</Title>
              {intro.map((line, i) => <Text key={i} x={pad} y={titleY(sheet) + 24 + i * 19} kind="s-small s-2">{line}</Text>)}
              <Move move="press" after={1.5}><rect className="s-field" x={pad - 6} y={y + row + 2} width={w - 2 * pad + 12} height={row - 4} rx="4" /></Move>
              {items.map(([name, about], i) => (
                <Move key={i} move="pop" after={0.1 + i * 0.1}>
                  <Tick x={pad} y={y + i * row + row / 2 - 9} />
                  <Text x={pad + 30} y={y + i * row + row / 2 + 5} kind="s-bold s-link">{t(name)}</Text>
                  {!narrow && <Text x={pad + 230} y={y + i * row + row / 2 + 5} kind="s-small">{t(about)}</Text>}
                  <Icon x={w - pad - 20} y={y + i * row + row / 2 - 9} name="right" />
                  <path className="s-line" d={`M${pad} ${y + (i + 1) * row - 0.5}h${w - 2 * pad}`} />
                </Move>
              ))}
              <Hand x={pad + 90} y={y + row * 1.5} after={0.9} from="s-from-far" brief />
            </>
          } then={
            <Board sheet={sheet} title={["Yapılacaklar", "To-dos"]} columns={[
              [{ name: ["Kitabı geri ver", "Return the book"], note: "", day: 16 }],
              [{ name: ["Kargoyu teslim al", "Pick up the parcel"], note: "", day: 14 }],
              [{ name: ["Bu kartı Bitti'ye sürükle", "Drag this card to Done"], note: "", day: 14, from: "s-from-l2", after: 2.4 }],
            ]} />
          } />
        </Frame>
      );
    },
  },
];

export const SCENES: Record<Area, Scene[]> = { work, learn, teach, personal, blank };

/** Bir sahnenin çizimi: geniş ve dar hâli birlikte durur, hangisinin görüneceğini kutunun eni seçer. Durum tutmaz. */
export const SceneArt = ({ area, scene, language, mode }: { area: Area; scene: Scene; language: SceneLanguage; mode?: Sheet["mode"] }) => (
  <>
    {scene.draw(sheetOf(area, language, false, mode))}
    {scene.draw(sheetOf(area, language, true, mode))}
  </>
);
