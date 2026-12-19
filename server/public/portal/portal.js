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
  const ctxBase = { projectId, site: project.site, stageNames, ask: isClient ? queries.askAbout : null };

  const materials = project.materials ?? [];
  const materialNames = new Map(materials.map((m) => [m.id, m]));
  const ctx = { ...ctxBase, materialNames };
  const timeline = el("section");
  const search = searchBar(stages, [...new Set(live.map((e) => e.author.name))].sort(), materials.length > 0, renderTimeline);
  function renderTimeline() {
    const f = search.value();
    const shown = entries.filter((e) => matches(e, f));
    const days = new Map();
    for (const entry of shown) {
      if (!days.has(entry.date)) days.set(entry.date, []);
      days.get(entry.date).push(entry);
    }
    timeline.replaceChildren(
      ...nodesOf([
        search.node,
        f.active ? el("p", { class: "muted small" }, count(shown.length, "entry", "entries"), " · ", el("button", { class: "link small", onclick: () => search.clear() }, "Clear filters")) : null,
        shown.length === 0 ? el("p", { class: "muted" }, f.active ? "No entries match." : "No entries yet.") : null,
        [...days].map(([day, dayEntries]) => [el("h2", {}, longDay(day)), dayEntries.map((e) => entryCard(ctx, e))]),
      ]),
    );
  }
  // From a stage: show only its entries.
  function setFilter(stageId) {
    search.setStage(stageId);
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
    snagsPanel(projectId, project.role, live),
    materials.length ? materialsPanel(projectId, isClient) : null,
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

function entryCard({ projectId, site, stageNames, ask, materialNames }, entry) {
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
  const lines = entry.materials ?? [];
  return el(
    "article",
    { class: "card", id: `entry-${entry.id}` },
    el("div", { class: "muted small" }, `${entry.author.name} · ${location}`),
    stage ? el("div", { class: "stage-tag" }, stage) : null,
    el("p", { class: "note" }, entry.note),
    lines.length ? el("p", { class: "delivered" }, `Delivered: ${describeLines(lines, materialNames)}`) : null,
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

// ---- Search and filters ----------------------------------------------------------
// Over the entries already loaded, so it's instant.

function matches(entry, f) {
  if (f.stageId && entry.stageId !== f.stageId) return false;
  if (f.person && entry.author.name !== f.person) return false;
  if (f.deliveries && !(entry.materials ?? []).length) return false;
  if (f.photos && !entry.photos.length) return false;
  if (!f.words.length) return true;
  const text = `${entry.note} ${entry.author.name}`.toLowerCase();
  return f.words.every((w) => text.includes(w));
}

function searchBar(stages, people, hasMaterials, onChange) {
  const text = el("input", { type: "search", placeholder: "Search notes", "aria-label": "Search entries" });
  const stage = el("select", { "aria-label": "Stage" }, el("option", { value: "" }, "All stages"), stages.map((s) => el("option", { value: s.id }, s.name)));
  const person = el("select", { "aria-label": "Logged by" }, el("option", { value: "" }, "Anyone"), people.map((p) => el("option", { value: p }, p)));
  const deliveries = el("input", { type: "checkbox" });
  const photos = el("input", { type: "checkbox" });
  let timer = null;
  text.addEventListener("input", () => {
    clearTimeout(timer);
    timer = setTimeout(onChange, 150);
  });
  for (const input of [stage, person, deliveries, photos]) input.addEventListener("change", onChange);
  const node = el(
    "div",
    { class: "search" },
    text,
    el(
      "div",
      { class: "row" },
      stages.length ? stage : null,
      people.length > 1 ? person : null,
      hasMaterials ? el("label", { class: "check" }, deliveries, "Deliveries") : null,
      el("label", { class: "check" }, photos, "With photos"),
    ),
  );
  return {
    node,
    value() {
      const words = text.value.toLowerCase().split(/\s+/).filter(Boolean);
      const f = { words, stageId: stage.value || null, person: person.value || null, deliveries: deliveries.checked, photos: photos.checked };
      return { ...f, active: words.length > 0 || !!f.stageId || !!f.person || f.deliveries || f.photos };
    },
    setStage(id) {
      stage.value = id ?? "";
      onChange();
    },
    clear() {
      text.value = "";
      stage.value = "";
      person.value = "";
      deliveries.checked = false;
      photos.checked = false;
      onChange();
    },
  };
}

// ---- Materials ---------------------------------------------------------------------
// What was planned against what arrived on site; each delivery is on a dated entry with
// photos. Quantities only, no prices. Managers edit the list in the app.

const qty = (n) => (Math.round(n * 1000) / 1000).toLocaleString();

// In the project's list order, like the materials panel.
function describeLines(lines, materialNames) {
  const at = (l) => materialNames.get(l.materialId)?.position ?? Infinity;
  return [...lines]
    .sort((a, b) => at(a) - at(b))
    .map((l) => {
      const m = materialNames.get(l.materialId);
      return m ? `${qty(l.quantity)} ${m.unit} of ${m.name}` : `${qty(l.quantity)} of a removed material`;
    })
    .join(", ");
}

function materialsPanel(projectId, isClient) {
  const list = el("div", { class: "materials" }, el("p", { class: "muted small" }, "Loading materials…"));
  api(`/projects/${projectId}/materials`)
    .then(({ materials }) => {
      const over = materials.filter((m) => m.planned !== null && m.delivered > m.planned);
      list.replaceChildren(
        ...nodesOf([
          over.length ? el("div", { class: "warn" }, `More delivered than planned: ${over.map((m) => m.name).join(", ")}`) : null,
          materials.map(materialRow),
        ]),
      );
    })
    .catch((err) => list.replaceChildren(el("p", { class: "error small" }, err.message)));
  return el(
    "section",
    { class: "card", id: "materials" },
    el("div", { class: "stages-head" }, el("strong", {}, "Materials"), el("span", { class: "muted small" }, "Planned and delivered")),
    el(
      "p",
      { class: "muted small" },
      isClient
        ? "Each delivery is recorded on the day's entry, with photos of the load. Open one to see the entry."
        : "Record deliveries on the day's entry in the app. Clients see these totals; edit the list in the app.",
    ),
    list,
  );
}

function materialRow(m) {
  const share = m.planned ? m.delivered / m.planned : null;
  const overBy = m.planned !== null && m.delivered > m.planned ? m.delivered - m.planned : 0;
  const deliveries = el(
    "div",
    { class: "deliveries", hidden: true },
    m.deliveries.map((d) =>
      el(
        "button",
        { class: "delivery", onclick: () => document.getElementById(`entry-${d.entryId}`)?.scrollIntoView({ behavior: "smooth", block: "center" }) },
        el("strong", {}, `${qty(d.quantity)} ${m.unit}`),
        el("span", { class: "muted small" }, ` · ${longDay(d.date)} · ${d.by}`),
        d.photoCount ? el("span", { class: "muted small" }, ` · ${count(d.photoCount, "photo", "photos")}`) : el("span", { class: "warn-text small" }, " · no photo"),
      ),
    ),
  );
  const head = el(
    "button",
    { class: "material-head", "aria-expanded": "false", disabled: m.deliveries.length === 0 },
    el("span", { class: "material-name" }, m.name),
    el("span", {}, `${qty(m.delivered)}${m.planned !== null ? ` of ${qty(m.planned)}` : ""} ${m.unit}`),
  );
  head.addEventListener("click", () => {
    deliveries.hidden = !deliveries.hidden;
    head.setAttribute("aria-expanded", String(!deliveries.hidden));
  });
  return el(
    "div",
    { class: "material" },
    head,
    share !== null ? el("div", { class: "bar" }, el("div", { class: "bar-fill", style: `width:${Math.min(share, 1) * 100}%` })) : null,
    el(
      "div",
      { class: overBy ? "warn-text small" : "muted small" },
      overBy
        ? `${qty(overBy)} ${m.unit} more than planned`
        : share !== null
          ? `${Math.round(share * 100)}% of the planned amount delivered`
          : m.delivered
            ? "No planned amount set"
            : "Nothing delivered yet",
      m.deliveries.length ? ` · ${count(m.deliveries.length, "delivery", "deliveries")}` : "",
    ),
    deliveries,
  );
}

// ---- Snags -------------------------------------------------------------------------
// Defects to put right before handover. Anyone raises one; the team marks it fixed with
// an entry whose photos show the fix; whoever raised it accepts the fix or reopens it.

const SNAG_STATUS = { OPEN: ["Open", "open"], FIXED: ["Fixed: waiting to be accepted", "fixed"], CLOSED: ["Closed", "done"] };
const SNAG_DID = { RAISED: "raised it", FIXED: "marked it fixed", REOPENED: "reopened it", CLOSED: "accepted it" };

function snagsPanel(projectId, role, entries) {
  const list = el("div", { class: "query-list" }, el("p", { class: "muted small" }, "Loading snags…"));
  const countLabel = el("span", { class: "muted small" });
  const box = errorBox();
  const form = el(
    "form",
    { hidden: true },
    el("label", {}, "What needs fixing?", el("input", { name: "title", required: true, minlength: 3, maxlength: 200 })),
    el("label", {}, "Details (optional)", el("textarea", { name: "note", maxlength: 2000, rows: 2 })),
    el("div", { class: "row" }, el("button", { type: "submit", class: "primary" }, "Add snag"), el("button", { type: "button", class: "link", onclick: () => (form.hidden = true) }, "Cancel")),
  );
  const add = el("button", { class: "link", onclick: () => ((form.hidden = false), form.querySelector("input").focus()) }, "+ Add a snag");
  let showClosed = false;

  async function load() {
    try {
      const { snags } = await api(`/projects/${projectId}/snags`);
      const open = snags.filter((s) => s.status !== "CLOSED");
      const closed = snags.filter((s) => s.status === "CLOSED");
      countLabel.textContent = snags.length ? `${open.length} open` : "";
      list.replaceChildren(
        ...nodesOf([
          open.length ? open.map((s) => snagCard(projectId, role, s, entries, load)) : el("p", { class: "muted small" }, "No open snags. Anything that needs putting right before handover goes here."),
          closed.length
            ? el("button", { class: "link small", onclick: () => ((showClosed = !showClosed), load()) }, showClosed ? "Hide closed snags" : `Show closed snags (${closed.length})`)
            : null,
          showClosed ? closed.map((s) => snagCard(projectId, role, s, entries, load)) : null,
        ]),
      );
    } catch (err) {
      list.replaceChildren(el("p", { class: "error small" }, err.message));
    }
  }
  onSubmit(form, box, async (data) => {
    await api(`/projects/${projectId}/snags`, { method: "POST", body: { title: data.get("title"), note: data.get("note") } });
    form.reset();
    form.hidden = true;
    await load();
  });
  load();
  return el("section", { class: "card queries", id: "snags" }, el("div", { class: "stages-head" }, el("strong", {}, "Snags"), countLabel), box, add, form, list);
}

function snagCard(projectId, role, s, entries, reload) {
  const [label, tone] = SNAG_STATUS[s.status];
  const box = errorBox();
  const fixedWith = [...s.events].reverse().find((e) => e.kind === "FIXED")?.entry;
  const proof = fixedWith ? entries.find((e) => e.id === fixedWith.id) : null;
  const act = async (path, body, button) => {
    button.disabled = true;
    try {
      await api(`/projects/${projectId}/snags/${s.id}/${path}`, { method: "POST", body });
      await reload();
    } catch (err) {
      setError(box, err.message);
      button.disabled = false;
    }
  };

  const actions = el("div", { class: "row" });
  const panel = el("div", { class: "snag-form", hidden: true });
  if (s.can.fix) {
    // Entries with photos, logged since the snag was raised.
    const candidates = entries.filter((e) => e.photos.length && e.recordedAt >= s.createdAt).slice(0, 20);
    actions.append(
      el("button", {
        class: "link small",
        onclick: () => {
          panel.hidden = false;
          const select = el("select", { "aria-label": "Entry that shows the fix" }, candidates.map((e) => el("option", { value: e.id }, `${longDay(e.date)}: ${e.note.slice(0, 60)}`)));
          const note = el("input", { placeholder: "What was done (optional)", maxlength: 2000 });
          const go = el("button", { class: "primary", disabled: !candidates.length }, "Mark fixed");
          go.addEventListener("click", () => act("fix", { entryId: select.value, note: note.value.trim() }, go));
          panel.replaceChildren(
            ...nodesOf([
              candidates.length ? [el("label", {}, "Which entry's photos show the fix?", select), note, go] : el("p", { class: "muted small" }, "Log an entry with a photo of the fix first, then mark it fixed."),
            ]),
          );
        },
      }, "Mark fixed"),
    );
  }
  if (s.can.close) {
    const close = el("button", { class: "primary" }, s.status === "FIXED" ? "Accept the fix" : "Close");
    close.addEventListener("click", () => act("close", {}, close));
    actions.append(close);
  }
  if (s.can.reopen) {
    actions.append(
      el("button", {
        class: "link small",
        onclick: () => {
          panel.hidden = false;
          const note = el("textarea", { rows: 2, maxlength: 2000, placeholder: "What's still wrong?" });
          const go = el("button", { class: "danger" }, "Reopen");
          go.addEventListener("click", () => (note.value.trim().length < 3 ? setError(box, "Say what's still wrong.") : act("reopen", { note: note.value.trim() }, go)));
          panel.replaceChildren(note, go);
        },
      }, "Reopen"),
    );
  }

  return el(
    "div",
    { class: "query" },
    el("div", { class: "query-head" }, el("strong", {}, s.title), el("span", { class: `pill ${tone}` }, label)),
    s.byClient || s.stage ? el("div", { class: "about" }, [s.byClient ? "From the client" : null, s.stage?.name].filter(Boolean).join(" · ")) : null,
    s.note ? el("p", { class: "note" }, s.note) : null,
    s.status !== "OPEN" && proof?.photos.length ? el("div", {}, el("div", { class: "muted small" }, `The fix · ${longDay(proof.date)}`), el("div", { class: "photos" }, proof.photos.map(photo))) : null,
    el("div", { class: "muted small" }, s.events.map((e) => el("div", {}, `${e.by.name} ${SNAG_DID[e.kind]} · ${dateTime(e.at)}${e.note && e.kind !== "RAISED" ? `: ${e.note}` : ""}`))),
    box,
    actions.children.length ? actions : null,
    panel,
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
