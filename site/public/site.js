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
  // İlk ekrandaki düğme telefonda indirme bölümüne götürür: tarayıcı sürümü ve bağlantıyı gönderme oradadır.
  if (a.dataset.phoneTo) { a.href = a.dataset.phoneTo; continue; }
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

// Başa dönme düğmesi; çizimi maskotlarınkiyle aynı dosyadan gelir.
import("/yukari.js");
