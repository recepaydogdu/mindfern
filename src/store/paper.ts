/** Sayfayı görünmeyen bir çerçevede açıp yazdırma penceresini gösterir. */
export function printInFrame(html: string): Promise<null> {
  const frame = document.createElement("iframe");
  frame.style.cssText = "position:fixed;inset-inline-start:-9999px;width:210mm;height:297mm;border:0";
  frame.setAttribute("aria-hidden", "true");
  // Yazdırılan sayfada kod çalışmaz.
  frame.setAttribute("sandbox", "allow-same-origin allow-modals");
  frame.srcdoc = html;
  return new Promise((done, reject) => {
    frame.onload = () => {
      const paper = frame.contentWindow!;
      paper.addEventListener("afterprint", () => setTimeout(() => frame.remove(), 1000));
      try {
        paper.focus();
        paper.print();
        done(null);
      } catch (error) {
        frame.remove();
        reject(error);
      }
    };
    document.body.append(frame);
  });
}
