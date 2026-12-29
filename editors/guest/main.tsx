/**
 * The guests' page, built on its own by vite.guest.config.mjs and served as
 * subgraphs/calendar-api/guests/page.ts says. Nothing in the app may import
 * it, and it imports nothing of Connect or Renown: the build checks that.
 */
import "./guest.css";
import { createRoot } from "react-dom/client";
import { isPageHidden } from "../calendar/lib/page.js";
import { GuestPage } from "./GuestPage.js";
import { clock } from "./lib/clock.js";
import { GuestApi } from "./lib/guest-api.js";
import { keepFor } from "./lib/keep.js";
import { Visit } from "./lib/visit.js";

const dark = matchMedia("(prefers-color-scheme: dark)");
const paint = () =>
  document.documentElement.classList.toggle("dark", dark.matches);
dark.addEventListener("change", paint);
paint();

// Browsers don't send what stands after the "#", so only this page has it.
const link = location.hash.slice(1);
const keep = keepFor(link);
const after = clock();
const visit = new Visit({
  api: new GuestApi(location.pathname.replace(/\/+$/, "")),
  link,
  keep,
  after,
  isHidden: isPageHidden,
});
void visit.refresh();

const lookAgain = () => {
  if (!isPageHidden()) void visit.refresh();
};
document.addEventListener("visibilitychange", lookAgain);
window.addEventListener("online", lookAgain);
// Both before LiveKit loads, which listens to them too and hangs up.
window.addEventListener("beforeunload", () => visit.unloading());
window.addEventListener("pagehide", () => visit.closing());
// A page that the browser kept has said goodbye already.
window.addEventListener("pageshow", (event) => {
  if (event.persisted) location.reload();
});
// Another link pasted into the same tab.
window.addEventListener("hashchange", () => location.reload());

// Without a "?", where a mail program notes who opened it.
const url = `${location.origin}${location.pathname}#${link}`;

createRoot(document.getElementById("root")!).render(
  <GuestPage visit={visit} keep={keep} url={url} after={after} />,
);
