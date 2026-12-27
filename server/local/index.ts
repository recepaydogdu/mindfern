import type { Door } from "../src/door";
import { Account, Depot, Notebook, serve } from "../src/index";

/*
 * Yalnız bu bilgisayarda deneme: girişsiz, tek kişilik defter (`npm run web`). Canlı sunucu `server/src/index.ts`ten
 * derlenir ve bu dosyayı içermez; `tests/door.test.ts` bunu denetler. Yanlışlıkla yüklense de başka adrese yanıt vermez.
 */
const local: Door = {
  who: async (request) => (new URL(request.url).hostname === "127.0.0.1" ? { owner: "yerel", email: null, session: "yerel", until: Number.MAX_SAFE_INTEGER } : null),
  app: async () => null,
  closed: async () => null,
  answer: async () => new Response(null, { status: 404 }),
};

export { Account, Depot, Notebook };
export default serve(local);
