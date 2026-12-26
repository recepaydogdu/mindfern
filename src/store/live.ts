import type { Outbox } from "./outbox";

const ASK = 30_000;
const PATIENCE = 10_000;
const RETRY = { first: 1000, most: 60_000 };

/** Başka sekmelerdeki değişikliklerin haberini getiren bağlantı. Koparsa kendiliğinden yeniden kurulur. */
export function listen(address: string, outbox: Outbox) {
  let failures = 0;
  let socket: WebSocket | undefined;
  let again: ReturnType<typeof setTimeout> | undefined;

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
      if (outbox.state !== "gone") again = setTimeout(connect, Math.min(RETRY.most, RETRY.first * 2 ** failures++));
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
    if (document.visibilityState === "hidden" || outbox.state === "gone") return;
    failures = 0;
    if (!socket) connect();
    if (outbox.state === "waiting" || outbox.state === "losing") outbox.retry();
  };
  addEventListener("online", hurry);
  document.addEventListener("visibilitychange", hurry);
  connect();
}
