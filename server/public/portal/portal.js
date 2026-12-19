// Read-only web page for a firm's clients. Plain JS, no build step.
// Every value from the API is inserted with textContent, never as HTML.
import { evidenceWarnings } from "./evidence.js";
import { currentStage, localDay, progressText, stageProgress } from "./stage-progress.js";

const main = document.getElementById("main");
const signOutButton = document.getElementById("signout");
const plansButton = document.getElementById("plans");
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
  constructor(status, message, body = {}) {
    super(message);
    this.status = status;
    this.body = body;
  }
}

// The server refused something because of the plan (402, code plan_limit).
const isPlanLimit = (err) => err instanceof ApiError && err.body.code === "plan_limit";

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
  if (res.status === 401 && !path.startsWith("/client-invites")) {
    accessToken = null;
    showLogin("Your session ended. Sign in again.");
    throw new ApiError(401, "Not signed in");
  }
  if (!res.ok) {
    const data = await res.json().catch(() => ({}));
    throw new ApiError(res.status, data.error ?? `Something went wrong (${res.status})`, data);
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
    if (body.challenge) return showCode(body.challenge, home);
    signedIn(body);
    await home();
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
    el("p", {}, el("button", { type: "button", class: "link", onclick: () => showInvite() }, "I have an invite code")),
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

// The code from the invite email (the email's link carries it after "#code="). It was
// sent to one address, which becomes the account's email.
async function showInvite(prefill) {
  signOutButton.hidden = true;
  const box = errorBox();
  const form = el(
    "form",
    {},
    field("Invite code", "code", "text", { value: prefill ?? "", autocomplete: "off", autocapitalize: "characters", placeholder: "K7QM-4XPA-9CRT" }),
    el("button", { type: "submit", class: "primary" }, "Continue"),
  );
  onSubmit(form, box, async (data) => {
    const code = String(data.get("code")).trim();
    const { invite } = await authPost("/client-invites/check", { code });
    showInviteAccount(code, invite);
  });
  const signIn = el("button", { type: "button", class: "link" }, "I already follow a project: sign in");
  signIn.addEventListener("click", () => showLogin());
  show(
    el("h1", {}, "Follow your project"),
    el("p", { class: "muted" }, "Your builder adds you to Site Log and we email you a code. Enter it to see every photo, note and stage of your build."),
    box,
    form,
    el("p", {}, signIn),
  );
  // Opened from the email's link: go straight on.
  if (prefill) form.requestSubmit();
}

function showInviteAccount(code, invite) {
  const box = errorBox();
  const nameField = invite.hasAccount ? null : field("Your name", "name", "text", { autocomplete: "name", value: invite.name });
  const form = el(
    "form",
    {},
    nameField,
    el(
      "label",
      {},
      invite.hasAccount ? "Password" : "Choose a password (at least 8 characters)",
      el("input", {
        name: "password",
        type: "password",
        required: true,
        minlength: invite.hasAccount ? undefined : 8,
        autocomplete: invite.hasAccount ? "current-password" : "new-password",
      }),
    ),
    el("button", { type: "submit", class: "primary" }, invite.hasAccount ? "Sign in and view project" : "Create account and view project"),
  );
  onSubmit(form, box, async (data) => {
    const body = { code, password: data.get("password") };
    if (!invite.hasAccount) body.name = data.get("name");
    const result = await authPost("/client-invites/web/accept", body);
    // The code is used now: drop it from the address bar and history.
    history.replaceState(null, "", location.pathname);
    // Only an account that asks for a sign-in code gets one here.
    if (result.challenge) return showCode(result.challenge, () => showProject(result.projectId));
    signedIn(result);
    await showProject(result.projectId);
  });
  show(
    el("h1", {}, invite.projectName),
    el("p", { class: "muted" }, `Built by ${invite.builder}.`),
    el(
      "p",
      { class: "muted" },
      invite.hasAccount
        ? `${invite.email} already has a Site Log account. Enter its password to add this project.`
        : `You'll sign in as ${invite.email}. You'll see every entry, photo and stage, can ask the builder questions and approve finished stages, but can't change the record.`,
    ),
    box,
    form,
  );
}

// The Plans link is for people who run or log sites; clients never pay.
function updatePlansButton(projects) {
  plansButton.hidden = !projects.some((p) => p.role !== "CLIENT");
}

async function showProjects() {
  const { projects } = await api("/projects");
  updatePlansButton(projects);
  if (projects.length === 1) return showProject(projects[0].id);
  show(
    el("h1", {}, "Your projects"),
    projects.length === 0
      ? el("p", { class: "muted" }, "You aren't following any projects yet. Ask your builder to add you as a client: we'll email you a code.")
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
  updatePlansButton(projects);

  // Newest site day first; within a day, newest first.
  entries.sort((a, b) => (a.date === b.date ? b.recordedAt.localeCompare(a.recordedAt) : b.date.localeCompare(a.date)));
  const stages = project.stages ?? [];
  const stageNames = new Map(stages.map((s) => [s.id, s.name]));
  const live = entries.filter((e) => !e.deletedAt);
  const isClient = project.role === "CLIENT";
  const queries = queriesPanel(projectId, project.role);
  const ctx = { projectId, site: project.site, stageNames, ask: isClient ? queries.askAbout : null };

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
    stages.length ? stagesPanel(projectId, stages, live, setFilter, { isClient, ask: queries.askAbout }) : null,
    queries.node,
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
function stagesPanel(projectId, stages, entries, setFilter, client) {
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
            ? signOff(projectId, stage, client)
            : stage.lastEvent?.kind === "REOPENED"
              ? reopened(projectId, stage)
              : null,
          // Only where there's something to ask about: work logged or a sign-off.
          client.isClient && (progress.kind !== "not-started" || stage.completedAt || stage.lastEvent)
            ? el("button", { class: "link small", onclick: () => client.ask({ stageId: stage.id, label: `About ${stage.name}` }) }, "Ask about this stage")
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

function signOff(projectId, stage, client) {
  const approvals = stage.approvals ?? [];
  const mine = approvals.some((a) => a.by.id === currentUser?.id);
  const node = el(
    "div",
    { class: "signoff" },
    el("div", { class: "small" }, `Signed off by ${stage.completedBy?.name ?? "the builder"} on ${dateTime(stage.completedAt)}`),
    stage.completionNote ? el("div", { class: "small muted" }, stage.completionNote) : null,
    el("div", { class: "photos" }, stage.closingPhotoIds.map((id) => photo({ id }))),
    approvals.map((a) => el("div", { class: "approved small" }, `✓ Approved by ${a.by.id === currentUser?.id ? "you" : a.by.name} on ${dateTime(a.at)}`)),
    client.isClient && !mine ? approveBox(projectId, stage, (next) => node.replaceWith(signOff(projectId, next, client))) : null,
    stageHistory(projectId, stage),
  );
  return node;
}

// A client accepts a signed-off stage. The approval belongs to this sign-off: if the stage
// is reopened and signed off again, it needs approving again.
function approveBox(projectId, stage, replace) {
  const box = errorBox();
  const button = el("button", { class: "primary" }, "Approve this stage");
  button.addEventListener("click", async () => {
    if (!confirm(`Approve ${stage.name}? The builder sees your approval, and it stays on the record.`)) return;
    button.disabled = true;
    setError(box, "");
    try {
      const { stages } = await api(`/projects/${projectId}/stages/${stage.id}/approve`, { method: "POST" });
      replace(stages.find((s) => s.id === stage.id));
    } catch (err) {
      button.disabled = false;
      setError(box, err.message);
    }
  });
  return el(
    "div",
    { class: "approve" },
    el("div", { class: "small" }, "Look at the sign-off photos. Done to your satisfaction? Approve it. Something not right? Ask about this stage instead."),
    box,
    button,
  );
}

// Questions to the builder, and their answers. Clients ask; anyone on the project
// replies; the person who asked or a manager resolves. Everything stays on record.
function queriesPanel(projectId, role) {
  const isClient = role === "CLIENT";
  const list = el("div", { class: "query-list" }, el("p", { class: "muted small" }, "Loading queries…"));
  const count = el("span", { class: "muted small" });
  let about = null; // { stageId | entryId, label }
  const aboutChip = el("div", { class: "about", hidden: true });
  const box = errorBox();
  const sent = el("p", { class: "notice", hidden: true }, "Sent. The builder got an email, and you'll get one when they answer.");
  const form = isClient
    ? el(
        "form",
        {},
        aboutChip,
        el("label", {}, "Ask the builder", el("textarea", { name: "body", required: true, maxlength: 2000, rows: 3 })),
        el("button", { type: "submit", class: "primary" }, "Send query"),
      )
    : null;

  function setAbout(next) {
    about = next;
    aboutChip.hidden = !about;
    aboutChip.replaceChildren(
      ...nodesOf(about ? [about.label, " · ", el("button", { type: "button", class: "link small", onclick: () => setAbout(null) }, "remove")] : []),
    );
  }

  async function load() {
    try {
      const { queries, open } = await api(`/projects/${projectId}/queries`);
      count.textContent = queries.length ? `${open} open` : "";
      list.replaceChildren(
        ...nodesOf([
          queries.length
            ? queries.map((q) => queryCard(projectId, role, q, load))
            : el(
                "p",
                { class: "muted small" },
                isClient
                  ? "No queries yet. Ask the builder anything about the build; the conversation stays on record."
                  : "No queries from clients yet.",
              ),
        ]),
      );
    } catch (err) {
      list.replaceChildren(el("p", { class: "error small" }, err.message));
    }
  }

  if (form) {
    onSubmit(form, box, async (data) => {
      sent.hidden = true;
      await api(`/projects/${projectId}/queries`, {
        method: "POST",
        body: { body: data.get("body"), stageId: about?.stageId ?? null, entryId: about?.entryId ?? null },
      });
      form.reset();
      setAbout(null);
      sent.hidden = false;
      await load();
    });
  }
  load();

  const node = el(
    "section",
    { class: "card queries", id: "queries" },
    el("div", { class: "stages-head" }, el("strong", {}, "Queries"), count),
    box,
    sent,
    form,
    list,
  );
  return {
    node,
    // From a stage or entry: point the question at it and bring the form into view.
    askAbout(target) {
      setAbout(target);
      sent.hidden = true;
      node.scrollIntoView({ behavior: "smooth", block: "start" });
      form?.querySelector("textarea").focus({ preventScroll: true });
    },
  };
}

function queryCard(projectId, role, q, reload) {
  const about = q.stage ? `About ${q.stage.name}` : q.entry ? `About the entry of ${longDay(q.entry.date)}` : null;
  const thread = el("div", { class: "thread", hidden: true });
  const toggle = el(
    "button",
    { class: "link small" },
    q.replies.length ? `${q.replies.length} ${q.replies.length === 1 ? "reply" : "replies"} · open conversation` : "Open conversation",
  );
  toggle.addEventListener("click", () => {
    thread.hidden = !thread.hidden;
  });

  const message = (who, at, text) =>
    el(
      "div",
      { class: `message ${who.isClient ? "from-client" : "from-builder"}` },
      el("div", { class: "muted small" }, `${who.id === currentUser?.id ? "You" : who.name} · ${who.isClient ? "client" : "builder"} · ${dateTime(at)}`),
      el("p", { class: "note" }, text),
    );

  const box = errorBox();
  const reply = el(
    "form",
    {},
    el("label", {}, q.resolvedAt ? "Reply (opens the query again)" : "Reply", el("textarea", { name: "body", required: true, maxlength: 2000, rows: 2 })),
    el("button", { type: "submit", class: "primary" }, "Send reply"),
  );
  onSubmit(reply, box, async (data) => {
    await api(`/projects/${projectId}/queries/${q.id}/replies`, { method: "POST", body: { body: data.get("body") } });
    await reload();
  });
  const canResolve = !q.resolvedAt && (role === "MANAGER" || q.author.id === currentUser?.id);
  const resolve = canResolve ? el("button", { class: "link small" }, "Mark resolved") : null;
  resolve?.addEventListener("click", async () => {
    resolve.disabled = true;
    try {
      await api(`/projects/${projectId}/queries/${q.id}/resolve`, { method: "POST" });
      await reload();
    } catch (err) {
      resolve.disabled = false;
      setError(box, err.message);
    }
  });
  thread.append(...nodesOf([q.replies.map((r) => message(r.author, r.createdAt, r.body)), box, reply, resolve]));

  return el(
    "article",
    { class: "query" },
    el(
      "div",
      { class: "query-head" },
      el("span", { class: q.resolvedAt ? "pill done" : "pill open" }, q.resolvedAt ? "Resolved" : "Open"),
      el("span", { class: "muted small" }, dateTime(q.lastActivity)),
    ),
    about ? el("div", { class: "stage-tag" }, about) : null,
    message(q.author, q.createdAt, q.body),
    toggle,
    thread,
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

function entryCard({ projectId, site, stageNames, ask }, entry) {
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
    ask
      ? el("button", { class: "link small", onclick: () => ask({ entryId: entry.id, label: `About the entry of ${longDay(entry.date)}` }) }, "Ask about this entry")
      : null,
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
  const plansLink = el("button", { class: "link", hidden: true, onclick: () => showPlans().catch(fail) }, "See plans");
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
    plansLink.hidden = true;
    const blob = await api(`/projects/${project.id}/report?${query}`, {}, "blob").catch((err) => {
      plansLink.hidden = !isPlanLimit(err);
      throw err;
    });
    const url = URL.createObjectURL(blob);
    const link = el("a", { href: url, download: `${project.name}-${data.get("from")}-to-${data.get("to")}.pdf` });
    document.body.append(link);
    link.click();
    link.remove();
    setTimeout(() => URL.revokeObjectURL(url), 10_000);
  });
  return el("section", { class: "card" }, form, box, plansLink);
}

// ---- plans ---------------------------------------------------------------------------
// The caller's plan (their firm's, or their own), what of it is used, and the plans on
// offer. Nothing is bought here: a request reaches Site Log, which emails an invoice and
// changes the plan once it's paid.
const naira = (n) => `₦${n.toLocaleString("en-NG")}`;
const priceLabel = (p) => (p.priceNgn === null ? "From ₦150,000 a month" : p.priceNgn === 0 ? "Free" : `${naira(p.priceNgn)} a month`);
const shortDate = (iso) => new Date(iso).toLocaleDateString([], { day: "numeric", month: "short", year: "numeric" });
const count = (n, one, many) => `${n} ${n === 1 ? one : many}`;

function planFeatures(p) {
  return [
    p.sites === null ? "7 or more active sites, agreed with you" : count(p.sites, "active site", "active sites"),
    p.staff === null ? "Unlimited staff" : `${p.staff} staff`,
    p.clientsPerSite === null ? "Unlimited clients" : `${count(p.clientsPerSite, "client", "clients")} per site`,
    "Every trust check, stages, approvals and questions",
    ...(p.reports ? ["PDF reports", "Monday email to clients"] : []),
    ...(p.admins ? ["Firm admins"] : []),
  ];
}

async function showPlans() {
  const info = await api("/plan");
  const whose = info.owner.kind === "firm" ? info.owner.name : "Your account";
  const { limits, usage } = info;
  const recent = info.lastRequest && Date.now() - Date.parse(info.lastRequest.createdAt) < 7 * 86_400_000 ? info.lastRequest : null;
  const nameOf = (id) => info.plans.find((p) => p.id === id)?.name ?? id;

  const current = el(
    "section",
    { class: "card" },
    el("div", { class: "muted small" }, whose),
    el("h1", {}, `${limits.name} plan`),
    info.paidUntil && el("div", { class: "notice small" }, `Paid until ${shortDate(info.paidUntil)}`),
    info.lapsed && el("p", { class: "warn" }, "Your paid plan has ended, so you're on Free until it's renewed. Nothing has been deleted."),
    el(
      "p",
      {},
      limits.sites === null
        ? count(usage.activeSites, "active site", "active sites")
        : `${usage.activeSites} of ${count(limits.sites, "active site", "active sites")}`,
    ),
    limits.sites !== null &&
      el("div", { class: "bar" }, el("div", { class: "bar-fill", style: `width:${Math.min(100, Math.round((usage.activeSites / limits.sites) * 100))}%` })),
    usage.staff !== null && el("p", { class: "muted small" }, limits.staff === null ? `${usage.staff} staff` : `${usage.staff} of ${limits.staff} staff`),
  );

  const card = (p) => {
    const isCurrent = p.id === info.plan;
    const box = errorBox();
    const canAsk = info.canChange && p.id !== "FREE" && !isCurrent;
    const form = el(
      "form",
      { hidden: true },
      el("label", {}, "Anything we should know? (optional)", el("textarea", { name: "message", rows: 2, maxlength: 1000 })),
      el("button", { type: "submit", class: "primary" }, "Send request"),
    );
    onSubmit(form, box, async (data) => {
      await api("/plan/requests", { method: "POST", body: { plan: p.id, message: data.get("message") } });
      await showPlans();
    });
    return el(
      "section",
      { class: `card plan${isCurrent ? " current" : ""}` },
      el("div", { class: "query-head" }, el("strong", {}, p.name), isCurrent && el("span", { class: "pill open" }, "Your plan")),
      el("div", { class: "about" }, priceLabel(p)),
      el("ul", { class: "features" }, planFeatures(p).map((f) => el("li", {}, f))),
      canAsk &&
        el(
          "button",
          {
            class: p.id === "FIRM" ? "primary" : "link",
            onclick: (event) => {
              event.currentTarget.hidden = true;
              form.hidden = false;
            },
          },
          `Ask for ${p.name}`,
        ),
      form,
      box,
    );
  };

  show(
    el("button", { class: "link", onclick: () => showProjects().catch(fail) }, "‹ Back to projects"),
    current,
    recent && el("p", { class: "notice" }, `You asked for the ${nameOf(recent.plan)} plan on ${shortDate(recent.createdAt)}. We'll email you an invoice within one working day.`),
    !info.canChange && el("p", { class: "muted" }, `Only ${whose}'s owner and admins can change its plan.`),
    el("h2", {}, "Plans"),
    info.plans.map(card),
    el("p", { class: "muted small" }, "Nothing is charged here. We email you an invoice; your plan changes as soon as it's paid. Prices exclude VAT. Pay a year ahead and get 2 months free."),
    el(
      "p",
      { class: "muted small" },
      `A site is active if it was created, or had an entry, in the last ${info.activeDays} days. If a paid plan ends, you go back to Free: nothing is deleted, every entry still syncs, and clients still see everything.`,
    ),
  );
}

// ---- deleting an account ------------------------------------------------------------
// Reached from the footer, or from /delete-account (which links to #delete), so people
// without the app can delete their account too. What it does: server lib/account-deletion.ts.
const wantsDelete = () => location.hash === "#delete";
const home = () => (wantsDelete() ? showDeleteAccount() : showProjects());

function leaveDeleteView() {
  if (wantsDelete()) history.replaceState(null, "", location.pathname);
  return showProjects();
}

async function showDeleteAccount() {
  const plan = await api("/account/deletion");
  const names = (items) => items.map((p) => p.name).join(", ");
  const n = plan.deleteProjects.length;
  const deleted = [
    "Your name, email address and password. You can make a new account with the same email later.",
    "Every phone and browser you're signed in on.",
    n > 0 && `${n === 1 ? "This project, which only you are on" : "These projects, which only you are on"}, with all ${n === 1 ? "its" : "their"} entries and photos: ${names(plan.deleteProjects)}.`,
    plan.deleteFirm && `Your firm, ${plan.deleteFirm.name}.`,
    plan.leaveFirm && `Your place on the staff of ${plan.leaveFirm.name}.`,
    plan.leaveProjects.length > 0 && `Your place on ${names(plan.leaveProjects)}.`,
  ].filter(Boolean);
  const one = plan.leaveProjects.length === 1;

  const box = errorBox();
  const note = el("p", { class: "notice", hidden: true });
  const passwordForm = el(
    "form",
    {},
    field("Your password", "password", "password", { autocomplete: "current-password" }),
    el("button", { type: "submit", class: "danger" }, "Email me a code"),
  );
  const codeForm = el("form", { hidden: true }, codeField(), el("button", { type: "submit", class: "danger" }, "Delete my account"));
  const resend = el("button", { type: "button", class: "link", hidden: true }, "Send a new code");
  const codeHint = el("p", { class: "muted", hidden: true });
  let challengeId = null;

  onSubmit(passwordForm, box, async (data) => {
    const { challenge } = await api("/account/deletion/start", { method: "POST", body: { password: data.get("password") } });
    challengeId = challenge.id;
    passwordForm.hidden = true;
    codeHint.textContent = `Enter the code we sent to ${challenge.email}. This can't be undone.`;
    codeHint.hidden = codeForm.hidden = resend.hidden = false;
    codeForm.querySelector("input").focus();
  });
  onSubmit(codeForm, box, async (data) => {
    await api("/account/deletion", { method: "POST", body: { challengeId, code: String(data.get("code")).trim() } });
    accessToken = null;
    currentUser = null;
    signOutButton.hidden = plansButton.hidden = true;
    history.replaceState(null, "", location.pathname);
    show(
      el("h1", {}, "Your account has been deleted"),
      el("p", {}, "You've been signed out everywhere, and we've sent a last email to confirm it."),
      el("p", { class: "muted" }, "You can make a new account with the same email address at any time."),
    );
  });
  resend.addEventListener("click", async () => {
    setError(box, "");
    try {
      const { challenge } = await authPost("/auth/challenge/resend", { challengeId });
      challengeId = challenge.id;
      note.textContent = `New code sent to ${challenge.email}. Only the newest code works.`;
      note.hidden = false;
    } catch (err) {
      setError(box, err.message);
    }
  });

  show(
    el("button", { class: "link", onclick: () => leaveDeleteView().catch(fail) }, "‹ Back to projects"),
    el("h1", {}, "Delete your account"),
    el("p", { class: "muted" }, `${currentUser.name} · ${currentUser.email}`),
    el("section", { class: "card" }, el("h2", {}, "What is deleted"), el("ul", { class: "features" }, deleted.map((d) => el("li", {}, d)))),
    plan.leaveProjects.length > 0 &&
      el(
        "section",
        { class: "card" },
        el("h2", {}, "What stays"),
        el(
          "p",
          { class: "muted" },
          `What you did on ${one ? "that project" : "those projects"} stays on ${one ? "its" : "their"} record, because others rely on it: entries with their photos and locations, sign-offs, approvals, questions and replies. They show as "Former team member" or "Former client" instead of your name.`,
        ),
      ),
    plan.blockers.length > 0
      ? el("section", { class: "card" }, el("h2", {}, "First, sort out"), plan.blockers.map((b) => el("p", { class: "warn" }, b)))
      : el("section", { class: "card" }, el("h2", {}, "Confirm"), box, note, passwordForm, codeHint, codeForm, el("p", {}, resend)),
  );
}

// ---- start -------------------------------------------------------------------------
viewer.addEventListener("click", () => {
  viewer.hidden = true;
});

signOutButton.addEventListener("click", async () => {
  await fetch("/api/auth/web/logout", { method: "POST", credentials: "same-origin" }).catch(() => {});
  accessToken = null;
  currentUser = null;
  plansButton.hidden = true;
  showLogin();
});

plansButton.addEventListener("click", () => showPlans().catch(fail));

async function start() {
  const hash = new URLSearchParams(location.hash.slice(1));
  if (hash.get("code")) return showInvite(hash.get("code"));
  // Links from before email invites carried a token; those no longer work.
  if (hash.get("invite")) {
    history.replaceState(null, "", location.pathname);
    return show(
      el("h1", {}, "This invite link has been replaced"),
      el("p", { class: "muted" }, "Invites now come by email with a code. Ask your builder to add you as a client, then use the code from that email."),
    );
  }
  if (await refresh()) {
    signOutButton.hidden = false;
    return home();
  }
  if (wantsDelete()) return showLogin(null, "Sign in to delete your account.");
  showLogin();
}

const fail = (err) => show(el("p", { class: "error" }, err.message ?? "Something went wrong. Reload the page."));
start().catch(fail);
// An invite link opened in a tab that already shows this page only changes the hash.
window.addEventListener("hashchange", () => {
  if (location.hash.includes("code=") || location.hash.includes("invite=")) start().catch(fail);
  if (wantsDelete()) (accessToken ? showDeleteAccount() : start()).catch(fail);
});
