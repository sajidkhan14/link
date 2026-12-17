(() => {
  "use strict";
  const cfg = window.LL_CONFIG || {};
  const apiReady = () => cfg.API_URL && cfg.API_URL.startsWith("https://script.google.com/") && !cfg.API_URL.includes("PASTE_");
  const $ = (id) => document.getElementById(id);
  const tokenKey = "linklite_admin_token";
  let allLinks = [];

  function jsonp(params) {
    return new Promise((resolve, reject) => {
      if (!apiReady()) return reject(new Error("Please configure the Apps Script API URL in config.js."));
      const cb = "llcb_" + Math.random().toString(36).slice(2);
      const script = document.createElement("script");
      const timer = setTimeout(() => { cleanup(); reject(new Error("Request timed out. Check the Apps Script deployment.")); }, 15000);
      function cleanup() { clearTimeout(timer); delete window[cb]; script.remove(); }
      window[cb] = (data) => { cleanup(); resolve(data); };
      script.onerror = () => { cleanup(); reject(new Error("Could not reach the API. Check the deployment URL.")); };
      const query = new URLSearchParams({...params, callback: cb});
      script.src = cfg.API_URL + "?" + query.toString();
      document.body.appendChild(script);
    });
  }

  function postApi(params) {
    return new Promise((resolve, reject) => {
      if (!apiReady()) return reject(new Error("Please configure the Apps Script API URL in config.js."));
      const requestId = "llreq_" + Math.random().toString(36).slice(2);
      const iframe = document.createElement("iframe");
      iframe.name = requestId; iframe.style.display = "none";
      const form = document.createElement("form");
      form.method = "POST"; form.action = cfg.API_URL; form.target = requestId; form.style.display = "none";
      const data = {...params, requestId};
      Object.entries(data).forEach(([key, value]) => {
        const input = document.createElement("input"); input.type = "hidden";
        input.name = key; input.value = String(value ?? ""); form.appendChild(input);
      });
      const timer = setTimeout(() => finish(new Error("Request timed out. Check Apps Script deployment.")), 20000);
      function onMessage(event) {
        if (event.source !== iframe.contentWindow || !event.data || event.data.requestId !== requestId) return;
        finish(null, event.data);
      }
      function finish(err, result) {
        clearTimeout(timer); window.removeEventListener("message", onMessage);
        form.remove(); iframe.remove();
        if (err) reject(err); else resolve(result);
      }
      window.addEventListener("message", onMessage);
      document.body.append(iframe, form); form.submit();
    });
  }

  function show(el, text, error=false) {
    if (!el) return;
    el.textContent = text || "";
    el.className = "message" + (error ? " error" : text ? " success" : "");
  }
  function shortUrl(code) {
    const root = (cfg.SITE_URL || location.origin).replace(/\/+$/, "");
    return root + "/" + encodeURIComponent(code);
  }
  async function copyText(text) {
    try { await navigator.clipboard.writeText(text); return true; }
    catch (_) {
      const input = document.createElement("textarea"); input.value = text; document.body.appendChild(input);
      input.select(); const ok = document.execCommand("copy"); input.remove(); return ok;
    }
  }

  const shortenForm = $("shorten-form");
  if (shortenForm) {
    shortenForm.addEventListener("submit", async (e) => {
      e.preventDefault();
      const btn = $("shorten-btn"); btn.disabled = true; btn.textContent = "Creating…";
      show($("shorten-message"), "");
      try {
        const result = await jsonp({action:"createPublic", url:$("long-url").value.trim()});
        if (!result.ok) throw new Error(result.error || "Could not create link.");
        const link = shortUrl(result.code);
        $("short-result").href = link; $("short-result").textContent = link;
        $("result-card").classList.remove("hidden");
        show($("shorten-message"), "Your short link is ready.");
      } catch (err) { show($("shorten-message"), err.message, true); }
      finally { btn.disabled = false; btn.innerHTML = 'Shorten URL <span>→</span>'; }
    });
    $("copy-result").addEventListener("click", async () => {
      const ok = await copyText($("short-result").textContent);
      $("copy-result").textContent = ok ? "Copied!" : "Copy failed";
      setTimeout(() => $("copy-result").textContent = "Copy link", 1800);
    });
  }

  const loginForm = $("login-form");
  if (loginForm) {
    loginForm.addEventListener("submit", async (e) => {
      e.preventDefault(); const btn = $("login-btn"); btn.disabled = true; btn.textContent = "Signing in…";
      try {
        const result = await postApi({action:"login", username:$("admin-username").value.trim(), password:$("admin-password").value});
        if (!result.ok) throw new Error(result.error || "Login failed.");
        sessionStorage.setItem(tokenKey, result.token);
        $("login-panel").classList.add("hidden"); $("dashboard").classList.remove("hidden");
        $("admin-password").value = ""; await loadDashboard();
      } catch (err) { show($("login-message"), err.message, true); }
      finally { btn.disabled = false; btn.textContent = "Sign in"; }
    });
    $("logout-btn").addEventListener("click", () => {
      sessionStorage.removeItem(tokenKey); $("dashboard").classList.add("hidden"); $("login-panel").classList.remove("hidden");
      show($("login-message"), "You have been logged out.");
    });
    $("link-form").addEventListener("submit", saveLink);
    $("cancel-edit").addEventListener("click", resetLinkForm);
    $("search-links").addEventListener("input", renderLinks);
    if (sessionStorage.getItem(tokenKey)) {
      $("login-panel").classList.add("hidden"); $("dashboard").classList.remove("hidden"); loadDashboard().catch(() => {
        sessionStorage.removeItem(tokenKey); $("dashboard").classList.add("hidden"); $("login-panel").classList.remove("hidden");
      });
    }
  }

  async function adminPost(action, extra={}) {
    const result = await postApi({action, token:sessionStorage.getItem(tokenKey) || "", ...extra});
    if (!result.ok && result.error === "Unauthorized") {
      sessionStorage.removeItem(tokenKey); $("dashboard").classList.add("hidden"); $("login-panel").classList.remove("hidden");
    }
    return result;
  }
  async function loadDashboard() {
    const result = await adminPost("list");
    if (!result.ok) throw new Error(result.error || "Could not load links.");
    allLinks = result.links || [];
    $("stat-links").textContent = result.stats.totalLinks;
    $("stat-clicks").textContent = result.stats.totalClicks;
    $("stat-active").textContent = result.stats.activeLinks;
    renderLinks();
  }
  function renderLinks() {
    const tbody = $("links-table"); if (!tbody) return;
    const q = ($("search-links").value || "").toLowerCase();
    const rows = allLinks.filter(x => [x.code,x.url,x.status].join(" ").toLowerCase().includes(q));
    if (!rows.length) { tbody.innerHTML = '<tr><td colspan="5">No links found.</td></tr>'; return; }
    tbody.innerHTML = "";
    rows.forEach(link => {
      const tr = document.createElement("tr");
      const values = [link.code, link.url, link.clicks, link.status];
      values.forEach((value, i) => {
        const td = document.createElement("td");
        if (i === 0) { const a = document.createElement("a"); a.href = shortUrl(link.code); a.textContent = link.code; a.target="_blank"; a.rel="noopener"; td.append(a); }
        else if (i === 1) { const a = document.createElement("a"); a.href = link.url; a.textContent = link.url; a.target="_blank"; a.rel="noopener"; a.className="destination-link"; td.append(a); }
        else td.textContent = value;
        tr.append(td);
      });
      const actions = document.createElement("td"); actions.className = "actions";
      const edit = document.createElement("button"); edit.className = "tiny-button"; edit.textContent = "Edit";
      edit.addEventListener("click", () => {
        $("edit-code").value = link.code; $("destination-url").value = link.url;
        $("custom-alias").value = link.code; $("custom-alias").disabled = true;
        $("form-heading").textContent = "Edit destination"; $("save-link-btn").textContent = "Save changes";
        $("cancel-edit").classList.remove("hidden"); window.scrollTo({top:0,behavior:"smooth"});
      });
      const toggle = document.createElement("button"); toggle.className = "tiny-button"; toggle.textContent = link.status === "Active" ? "Disable" : "Enable";
      toggle.addEventListener("click", async () => {
        const r = await adminPost("setStatus", {code:link.code,status:link.status === "Active" ? "Disabled" : "Active"});
        show($("admin-message"), r.ok ? "Link status updated." : r.error, !r.ok); if (r.ok) await loadDashboard();
      });
      const del = document.createElement("button"); del.className = "tiny-button danger"; del.textContent = "Delete";
      del.addEventListener("click", async () => {
        if (!confirm("Permanently delete " + link.code + "?")) return;
        const r = await adminPost("delete", {code:link.code});
        show($("admin-message"), r.ok ? "Link deleted." : r.error, !r.ok); if (r.ok) await loadDashboard();
      });
      actions.append(edit,toggle,del); tr.append(actions); tbody.append(tr);
    });
  }
  async function saveLink(e) {
    e.preventDefault(); const editCode = $("edit-code").value;
    const btn = $("save-link-btn"); btn.disabled = true;
    try {
      const action = editCode ? "update" : "create";
      const result = await adminPost(action, {code:editCode || $("custom-alias").value.trim(), url:$("destination-url").value.trim()});
      if (!result.ok) throw new Error(result.error || "Could not save link.");
      show($("admin-message"), editCode ? "Link updated." : "Short link created.");
      resetLinkForm(); await loadDashboard();
    } catch (err) { show($("admin-message"), err.message, true); }
    finally { btn.disabled = false; }
  }
  function resetLinkForm() {
    $("link-form").reset(); $("edit-code").value = ""; $("custom-alias").disabled = false;
    $("form-heading").textContent = "Create a short link"; $("save-link-btn").textContent = "Create link";
    $("cancel-edit").classList.add("hidden");
  }
})();