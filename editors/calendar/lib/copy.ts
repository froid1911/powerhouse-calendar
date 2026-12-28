/**
 * Puts a text on the clipboard that may still have to come from the server.
 * Safari takes it only as a promise, given while the reader presses.
 */
export async function copyText(text: string | Promise<string>): Promise<void> {
  if (typeof text !== "string" && typeof ClipboardItem === "function") {
    const blob = text.then(
      (plain) => new Blob([plain], { type: "text/plain" }),
    );
    blob.catch(() => undefined);
    try {
      await navigator.clipboard.write([
        new ClipboardItem({ "text/plain": blob }),
      ]);
      return;
    } catch {
      // Older browsers take no promise.
    }
  }
  await navigator.clipboard.writeText(await text);
}
