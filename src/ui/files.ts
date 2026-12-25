/** Dosya ya da klasör seçme penceresini açar; vazgeçilirse boş döner. */
export function chooseFiles(accept: string, multiple = true, folder = false): Promise<File[]> {
  return new Promise((done) => {
    const input = Object.assign(document.createElement("input"), { type: "file", accept, multiple, webkitdirectory: folder, hidden: true });
    const finish = () => {
      input.remove();
      done([...(input.files ?? [])]);
    };
    input.addEventListener("change", finish);
    input.addEventListener("cancel", finish);
    document.body.append(input);
    input.click();
  });
}
