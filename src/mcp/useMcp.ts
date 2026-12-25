import { useCallback, useEffect, useMemo, useRef, useSyncExternalStore } from "react";
import type { ToastMessage } from "../ui/Toast";
import type { system } from "../shell/system";
import { ASSISTANT, levelsOf, readAccess } from "./access";
import { Gate } from "./gate";
import type { Tools } from "./tool";
import { INSTRUCTIONS, TOOLS } from "./tools";

/** Bildirime basılınca sayfa değişmez; pencere öne gelir ve onay kartı görünür. */
export const ASK_NOTICE = "@mcp";
const LIST = TOOLS.map(({ name, description, input, group }) => ({
  name,
  description,
  inputSchema: input,
  group,
  annotations: { readOnlyHint: group === "read", destructiveHint: group === "erase" || group === "trash" },
}));

interface Setup extends Tools {
  mcp: (typeof system)["mcp"];
  notices: Pick<(typeof system)["notices"], "show">;
  say: (toast: ToastMessage) => void;
}

/** Bağlı uygulamaların isteklerini karşılar; izinleri bağlantı sürecinin okuyacağı yere yazar. */
export function useMcp(setup: Setup): Gate {
  const { space, mcp } = setup;
  const latest = useRef(setup);
  latest.current = setup;
  const gate = useMemo(() => new Gate(TOOLS, () => latest.current), []);
  useSyncExternalStore(gate.subscribe, () => gate.version, () => gate.version);

  gate.onAsk = ({ client, about }) => {
    if (document.hasFocus()) return;
    const { notices, t } = latest.current;
    // İzin verilmemişse kart, pencereye dönülünce görülür.
    notices.show({ id: `${ASK_NOTICE}|${Date.now()}`, at: null, title: t("mcp.asks", { app: client }), body: about.title, kind: "digest" }).catch((error) => console.error("Onay bildirimi gönderilemedi", error));
  };
  gate.onWork = ({ id, app, client, about, undo }) => {
    // Asistanın yaptıkları sohbette yazar.
    if (app === ASSISTANT) return;
    const { say, t } = latest.current;
    say({
      text: `${client}: ${about.title}`,
      action: undo && { label: t("action.undo"), run: () => void gate.undo(id).then((done) => done || latest.current.say({ text: t("mcp.stuck") })) },
    });
  };

  const access = space.setting("access");
  const list = useMemo(() => {
    const now = readAccess(space);
    return { on: now.on, instructions: INSTRUCTIONS, tools: LIST, all: now.all, apps: Object.fromEntries(Object.keys(now.apps).filter((id) => id !== ASSISTANT).map((id) => [id, levelsOf(now, id)])) };
  }, [space, access]);
  const published = useRef("");
  useEffect(() => {
    // Yalnız son bağlanma zamanı değiştiyse dosyaya dokunulmaz.
    const text = JSON.stringify(list);
    if (text === published.current) return;
    published.current = text;
    mcp.publish(list).catch((error) => {
      published.current = "";
      console.error("İzinler yazılamadı", error);
    });
  }, [mcp, list]);

  const take = useCallback(() => {
    void mcp.calls().then(
      (calls) => {
        for (const call of calls)
          void gate
            .handle(call)
            .then((answer) => mcp.answer(call.id, answer))
            .catch((error) => console.error("İstek yanıtlanamadı", error));
      },
      (error) => console.error("İstekler alınamadı", error),
    );
  }, [mcp, gate]);
  useEffect(() => {
    const listening = mcp.onCall(take);
    // Uygulamayı açan istek, dinlemeye başlamadan önce gelmiş olabilir.
    void listening.then(take);
    return () => void listening.then((stop) => stop());
  }, [mcp, take]);
  return gate;
}
