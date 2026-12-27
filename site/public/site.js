// Tarayıcının dili Türkçeyse Türkçe bağlantısını öne çıkarır; kimseyi yönlendirmez, bir şey saklamaz.
if (/^tr\b/i.test(navigator.language)) document.querySelector(".langs a[hreflang=tr]")?.classList.add("yours");

// Mac mi, Windows mu: önce adresteki #mac ya da #windows, yoksa ziyaretçinin bilgisayarı. Elle seçilen hep kazanır ve adrese yazılır.
const pick = (id) => { const r = document.getElementById(id); if (r?.name !== "os" || r.checked) return; r.checked = true; r.dispatchEvent(new Event("change")); };
const asked = () => { if (/^#(mac|windows)$/.test(location.hash)) { pick(location.hash.slice(1)); return true; } };
if (!asked() && document.documentElement.dataset.os === "win") pick("windows");
addEventListener("hashchange", asked);
for (const r of document.querySelectorAll('input[name="os"]')) r.addEventListener("change", (e) => { if (e.isTrusted) history.replaceState(history.state, "", `#${r.id}`); });

// İndirme başlayınca açma adımlarını gösterir. Telefonda dosya işe yaramaz: bağlantıyı bilgisayara gönderir.
const phone = /Android|iPhone|iPad|iPod/.test(navigator.userAgent) || (/Mac/.test(navigator.userAgent) && navigator.maxTouchPoints > 1);
for (const a of document.querySelectorAll("a.get-app")) {
  const win = !!a.closest(".for-win");
  if (!phone) {
    a.addEventListener("click", () => {
      const steps = document.querySelector(`.get .for-${win ? "win" : "mac"} .after-download`), calm = matchMedia("(prefers-reduced-motion: reduce)").matches;
      if (!steps) return; // Rehberde adımlar zaten bağlantının yanında.
      pick(win ? "windows" : "mac"); steps.classList.add("started");
      // Dosya indirilmeye başlasın, sonra adımlara geçilsin.
      setTimeout(() => { steps.scrollIntoView({ behavior: calm ? "auto" : "smooth", block: "start" }); steps.querySelector("h3").focus({ preventScroll: true }); }, 350);
    });
    continue;
  }
  const b = document.createElement("button"), note = document.createElement("span"), url = document.querySelector("link[rel=canonical]").href + (win ? "#windows" : "");
  b.type = "button"; b.className = a.className; b.textContent = a.dataset.phone; note.setAttribute("role", "status"); note.className = "sent quiet";
  b.addEventListener("click", async () => {
    try { if (navigator.share) return await navigator.share({ title: "Mindfern", url }); await navigator.clipboard.writeText(url); note.textContent = a.dataset.copied; }
    catch (e) { if (e.name !== "AbortError") note.textContent = url; }
  });
  a.replaceWith(b); b.parentElement.after(note);
}

// Tanıtım filmi: bağlantı düğmeye döner. Basılınca video o an kurulur ve sesli oynar; önceden hiç video inmez. Betik yoksa bağlantı filmi açar.
{
  const a = document.querySelector(".movie .play");
  if (a) {
    const b = document.createElement("button"); b.type = "button"; b.className = a.className; b.append(...a.childNodes);
    b.addEventListener("click", () => {
      const v = document.createElement("video"), tall = matchMedia(b.querySelector("source").media).matches;
      v.controls = v.playsInline = true; [v.width, v.height] = tall ? [1080, 1920] : [1920, 1080]; v.classList.toggle("tall", tall);
      v.setAttribute("aria-label", a.dataset.name); v.poster = b.querySelector("img").currentSrc; v.src = tall ? a.dataset.tall : a.getAttribute("href");
      b.replaceWith(v); v.focus({ preventScroll: true }); v.play().catch(() => {}); // Tarayıcı izin vermezse kendi oynat düğmesi görünür.
    });
    a.replaceWith(b);
  }
}

// Başa dönme düğmesi: iki yaprağı ok ucu olan bir filiz; sayfada indikçe halka dolar, filiz büyüyüp yapraklanır.
{
  const b = document.createElement("button"), root = document.documentElement, tr = root.lang === "tr", foot = document.querySelector("body > footer"); let waiting = false;
  b.type = "button"; b.className = "up"; b.title = tr ? "Başa dön" : "Back to top"; b.setAttribute("aria-label", b.title);
  b.innerHTML = '<svg viewBox="0 0 64 64" aria-hidden="true"><circle class="track" cx="32" cy="32" r="29"/><circle class="ring" cx="32" cy="32" r="29" pathLength="1" transform="rotate(90 32 32)"/><g class="grow"><g class="sprout"><path class="stem" d="M32 50C31 41 33 32 32 19"/><g class="low"><path class="leaf" d="M32 46C29 40.500 24 39.500 18 41C20.500 46 26 48 32 46Z"/><path class="leaf near" d="M32 46C35 40.500 40 39.500 46 41C43.500 46 38 48 32 46Z"/></g><g class="mid"><path class="leaf" d="M32 38C28 31 22 29.500 14.500 31C18 37 25 40 32 38Z"/><path class="leaf near" d="M32 38C36 31 42 29.500 49.500 31C46 37 39 40 32 38Z"/></g><g class="tip"><path class="leaf" d="M32 11C23 12 17 18 16.500 27.500C26 27 31.500 21 32 11Z"/><path class="leaf near" d="M32 11C41 12 47 18 47.500 27.500C38 27 32.500 21 32 11Z"/></g><g class="ripe"><circle cx="14.500" cy="31" r="2.400"/><circle cx="49.500" cy="31" r="2.400"/><circle cx="18" cy="41" r="2.400"/><circle cx="46" cy="41" r="2.400"/></g></g></g></svg>';
  const look = () => {
    waiting = false; const far = root.scrollHeight - innerHeight, shown = scrollY > innerHeight * .8;
    b.classList.toggle("shown", shown); if (!shown) b.classList.remove("go");
    b.style.setProperty("--at", far > 0 ? Math.min(1, scrollY / far).toFixed(3) : 0);
    // Sayfa altındaki bağlantıların üstüne gelmesin: o bölüm görününce düğme kenarına oturur.
    b.style.setProperty("--lift", `${Math.max(0, Math.round(innerHeight - foot.getBoundingClientRect().top))}px`);
  };
  const soon = () => { if (!waiting) { waiting = true; requestAnimationFrame(look); } };
  b.addEventListener("click", (e) => {
    b.classList.add("go"); scrollTo({ top: 0, behavior: matchMedia("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth" });
    if (!e.detail) document.querySelector(".brand")?.focus({ preventScroll: true }); // Klavyeyle basılınca odak da başa gelir.
  });
  // Kayarken kullanıcı durdurursa filiz de yerine döner.
  for (const stop of ["wheel", "touchstart"]) addEventListener(stop, () => b.classList.remove("go"), { passive: true });
  addEventListener("scroll", soon, { passive: true }); addEventListener("resize", soon);
  document.body.append(b); look();
}
