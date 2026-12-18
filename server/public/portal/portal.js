// Read-only web page for a firm's clients. Plain JS, no build step.
// Every value from the API is inserted with textContent, never as HTML.
import { evidenceWarnings } from "./evidence.js";
import { currentStage, localDay, progressText, stageProgress } from "./stage-progress.js";

const main = document.getElementById("main");
const signOutButton = document.getElementById("signout");
const viewer = document.getElementById("viewer");

let accessToken = null; // kept in memory only; the refresh token is an httpOnly cookie
let currentUser = null;
const photoUrls = []; // blob: URLs to release when the view changes

// ---- tiny DOM helper ---------------------------------------------------------------
function el(tag, attrs = {}, ...children) {
  const node = document.createElement(tag);
  for (const [key, value] of Object.entries(attrs)) {
    if (value === undefined || value === null || value === false) continue;
    if (key.startsWith("on")) node.addEventListener(key.slice(2), value);
    else if (key === "class") node.className = value;
    else node.setAttribute(key, value === true ? "" : value);
  }
  node.append(...nodesOf(children));
  return node;
}

// Flattens nested arrays of children and drops null/undefined/false, so screens can
// be written as plain expressions (conditionals and maps).
function nodesOf(children) {
  return children
    .flat(Infinity)
    .filter((child) => child !== null && child !== undefined && child !== false)
    .map((child) => (child instanceof Node ? child : document.createTextNode(String(child))));
}

function show(...nodes) {
  for (const url of photoUrls.splice(0)) URL.revokeObjectURL(url);
  main.replaceChildren(...nodesOf(nodes));
  window.scrollTo(0, 0);
}

