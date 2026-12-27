import { googleDoor } from "../../server/src/door";
import { Account, Depot, Notebook, serve, type Env } from "../../server/src/index";
import { ALLOWED, CLIENT, fakeGoogle, PEOPLE } from "./google";

/* Gerçek girişin sahte Google ile tarayıcıda denenmesi: gerçek kapı, gerçek Durable Object. Yalnız bu bilgisayarda. */

export { Account, Depot, Notebook };
const google = fakeGoogle("/sahte-google");
const server = serve(googleDoor(google.provider));

export default {
  async fetch(request: Request, env: Env): Promise<Response> {
    const { hostname, pathname, searchParams, origin } = new URL(request.url);
    if (hostname !== "127.0.0.1") return new Response(null, { status: 403 });
    if (pathname === "/sahte-google") {
      const who = searchParams.get("kim") as keyof typeof PEOPLE | null;
      if (who) return Response.redirect(new URL(google.choose(searchParams, PEOPLE[who]), origin).href, 302);
      const links = Object.keys(PEOPLE).map((name) => `<p><a id="${name}" href="?${new URLSearchParams([...searchParams, ["kim", name]]).toString().replaceAll("&", "&amp;")}">${name}</a></p>`);
      return new Response(`<!doctype html><title>Sahte Google</title>${links.join("")}`, { headers: { "content-type": "text/html" } });
    }
    return server.fetch(request, { ...env, GOOGLE_CLIENT_ID: CLIENT.id, GOOGLE_CLIENT_SECRET: CLIENT.secret, ALLOWED_EMAILS: ALLOWED });
  },
};
