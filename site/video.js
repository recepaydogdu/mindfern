// Videolar parça parça istenince (Range) 206 verir. Sabit dosya sunucusu hep 200 verdiği için iPhone'daki Safari videoyu açmayabilir.
// Yalnız wrangler.jsonc'deki .mp4 yollarında çalışır; bir şey saklamaz, dışarıya istek atmaz.
export default {
  async fetch(request, env) {
    const range = /^bytes=(\d*)-(\d*)$/.exec(request.headers.get("range")?.trim() ?? ""), plain = new Request(request); plain.headers.delete("range");
    const file = await env.ASSETS.fetch(plain), type = file.headers.get("content-type") ?? "";
    if (!type.startsWith("video/")) return file;
    const headers = new Headers(file.headers), since = request.headers.get("if-range"); headers.set("accept-ranges", "bytes");
    const whole = request.method !== "GET" || file.status !== 200 || !range || !(range[1] || range[2]) || (since && since !== file.headers.get("etag"));
    if (whole) return new Response(file.body, { status: file.status, headers });
    // En büyük video (tanıtım filmi) 3,2 MB: bütünü belleğe almak sorun değil.
    const all = await file.arrayBuffer(), size = all.byteLength, from = range[1] ? +range[1] : Math.max(0, size - +range[2]), to = Math.min(size - 1, range[1] && range[2] ? +range[2] : size - 1);
    headers.delete("content-length");
    if (from > to) { headers.set("content-range", `bytes */${size}`); return new Response(null, { status: 416, headers }); }
    headers.set("content-range", `bytes ${from}-${to}/${size}`);
    return new Response(all.slice(from, to + 1), { status: 206, headers });
  },
};