const dateTime = (iso) =>
  new Date(iso).toLocaleString([], { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" });
const longDay = (ymd) =>
  new Date(`${ymd}T12:00:00Z`).toLocaleDateString([], { weekday: "short", day: "numeric", month: "short", year: "numeric", timeZone: "UTC" });

// ---- API ---------------------------------------------------------------------------
class ApiError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

async function rawFetch(path, { method = "GET", body } = {}) {
  const headers = {};
  if (accessToken) headers.Authorization = `Bearer ${accessToken}`;
  if (body !== undefined) headers["Content-Type"] = "application/json";
  return fetch(`/api${path}`, {
    method,
    headers,
    body: body === undefined ? undefined : JSON.stringify(body),
    credentials: "same-origin",
  });
}

async function refresh() {
  const res = await fetch("/api/auth/web/refresh", { method: "POST", credentials: "same-origin" });
  if (!res.ok) return false;
  const data = await res.json();
  accessToken = data.accessToken;
  currentUser = data.user;
  return true;
}

// Calls the API; on an expired access token, refreshes once and retries.
async function api(path, options = {}, as = "json") {
  let res = await rawFetch(path, options);
  if (res.status === 401 && accessToken && (await refresh())) res = await rawFetch(path, options);
  if (res.status === 401 && !path.startsWith("/invites")) {
    accessToken = null;
    showLogin("Your session ended. Sign in again.");
    throw new ApiError(401, "Not signed in");
  }
  if (!res.ok) {
    const data = await res.json().catch(() => ({}));
    throw new ApiError(res.status, data.error ?? `Something went wrong (${res.status})`);
  }
  if (res.status === 204) return null;
  return as === "blob" ? res.blob() : res.json();
}

// A JSON POST to an auth endpoint, before there is a session. Errors keep the server's message.
async function authPost(path, body) {
  const res = await fetch(`/api${path}`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    credentials: "same-origin",
    body: JSON.stringify(body),
  });
  if (res.status === 204) return null;
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new ApiError(res.status, data.error ?? `Something went wrong (${res.status})`);
  return data;
}

function signedIn(data) {
  accessToken = data.accessToken;
  currentUser = data.user;
  signOutButton.hidden = false;
}

// ---- forms -------------------------------------------------------------------------
function errorBox() {
  return el("p", { class: "error", hidden: true, role: "alert" });
}

function setError(box, message) {
  box.textContent = message;
  box.hidden = !message;
}

// Wraps a submit handler: disables the button and shows any error.
function onSubmit(form, box, handler) {
  form.addEventListener("submit", async (event) => {
    event.preventDefault();
    const button = form.querySelector("button[type=submit]");
    button.disabled = true;
    setError(box, "");
    try {
      await handler(new FormData(form));
    } catch (err) {
      if (!(err instanceof ApiError && err.status === 401 && !form.isConnected)) setError(box, err.message);
    } finally {
      button.disabled = false;
    }
  });
}

function field(label, name, type = "text", extra = {}) {
  return el("label", {}, label, el("input", { name, type, required: true, ...extra }));
}

// ---- screens -----------------------------------------------------------------------
function showLogin(message, notice) {
  signOutButton.hidden = true;
  const box = errorBox();
  const form = el(
    "form",
    {},
    field("Email", "email", "email", { autocomplete: "email" }),
    field("Password", "password", "password", { autocomplete: "current-password" }),
    el("button", { type: "submit", class: "primary" }, "Sign in"),
  );
  onSubmit(form, box, async (data) => {
    const body = await authPost("/auth/web/login", { email: data.get("email"), password: data.get("password") });
    if (body.challenge) return showCode(body.challenge, showProjects);
    signedIn(body);
    await showProjects();
  });
  const forgot = el("button", { type: "button", class: "link" }, "Forgot password?");
  forgot.addEventListener("click", showForgot);
  show(
    el("h1", {}, "Sign in"),
    el("p", { class: "muted" }, "Follow your building's progress: photos, notes and where each was logged."),
    message ? el("p", { class: "error" }, message) : null,
    notice ? el("p", { class: "notice" }, notice) : null,
    box,
    form,
    el("p", {}, forgot),
  );
}

const CODE_TEXT = {
  VERIFY_EMAIL: ["Confirm your email", "to confirm it's your address"],
  LOGIN: ["Enter your sign-in code", "to finish signing in"],
};

const codeField = () =>
  field("6-digit code", "code", "text", {
    inputmode: "numeric",
    autocomplete: "one-time-code",
    pattern: "[0-9]{6}",
    maxlength: 6,
    class: "code",
  });

// The code emailed after signing in or accepting an invite. `then` runs once signed in.
function showCode(challenge, then) {
  signOutButton.hidden = true;
  let id = challenge.id;
  const [title, why] = CODE_TEXT[challenge.purpose] ?? CODE_TEXT.LOGIN;
  const box = errorBox();
  const note = el("p", { class: "notice", hidden: true });
  const form = el("form", {}, codeField(), el("button", { type: "submit", class: "primary" }, "Continue"));
  onSubmit(form, box, async (data) => {
    const body = await authPost("/auth/web/challenge/verify", { challengeId: id, code: String(data.get("code")).trim() });
    signedIn(body);
    await then();
  });
  const resend = el("button", { type: "button", class: "link" }, "Send a new code");
  resend.addEventListener("click", async () => {
    setError(box, "");
    try {
      const { challenge: next } = await authPost("/auth/challenge/resend", { challengeId: id });
      id = next.id;
      note.textContent = `New code sent to ${next.email}. Only the newest code works.`;
      note.hidden = false;
    } catch (err) {
      setError(box, err.message);
    }
  });
  show(
    el("h1", {}, title),
    el("p", { class: "muted" }, `We sent a 6-digit code to ${challenge.email}. Enter it ${why}. It expires in 15 minutes. Can't find it? Check spam.`),
    box,
    note,
    form,
    el("p", {}, resend),
  );
  form.querySelector("input").focus();
}

// Forgot password: the email, then the emailed code with a new password.
function showForgot() {
  signOutButton.hidden = true;
  const box = errorBox();
  const form = el(
    "form",
    {},
    field("Email", "email", "email", { autocomplete: "email" }),
    el("button", { type: "submit", class: "primary" }, "Email me a code"),
  );
  onSubmit(form, box, async (data) => {
    const { challenge } = await authPost("/auth/password/forgot", { email: data.get("email") });
    const box2 = errorBox();
    const form2 = el(
      "form",
      {},
      codeField(),
      el(
        "label",
        {},
        "New password (at least 8 characters)",
        el("input", { name: "password", type: "password", required: true, minlength: 8, autocomplete: "new-password" }),
      ),
      el("button", { type: "submit", class: "primary" }, "Set new password"),
    );
    onSubmit(form2, box2, async (d) => {
      await authPost("/auth/password/reset", {
        challengeId: challenge.id,
        code: String(d.get("code")).trim(),
        password: d.get("password"),
      });
      showLogin(null, "Password changed. You were signed out everywhere; sign in with the new password.");
    });
    show(
      el("h1", {}, "Reset your password"),
      el("p", { class: "muted" }, `If ${challenge.email} has a Site Log account, a code is on its way. It expires in 15 minutes.`),
      box2,
      form2,
    );
  });
  const back = el("button", { type: "button", class: "link" }, "Back to sign in");
  back.addEventListener("click", () => showLogin());
  show(
    el("h1", {}, "Reset your password"),
    el("p", { class: "muted" }, "Enter the email you use for Site Log. If it has an account, we'll email it a 6-digit code."),
    box,
    form,
    el("p", {}, back),
  );
}

async function showInvite(token) {
  let invite;
  try {
    ({ invite } = await api(`/invites/${encodeURIComponent(token)}`));
  } catch (err) {
    show(el("h1", {}, "Invite link"), el("p", { class: "error" }, err.message));
    return;
  }

  let existingAccount = false;
  const box = errorBox();
  const nameField = field("Your name", "name", "text", { autocomplete: "name" });
  const passwordInput = el("input", { name: "password", type: "password", required: true, minlength: 8, autocomplete: "new-password" });
  const passwordLabel = el("label", {}, el("span", {}, "Choose a password (at least 8 characters)"), passwordInput);
  const submit = el("button", { type: "submit", class: "primary" }, "Create account and view project");
  const toggle = el("button", { type: "button", class: "link" }, "I already have a Site Log account");
  toggle.addEventListener("click", () => {
    existingAccount = !existingAccount;
    nameField.hidden = existingAccount;
    nameField.querySelector("input").required = !existingAccount;
    passwordLabel.firstChild.textContent = existingAccount ? "Password" : "Choose a password (at least 8 characters)";
    passwordInput.minLength = existingAccount ? 0 : 8;
    passwordInput.autocomplete = existingAccount ? "current-password" : "new-password";
    submit.textContent = existingAccount ? "Sign in and view project" : "Create account and view project";
    toggle.textContent = existingAccount ? "I'm new to Site Log" : "I already have a Site Log account";
  });

  const form = el("form", {}, nameField, field("Email", "email", "email", { autocomplete: "email" }), passwordLabel, submit);
  onSubmit(form, box, async (data) => {
    const body = { email: data.get("email"), password: data.get("password") };
    if (!existingAccount) body.name = data.get("name");
    const result = await api(`/invites/${encodeURIComponent(token)}/accept`, { method: "POST", body });
    // The invite is used now: drop its token from the address bar and history.
    history.replaceState(null, "", location.pathname);
    // A new account confirms its email first (and some accounts need a sign-in code).
    if (result.challenge) return showCode(result.challenge, () => showProject(result.projectId));
    signedIn(result);
    await showProject(result.projectId);
  });

  show(
    el("h1", {}, invite.projectName),
    el("p", { class: "muted" }, `${invite.invitedBy} invited you to follow this project on Site Log. You'll be able to see every entry, photo and change, but not edit anything.`),
    box,
    form,
    el("p", {}, toggle),
  );
}

async function showProjects() {
  const { projects } = await api("/projects");
  if (projects.length === 1) return showProject(projects[0].id);
  show(
    el("h1", {}, "Your projects"),
    projects.length === 0
      ? el("p", { class: "muted" }, "You aren't following any projects yet. Ask the developer for an invite link.")
      : projects.map((p) =>
          el(
            "button",
            { class: "card project-link", onclick: () => showProject(p.id) },
            el("strong", {}, p.name),
            el("div", { class: "muted small" }, p.address || ""),
          ),
        ),
  );
}

async function loadAllEntries(projectId) {
  const entries = [];
  let since = 0;
  for (;;) {
    const page = await api(`/projects/${projectId}/changes?since=${since}&limit=500`);
    entries.push(...page.entries);
    since = page.cursor;
    if (!page.hasMore) return entries;
  }
}

// Clients get a summary email every Monday; this lets them turn it off and on.
function weeklyEmailSetting(projectId, initial) {
  let on = initial;
  const label = el("span");
  const button = el("button", { class: "link small" });
  const render = () => {
    label.textContent = on ? "Weekly summary email: on (Mondays) · " : "Weekly summary email: off · ";
    button.textContent = on ? "Turn off" : "Turn on";
  };
  button.addEventListener("click", async () => {
    button.disabled = true;
    try {
      ({
        membership: { weeklyEmail: on },
      } = await api(`/projects/${projectId}/membership`, { method: "PATCH", body: { weeklyEmail: !on } }));
      render();
    } catch (err) {
      alert(err.message);
    } finally {
      button.disabled = false;
    }
  });
  render();
  return el("p", { class: "muted small" }, label, button);
}

async function showProject(projectId) {
  const [{ project }, entries, { projects }] = await Promise.all([
    api(`/projects/${projectId}`),
    loadAllEntries(projectId),
    api("/projects"),
  ]);

  // Newest site day first; within a day, newest first.
  entries.sort((a, b) => (a.date === b.date ? b.recordedAt.localeCompare(a.recordedAt) : b.date.localeCompare(a.date)));
  const stages = project.stages ?? [];
  const stageNames = new Map(stages.map((s) => [s.id, s.name]));
  const live = entries.filter((e) => !e.deletedAt);
  const ctx = { projectId, site: project.site, stageNames };

  const timeline = el("section");
  let filter = null; // a stage id, or null for every entry
  function renderTimeline() {
    const shown = filter ? entries.filter((e) => e.stageId === filter) : entries;
    const days = new Map();
    for (const entry of shown) {
      if (!days.has(entry.date)) days.set(entry.date, []);
      days.get(entry.date).push(entry);
    }
    timeline.replaceChildren(
      ...nodesOf([
        filter
          ? el(
              "div",
              { class: "filter" },
              `Showing ${stageNames.get(filter)} only · `,
              el("button", { class: "link", onclick: () => setFilter(null) }, "Show all entries"),
            )
          : null,
        shown.length === 0 ? el("p", { class: "muted" }, "No entries yet.") : null,
        [...days].map(([day, dayEntries]) => [el("h2", {}, longDay(day)), dayEntries.map((e) => entryCard(ctx, e))]),
      ]),
    );
  }
  function setFilter(stageId) {
    filter = stageId;
    renderTimeline();
    timeline.scrollIntoView({ behavior: "smooth", block: "start" });
  }
  renderTimeline();

  const team = project.members.filter((m) => m.role !== "CLIENT").map((m) => m.name).join(", ");
  show(
    projects.length > 1 ? el("button", { class: "link", onclick: showProjects }, "‹ All projects") : null,
    el("h1", {}, project.name),
    project.address ? el("p", { class: "muted" }, project.address) : null,
    stages.length ? stagesPanel(projectId, stages, live, setFilter) : null,
    el(
      "p",
      { class: "muted small" },
      project.site
        ? `Site location set. Entries logged more than ${project.site.radiusM} m away are flagged.`
        : "The developer hasn't set the site location yet, so entries aren't checked for distance.",
    ),
    team ? el("p", { class: "muted small" }, `Site team: ${team}`) : null,
    project.role === "CLIENT" ? weeklyEmailSetting(projectId, project.weeklyEmail) : null,
    reportForm(project),
    timeline,
  );
}

// The building stages: how many are signed off, where the current one stands, and
// each sign-off with its photos. Tapping a stage shows only its entries.
function stagesPanel(projectId, stages, entries, setFilter) {
  const today = localDay(new Date());
  const done = stages.filter((s) => s.completedAt).length;
  const current = currentStage(stages, entries);
  const currentProgress = current ? stageProgress(current, entries, today) : null;
  return el(
    "section",
    { class: "card stages" },
    el("div", { class: "stages-head" },
      el("strong", {}, current ? `Now: ${current.name}` : "All stages signed off"),
      el("span", { class: "muted small" }, `${done} of ${stages.length} stages signed off`),
    ),
    currentProgress ? el("div", { class: statusClass(currentProgress) }, progressText(currentProgress)) : null,
    el("div", { class: "bar" }, el("div", { class: "bar-fill", style: `width:${Math.round((done / stages.length) * 100)}%` })),
    el(
      "ol",
      { class: "stage-list" },
      stages.map((stage) => {
        const progress = stageProgress(stage, entries, today);
        return el(
          "li",
          { class: `stage ${progress.kind}` },
          el(
            "button",
            { class: "stage-row", onclick: () => setFilter(stage.id), "aria-label": `Show ${stage.name} entries` },
            el("span", { class: "dot" }, progress.kind === "complete" ? "✓" : ""),
            el("span", { class: "stage-name" }, stage.name),
            el("span", { class: `small ${statusClass(progress)}` }, progressText(progress)),
          ),
          stage.completedAt
            ? signOff(projectId, stage)
            : stage.lastEvent?.kind === "REOPENED"
              ? reopened(projectId, stage)
              : null,
        );
      }),
    ),
  );
}

function statusClass(progress) {
  return progress.kind === "in-progress" && progress.behindBy > 0 ? "behind" : "muted";
}

// Every sign-off and reopening of a stage, loaded when the reader asks for it.
function stageHistory(projectId, stage) {
  const holder = el("div");
  const toggle = el("button", { class: "link small" }, "Sign-off history");
  toggle.addEventListener("click", async () => {
    toggle.disabled = true;
    try {
      const { events } = await api(`/projects/${projectId}/stages/${stage.id}/events`);
      toggle.remove();
      holder.append(
        el(
          "div",
          { class: "history" },
          events.map((e) =>
            el(
              "div",
              { class: "small" },
              `${e.kind === "COMPLETED" ? "Signed off" : "Reopened"} by ${e.by.name}, ${dateTime(e.at)}`,
              e.note ? el("div", { class: "muted" }, e.note) : null,
            ),
          ),
        ),
      );
    } catch (err) {
      toggle.disabled = false;
      holder.append(el("p", { class: "error small" }, err.message));
    }
  });
  holder.append(toggle);
  return holder;
}

function signOff(projectId, stage) {
  return el(
    "div",
    { class: "signoff" },
    el("div", { class: "small" }, `Signed off by ${stage.completedBy?.name ?? "the developer"} on ${dateTime(stage.completedAt)}`),
    stage.completionNote ? el("div", { class: "small muted" }, stage.completionNote) : null,
    el("div", { class: "photos" }, stage.closingPhotoIds.map((id) => photo({ id }))),
    stageHistory(projectId, stage),
  );
}

// A stage that was signed off and then reopened: the reopening and its reason stay in
// view, so a withdrawn sign-off never just disappears.
function reopened(projectId, stage) {
  const e = stage.lastEvent;
  return el(
    "div",
    { class: "signoff reopened" },
    el("div", { class: "small" }, `Was signed off, then reopened by ${e.by.name} on ${dateTime(e.at)}`),
    e.note ? el("div", { class: "small muted" }, `Reason: ${e.note}`) : null,
    stageHistory(projectId, stage),
  );
}

function entryCard({ projectId, site, stageNames }, entry) {
  const stage = entry.stageId ? stageNames.get(entry.stageId) : null;
  if (entry.deletedAt) {
    return el(
      "article",
      { class: "card deleted" },
      el("div", { class: "muted small" }, `${entry.author.name} · logged ${dateTime(entry.recordedAt)}`),
      stage ? el("div", { class: "stage-tag" }, stage) : null,
      el("p", { class: "note" }, entry.note),
      el(
        "div",
        { class: "error small" },
        `Deleted by ${entry.deletedBy?.name ?? "a team member"} on ${dateTime(entry.deletedAt)}. Its photos are no longer shown.`,
      ),
      historyToggle(projectId, entry, stageNames),
    );
  }

  const location =
    entry.latitude === null ? "No location" : `Location ±${Math.round(entry.accuracyM ?? 0)} m`;
  return el(
    "article",
    { class: "card" },
    el("div", { class: "muted small" }, `${entry.author.name} · ${location}`),
    stage ? el("div", { class: "stage-tag" }, stage) : null,
    el("p", { class: "note" }, entry.note),
    entry.photos.length ? el("div", { class: "photos" }, entry.photos.map(photo)) : null,
    evidenceWarnings(entry, site).map((w) => el("div", { class: "warn" }, `⚠ ${w}`)),
    el("div", { class: "muted small" }, `Logged on the phone: ${dateTime(entry.recordedAt)}`),
    el("div", { class: "muted small" }, `Received by the server: ${dateTime(entry.createdAt)}`),
    historyToggle(projectId, entry, stageNames),
  );
}

function historyToggle(projectId, entry, stageNames) {
  if (!entry.editCount) return null;
  const holder = el("div");
  const button = el(
    "button",
    { class: "link small" },
    `Edited ${entry.editCount === 1 ? "once" : `${entry.editCount} times`} · show earlier versions`,
  );
  button.addEventListener("click", async () => {
    button.disabled = true;
    try {
      const { versions } = await api(`/projects/${projectId}/entries/${entry.id}/history`);
      button.remove();
      holder.append(
        el(
          "div",
          { class: "history" },
          versions.map((v) =>
            el(
              "div",
              {},
              el(
                "div",
                { class: "muted small" },
                `Version ${v.version} (site day ${v.date}${v.stageId && stageNames.get(v.stageId) ? `, ${stageNames.get(v.stageId)}` : ""}), replaced by ${v.replacedBy.name} on ${dateTime(v.replacedAt)}`,
              ),
              el("p", { class: "note" }, v.note),
            ),
          ),
        ),
      );
    } catch (err) {
      button.disabled = false;
      holder.append(el("p", { class: "error small" }, err.message));
    }
  });
  holder.append(button);
  return holder;
}

function photo({ id }) {
  const img = el("img", { alt: "Site photo", loading: "lazy" });
  api(`/photos/${id}`, {}, "blob")
    .then((blob) => {
      const url = URL.createObjectURL(blob);
      photoUrls.push(url);
      img.src = url;
      img.addEventListener("click", () => {
        viewer.querySelector("img").src = url;
        viewer.hidden = false;
      });
    })
    .catch(() => {
      img.alt = "Photo couldn't be loaded";
    });
  return img;
}

function reportForm(project) {
  const today = new Date();
  const ymd = (d) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
  const weekAgo = new Date(today.getTime() - 6 * 24 * 60 * 60 * 1000);
  const box = errorBox();
  const form = el(
    "form",
    { class: "row" },
    el("label", {}, "From", el("input", { type: "date", name: "from", value: ymd(weekAgo), required: true })),
    el("label", {}, "To", el("input", { type: "date", name: "to", value: ymd(today), required: true })),
    el("button", { type: "submit", class: "primary" }, "Download PDF report"),
  );
  onSubmit(form, box, async (data) => {
    const tz = Intl.DateTimeFormat().resolvedOptions().timeZone;
    const query = new URLSearchParams({ from: data.get("from"), to: data.get("to"), tz });
    const blob = await api(`/projects/${project.id}/report?${query}`, {}, "blob");
    const url = URL.createObjectURL(blob);
    const link = el("a", { href: url, download: `${project.name}-${data.get("from")}-to-${data.get("to")}.pdf` });
    document.body.append(link);
    link.click();
    link.remove();
    setTimeout(() => URL.revokeObjectURL(url), 10_000);
  });
  return el("section", { class: "card" }, form, box);
}

// ---- start -------------------------------------------------------------------------
viewer.addEventListener("click", () => {
  viewer.hidden = true;
});

signOutButton.addEventListener("click", async () => {
  await fetch("/api/auth/web/logout", { method: "POST", credentials: "same-origin" }).catch(() => {});
  accessToken = null;
  currentUser = null;
  showLogin();
});

async function start() {
  const invite = new URLSearchParams(location.hash.slice(1)).get("invite");
  if (invite) return showInvite(invite);
  if (await refresh()) {
    signOutButton.hidden = false;
    return showProjects();
  }
  showLogin();
}

const fail = (err) => show(el("p", { class: "error" }, err.message ?? "Something went wrong. Reload the page."));
start().catch(fail);
// An invite link opened in a tab that already shows this page only changes the hash.
window.addEventListener("hashchange", () => {
  if (location.hash.includes("invite=")) start().catch(fail);
});
