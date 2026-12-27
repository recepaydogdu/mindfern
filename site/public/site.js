// Tarayıcının dili Türkçeyse Türkçe bağlantısını öne çıkarır; kimseyi yönlendirmez, bir şey saklamaz.
if (/^tr\b/i.test(navigator.language)) document.querySelector(".langs a[hreflang=tr]")?.classList.add("yours");

// İndirme başlayınca açma adımlarını gösterir. Telefonda dosya işe yaramaz: bağlantıyı Mac'e gönderir.
const phone = /Android|iPhone|iPad|iPod/.test(navigator.userAgent) || (/Mac/.test(navigator.userAgent) && navigator.maxTouchPoints > 1);
for (const a of document.querySelectorAll("a.get-app")) {
  if (!phone) {
    a.addEventListener("click", () => {
      const steps = document.querySelector(".after-download"), calm = matchMedia("(prefers-reduced-motion: reduce)").matches;
      steps.classList.add("started");
      // Dosya indirilmeye başlasın, sonra adımlara geçilsin.
      setTimeout(() => { steps.scrollIntoView({ behavior: calm ? "auto" : "smooth", block: "start" }); steps.querySelector("h3").focus({ preventScroll: true }); }, 350);
    });
    continue;
  }
  const b = document.createElement("button"), note = document.createElement("span"), url = document.querySelector("link[rel=canonical]").href;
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
