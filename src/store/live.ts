import type { Outbox } from "./outbox";
import { waitFor } from "./sync";

const ASK = 30_000;
const PATIENCE = 10_000;
/**
 * Art arda bu kadar bağlanamayınca sunucuya olağan yoldan sorulur: oturum kapanmış olabilir ya da ağ yalnız bu tür bağlantıyı
 * engelliyordur (tarayıcı nedenini söylemez). Yanıt gelmezse bağlantı yok denir, gelirse değişiklikler sorarak alınır.
 */
const AWAY = 2;
const DOUBT = 3;
const RETRY = { first: 1000, most: 60_000 };

/** Başka sekmelerdeki değişikliklerin haberini getiren bağlantı. Koparsa kendiliğinden yeniden kurulur. */
export function listen(address: string, outbox: Outbox, check: () => Promise<unknown>) {
  let failures = 0;
  let socket: WebSocket | undefined;
  let again: ReturnType<typeof setTimeout> | undefined;

  const over = () => outbox.state === "gone" || outbox.state === "signedOut";

  const connect = () => {
    clearTimeout(again);
    const here = (socket = new WebSocket(address));
    let asking: ReturnType<typeof setInterval> | undefined;
    let waiting: ReturnType<typeof setTimeout> | undefined;
    const closed = () => {
      clearInterval(asking);
      clearTimeout(waiting);
      if (socket !== here) return;
      socket = undefined;
      if (failures >= AWAY && !outbox.limit && (failures === AWAY || document.visibilityState !== "hidden"))
        void check().then(
          () => failures > 0 && !over() && outbox.wake(Number.POSITIVE_INFINITY),
          () => failures >= AWAY && outbox.leaveLine(Date.now()),
        );
      // Hak dolduysa her deneme aynı yanıtı alırdı.
      const { limit } = outbox;
      if (!over()) again = setTimeout(connect, limit && failures > DOUBT ? waitFor(limit, Date.now()) : Math.min(RETRY.most, RETRY.first * 2 ** failures++));
    };
    here.onopen = () => {
      // Kopan bağlantı her zaman haber vermez; ara sıra sorulur. Sunucu bunu uyanmadan yanıtlar.
      asking = setInterval(() => {
        here.send("?");
        clearTimeout(waiting);
        waiting = setTimeout(() => (here.close(), closed()), PATIENCE);
      }, ASK);
    };
    let first = true;
    here.onmessage = ({ data }) => {
      clearTimeout(waiting);
      if (data === "!") return;
      const news = JSON.parse(data as string);
      failures = 0;
      if (first) outbox.wake(news.rev);
      else outbox.hear(news);
      first = false;
    };
    here.onclose = closed;
  };
  /** Bağlantı gelince ya da sekmeye dönülünce beklemeden yeniden dener. */
  const hurry = () => {
    if (document.visibilityState === "hidden" || over()) return;
    failures = 0;
    if (!socket) connect();
    if (["waiting", "losing", "filesWaiting"].includes(outbox.state)) outbox.retry();
  };
  addEventListener("online", () => {
    // Ağ değişince eski bağlantı ayakta görünüp ses vermeyebilir; yenisi kurulunca kaçırılanlar da istenir.
    const old = socket;
    socket = undefined;
    old?.close();
    hurry();
  });
  document.addEventListener("visibilitychange", hurry);
  connect();
}
