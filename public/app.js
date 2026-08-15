const app = document.getElementById("app");
const toastEl = document.getElementById("toast");
const state = {
  token: localStorage.getItem("as_token") || "",
  session: null,
  view: "home",
  data: {}
};

function toast(message) {
  toastEl.textContent = message;
  toastEl.classList.remove("hidden");
  setTimeout(() => toastEl.classList.add("hidden"), 3200);
}

async function api(method, path, body, headers = {}) {
  const res = await fetch(`/api${path}`, {
    method,
    headers: {
      "content-type": "application/json",
      authorization: state.token ? `Bearer ${state.token}` : "",
      ...headers
    },
    body: body ? JSON.stringify(body) : undefined
  });
  const json = await res.json();
  if (!res.ok || json.ok === false) throw new Error(json.error?.message || "Request failed");
  return json;
}

function money(sen) {
  return `RM ${(Number(sen || 0) / 100).toFixed(2)}`;
}

function badge(status) {
  const warn = ["paused", "pending", "preparing", "partially_allocated", "open"].includes(status);
  const danger = ["disputed", "failed", "cancelled", "missing", "not_allocated"].includes(status);
  const ok = ["active", "paid", "completed", "confirmed", "fully_allocated"].includes(status);
  const cls = danger ? "danger" : warn ? "warn" : ok ? "ok" : "";
  return `<span class="badge ${cls}">${status || "—"}</span>`;
}

function navItems() {
  const role = state.session?.user?.role_name;
  if (role === "customer") {
    return [
      ["home", "Overview"],
      ["linen", "My linen"],
      ["exchanges", "Exchanges"],
      ["billing", "Billing"],
      ["request", "Request service"]
    ];
  }
  if (role === "rider") {
    return [
      ["ops", "My exchanges"],
      ["scan", "Scan bag"]
    ];
  }
  if (role === "laundry") {
    return [
      ["laundry", "Laundry"],
      ["inventory", "Inventory"]
    ];
  }
  return [
    ["dashboard", "Dashboard"],
    ["contracts", "Contracts"],
    ["inventory", "Inventory"],
    ["ops", "Exchanges"],
    ["discrepancies", "Discrepancies"],
    ["billingAdmin", "Billing"],
    ["products", "Products"],
    ["reports", "Reports"]
  ];
}

function shell(content) {
  const user = state.session.user;
  return `
    <div class="app-shell">
      <header class="topbar">
        <div class="brand">AeroSparkle <small>Linen Lease · Making Your Day Brighter</small></div>
        <div>${user.display_name}<br><small>${user.role_label}</small></div>
      </header>
      <nav class="nav">
        ${navItems().map(([id, label]) => `<button data-view="${id}" class="${state.view === id ? "active" : ""}">${label}</button>`).join("")}
        <button data-action="logout">Sign out</button>
      </nav>
      <main class="page">${content}</main>
    </div>
  `;
}

function loginView() {
  return `
    <div class="login">
      <div class="card login-card">
        <h1>AeroSparkle</h1>
        <p>Sign in to Linen Lease. Ordinary laundry customers will not see this area until they are enrolled.</p>
        <label>Email</label>
        <input id="email" value="hotel@demo.aerosparkle.com" />
        <label>Password</label>
        <input id="password" type="password" value="demo1234" />
        <div class="row" style="margin-top:1rem">
          <button class="primary" data-action="login">Sign in</button>
        </div>
        <p class="muted">Demo: hotel@demo.aerosparkle.com · admin@aerosparkle.com · rider@aerosparkle.com · laundry@aerosparkle.com</p>
      </div>
    </div>
  `;
}

function customerHome() {
  const d = state.data.overview || {};
  const next = d.next_exchange;
  return `
    <div class="grid cols-2">
      <div class="card">
        <h2>Your linen</h2>
        <p>${d.contracts?.[0]?.location_name || "No active lease"} · ${d.contracts?.[0]?.code || ""}</p>
        <div class="kpi">${d.balances?.reduce((s, b) => s + (b.currently_assigned || 0), 0) || 0} pieces with you</div>
      </div>
      <div class="card">
        <h2>Next exchange</h2>
        <p>${next ? `${next.scheduled_date} ${next.scheduled_time}` : "None scheduled"}</p>
        <div>${next ? badge(next.status) : ""}</div>
      </div>
      <div class="card">
        <h2>Charges</h2>
        <div class="kpi">${d.outstanding_label || "RM 0.00"}</div>
        <p>Outstanding</p>
      </div>
      <div class="card">
        <h2>Confirm exchange</h2>
        ${(d.outstanding_confirmations || []).map((c) => `
          <p>Please confirm your latest exchange.</p>
          <div class="row">
            <button class="primary" data-action="confirm" data-id="${c.id}">Confirm</button>
            <button class="danger" data-action="dispute" data-id="${c.id}">Dispute</button>
          </div>
        `).join("") || "<p>No outstanding confirmations.</p>"}
      </div>
    </div>
  `;
}

function customerLinen() {
  const rows = state.data.overview?.balances || [];
  return `
    <div class="card">
      <h2>My linen</h2>
      <table>
        <thead><tr><th>Item</th><th>Leased</th><th>Currently assigned</th><th>Missing</th><th>Variance</th></tr></thead>
        <tbody>
          ${rows.map((r) => `
            <tr>
              <td>${r.product_name}<br><span class="muted">${r.sku}</span></td>
              <td>${r.contracted}</td>
              <td>${r.currently_assigned}</td>
              <td>${r.missing}</td>
              <td class="variance ${r.variance < 0 ? "neg" : r.variance > 0 ? "pos" : ""}">${r.variance}</td>
            </tr>
          `).join("")}
        </tbody>
      </table>
    </div>
  `;
}

function exchangeTable(jobs, customer = false) {
  return `
    <div class="card">
      <h2>${customer ? "Upcoming & history" : "Exchange operations"}</h2>
      <table>
        <thead><tr><th>Exchange</th><th>When</th><th>Type</th><th>Status</th><th>Collected / delivered</th><th></th></tr></thead>
        <tbody>
          ${(jobs || []).map((j) => `
            <tr>
              <td>${j.code}<br><span class="muted">${j.customer_name || ""} ${j.location_name || ""}</span></td>
              <td>${j.scheduled_date} ${j.scheduled_time}</td>
              <td>${j.type}</td>
              <td>${badge(j.status)} ${j.allocation_status && j.allocation_status !== "fully_allocated" ? badge(j.allocation_status) : ""}</td>
              <td>${(j.items || []).map((i) => `${i.product_name}: ${i.actual_collect ?? "—"} / ${i.actual_deliver ?? "—"}`).join("<br>")}</td>
              <td>${customer ? "" : opButtons(j)}</td>
            </tr>
          `).join("")}
        </tbody>
      </table>
    </div>
  `;
}

function opButtons(job) {
  const role = state.session.user.role_name;
  if (role === "rider") {
    return `
      <div class="row">
        <button class="ghost" data-action="arrive" data-id="${job.id}">Arrive</button>
        <button class="ghost" data-action="collect" data-id="${job.id}">Collect</button>
        <button class="ghost" data-action="deliver" data-id="${job.id}">Deliver</button>
        <button class="primary" data-action="handover" data-id="${job.id}">Ask confirm</button>
        <button class="ghost" data-action="return" data-id="${job.id}">Return</button>
      </div>
    `;
  }
  return `
    <div class="row">
      <button class="ghost" data-action="allocate" data-id="${job.id}">Reserve stock</button>
      <button class="ghost" data-action="start" data-id="${job.id}">Dispatch</button>
      <button class="primary" data-action="reconcile" data-id="${job.id}">Complete</button>
    </div>
  `;
}

function billingView() {
  const d = state.data.billing || {};
  return `
    <div class="grid cols-2">
      <div class="card">
        <h2>Charges</h2>
        <table>
          <thead><tr><th>Charge</th><th>Type</th><th>Amount</th><th></th></tr></thead>
          <tbody>
            ${(d.charges || []).map((c) => `
              <tr>
                <td>${c.code}<br><span class="muted">${c.description}</span></td>
                <td>${c.type}</td>
                <td>${c.amount_label}</td>
                <td>${c.status === "pending" && c.amount_sen > 0 ? `<button class="primary" data-action="pay" data-id="${c.id}">Pay</button>` : badge(c.status)}</td>
              </tr>
            `).join("")}
          </tbody>
        </table>
      </div>
      <div class="card">
        <h2>Receipts</h2>
        ${(d.receipts || []).map((r) => `<p>${r.number} · ${r.amount_label}</p>`).join("") || "<p>No receipts yet.</p>"}
      </div>
    </div>
  `;
}

function requestView() {
  return `
    <div class="card">
      <h2>Request service</h2>
      <label>Type</label>
      <select id="req-type">
        <option value="emergency_top_up">Emergency top-up</option>
        <option value="extra_exchange">Extra exchange</option>
        <option value="additional_linen">Additional linen</option>
        <option value="reduce_linen">Reduce linen</option>
        <option value="report_missing">Report missing</option>
        <option value="report_damaged">Report damaged</option>
        <option value="contact_support">Contact support</option>
      </select>
      <label>Notes</label>
      <textarea id="req-notes" rows="3"></textarea>
      <div class="row" style="margin-top:1rem"><button class="primary" data-action="request">Submit request</button></div>
    </div>
  `;
}

function dashboardView() {
  const k = state.data.dashboard?.kpis || {};
  const items = [
    ["Active lease customers", k.active_lease_customers],
    ["Linen units owned", k.linen_units_owned],
    ["Clean inventory", k.clean_inventory],
    ["At customers", k.at_customers],
    ["In transit", k.in_transit],
    ["In laundry", k.in_laundry],
    ["Lost", k.lost],
    ["Damaged", k.damaged],
    ["Utilization %", k.utilization_pct],
    ["Exchanges today", k.exchanges_today],
    ["Overdue", k.exchanges_overdue],
    ["Shortages", k.inventory_shortages],
    ["Open discrepancies", k.unresolved_discrepancies],
    ["MRR", money(k.monthly_recurring_revenue_sen)]
  ];
  return `<div class="grid cols-4">${items.map(([l, v]) => `<div class="card"><div class="muted">${l}</div><div class="kpi">${v ?? 0}</div></div>`).join("")}</div>`;
}

function inventoryView() {
  const d = state.data.inventory || {};
  return `
    <div class="card">
      <h2>Inventory</h2>
      <p class="muted">Owned ${d.snapshot?.owned || 0} · Clean ${d.snapshot?.warehouse_clean || 0} · At customers ${d.snapshot?.at_customer || 0}</p>
      <table>
        <thead><tr><th>SKU</th><th>Product</th><th>Owned</th><th>Clean</th><th>Reserved</th><th>At customer</th></tr></thead>
        <tbody>
          ${(d.products || []).map((p) => `<tr><td>${p.sku}</td><td>${p.name}</td><td>${p.owned}</td><td>${p.clean}</td><td>${p.reserved}</td><td>${p.at_customer}</td></tr>`).join("")}
        </tbody>
      </table>
    </div>
  `;
}

function contractsView() {
  return `
    <div class="card">
      <h2>Contracts</h2>
      <table>
        <thead><tr><th>Contract</th><th>Customer</th><th>Location</th><th>Status</th><th>Recurring</th></tr></thead>
        <tbody>
          ${(state.data.contracts || []).map((c) => `
            <tr>
              <td>${c.code}</td>
              <td>${c.customer_name}</td>
              <td>${c.location_name}</td>
              <td>${badge(c.status)}</td>
              <td>${c.recurring_charge_label}</td>
            </tr>
          `).join("")}
        </tbody>
      </table>
    </div>
  `;
}

function productsView() {
  return `
    <div class="card">
      <h2>Linen products</h2>
      <table>
        <thead><tr><th>SKU</th><th>Name</th><th>Category</th><th>Lease</th><th>Replace</th><th></th></tr></thead>
        <tbody>
          ${(state.data.products || []).map((p) => `
            <tr>
              <td>${p.sku}</td><td>${p.name} ${p.size} ${p.colour}</td><td>${p.category_name}</td>
              <td>${money(p.default_lease_price_sen)}</td><td>${money(p.replacement_price_sen)}</td>
              <td>${p.is_active ? `<button class="ghost" data-action="archive" data-id="${p.id}">Archive</button>` : badge("inactive")}</td>
            </tr>
          `).join("")}
        </tbody>
      </table>
    </div>
  `;
}

function discrepanciesView() {
  return `
    <div class="card">
      <h2>Discrepancies</h2>
      <table>
        <thead><tr><th>ID</th><th>Expected</th><th>Actual</th><th>Diff</th><th>Status</th><th></th></tr></thead>
        <tbody>
          ${(state.data.discrepancies || []).map((d) => `
            <tr>
              <td>${d.code}</td><td>${d.expected_qty}</td><td>${d.actual_qty}</td>
              <td class="variance ${d.difference < 0 ? "neg" : ""}">${d.difference}</td>
              <td>${badge(d.status)}</td>
              <td>${d.status === "open" ? `<button class="ghost" data-action="investigate" data-id="${d.id}">Investigate</button>` : ""}</td>
            </tr>
          `).join("")}
        </tbody>
      </table>
    </div>
  `;
}

function reportsView() {
  const f = state.data.reports?.financial || {};
  return `
    <div class="grid cols-2">
      <div class="card">
        <h2>Financial</h2>
        <p>Paid ${money(f.paid_sen)} · Outstanding ${money(f.outstanding_sen)}</p>
        <p>Lease ${money(f.lease_revenue_sen)} · Replacement ${money(f.replacement_charges_sen)}</p>
      </div>
      <div class="card">
        <h2>Product utilization</h2>
        ${(state.data.reports?.products || []).map((p) => `<p>${p.name}: ${p.utilization_pct}% used · loss ${p.loss_rate_pct}%</p>`).join("")}
      </div>
    </div>
  `;
}

function laundryView() {
  return `
    <div class="card">
      <h2>Laundry processing</h2>
      <p>Advance dirty linen through wash stages. Inventory never skips the ledger.</p>
      <label>Product id</label>
      <input id="laundry-product" placeholder="prd_..." />
      <label>Quantity</label>
      <input id="laundry-qty" type="number" value="10" />
      <label>From stage</label>
      <select id="laundry-stage">
        <option>at_laundry</option><option>washing</option><option>drying</option><option>finishing</option><option>qc</option>
      </select>
      <div class="row" style="margin-top:1rem"><button class="primary" data-action="laundry">Advance</button></div>
    </div>
  `;
}

function scanView() {
  return `
    <div class="card">
      <h2>Scan bag</h2>
      <label>Bag code</label>
      <input id="bag-code" placeholder="LB-000001" />
      <div class="row" style="margin-top:1rem"><button class="primary" data-action="scan">Scan / register</button></div>
    </div>
  `;
}

async function load() {
  if (!state.token) {
    app.innerHTML = loginView();
    bind();
    return;
  }
  try {
    state.session = await api("GET", "/session");
    if (!state.session.feature?.linen_lease && state.session.user.role_name === "customer") {
      app.innerHTML = shell(`<div class="card"><h2>Linen Lease</h2><p>This account is not enrolled yet.</p></div>`);
      bind();
      return;
    }
    const role = state.session.user.role_name;
    if (role === "customer") {
      state.data.overview = await api("GET", "/linen/me");
      state.data.billing = await api("GET", "/linen/me/billing");
      state.data.jobs = (await api("GET", "/linen/exchanges")).jobs;
    } else if (role === "rider") {
      state.data.jobs = (await api("GET", "/linen/exchanges")).jobs;
    } else if (role === "laundry") {
      state.data.inventory = await api("GET", "/linen/inventory");
    } else {
      state.data.dashboard = await api("GET", "/linen/admin/dashboard");
      state.data.contracts = (await api("GET", "/linen/contracts")).contracts;
      state.data.inventory = await api("GET", "/linen/inventory");
      state.data.jobs = (await api("GET", "/linen/exchanges")).jobs;
      state.data.products = (await api("GET", "/linen/products")).products;
      state.data.discrepancies = (await api("GET", "/linen/discrepancies")).discrepancies;
      state.data.reports = await api("GET", "/linen/reports");
    }
    render();
  } catch (error) {
    if (String(error.message).includes("Sign in")) {
      state.token = "";
      localStorage.removeItem("as_token");
      app.innerHTML = loginView();
      bind();
      return;
    }
    toast(error.message);
  }
}

function render() {
  const role = state.session.user.role_name;
  let content = "";
  if (role === "customer") {
    content = {
      home: customerHome(),
      linen: customerLinen(),
      exchanges: exchangeTable(state.data.jobs, true),
      billing: billingView(),
      request: requestView()
    }[state.view] || customerHome();
  } else if (role === "rider") {
    content = state.view === "scan" ? scanView() : exchangeTable(state.data.jobs);
  } else if (role === "laundry") {
    content = state.view === "inventory" ? inventoryView() : laundryView();
  } else {
    content = {
      dashboard: dashboardView(),
      contracts: contractsView(),
      inventory: inventoryView(),
      ops: exchangeTable(state.data.jobs),
      discrepancies: discrepanciesView(),
      billingAdmin: `<div class="card"><h2>Billing</h2><button class="primary" data-action="generate-billing">Generate this month's lease charges</button></div>`,
      products: productsView(),
      reports: reportsView()
    }[state.view] || dashboardView();
  }
  app.innerHTML = shell(content + `<p class="footer-note">Feature-flagged linen lease service. Existing laundry bookings and payments are unchanged.</p>`);
  bind();
}

function bind() {
  app.querySelectorAll("[data-view]").forEach((btn) => {
    btn.onclick = () => {
      state.view = btn.dataset.view;
      render();
    };
  });
  app.querySelectorAll("[data-action]").forEach((btn) => {
    btn.onclick = () => handleAction(btn.dataset.action, btn.dataset.id);
  });
}

async function handleAction(action, id) {
  try {
    if (action === "login") {
      const email = document.getElementById("email").value;
      const password = document.getElementById("password").value;
      const result = await api("POST", "/auth/local", { email, password });
      state.token = result.token;
      localStorage.setItem("as_token", result.token);
      state.view = result.session.user.role_name === "customer" ? "home" : "dashboard";
      if (result.session.user.role_name === "rider") state.view = "ops";
      await load();
      return;
    }
    if (action === "logout") {
      state.token = "";
      localStorage.removeItem("as_token");
      state.session = null;
      await load();
      return;
    }
    if (action === "confirm") await api("POST", "/linen/handover/respond", { confirmation_id: id, action: "confirm" });
    if (action === "dispute") await api("POST", "/linen/handover/respond", { confirmation_id: id, action: "dispute", reason: "wrong_quantity" });
    if (action === "pay") {
      const batch = await api("POST", "/payments/batches", { charge_ids: [id] });
      await api("POST", "/payments/mock-pay", { payment_id: batch.payment.id });
      toast("Payment successful");
    }
    if (action === "request") {
      await api("POST", "/linen/requests", {
        type: document.getElementById("req-type").value,
        notes: document.getElementById("req-notes").value
      });
      toast("Request submitted for admin review");
    }
    if (action === "allocate") await api("POST", `/linen/exchanges/${id}/allocate`);
    if (action === "start") await api("POST", `/linen/exchanges/${id}/start`);
    if (action === "arrive") await api("POST", `/linen/exchanges/${id}/arrive`);
    if (action === "collect" || action === "deliver") {
      const job = await api("GET", `/linen/exchanges/${id}`);
      const items = job.job.items.map((i) => ({
        product_id: i.product_id,
        quantity: action === "collect" ? i.expected_collect : i.expected_deliver
      }));
      await api("POST", `/linen/exchanges/${id}/${action}`, { items });
    }
    if (action === "handover") await api("POST", `/linen/exchanges/${id}/handover`, {});
    if (action === "return") await api("POST", `/linen/exchanges/${id}/return`);
    if (action === "reconcile") await api("POST", `/linen/exchanges/${id}/reconcile`);
    if (action === "archive") await api("POST", `/linen/products/${id}/archive`);
    if (action === "investigate") await api("POST", `/linen/discrepancies/${id}/resolve`, { status: "investigating" });
    if (action === "generate-billing") {
      const now = new Date();
      const start = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}-01`;
      await api("POST", "/linen/billing/generate", { period_start: start, period_end: start });
      toast("Recurring charges generated");
    }
    if (action === "laundry") {
      await api("POST", "/linen/laundry/process", {
        product_id: document.getElementById("laundry-product").value,
        quantity: Number(document.getElementById("laundry-qty").value),
        from_stage: document.getElementById("laundry-stage").value
      });
    }
    if (action === "scan") {
      const bag = await api("POST", "/linen/bags/scan", { code: document.getElementById("bag-code").value });
      toast(`Bag ${bag.bag.code}`);
    }
    await load();
  } catch (error) {
    toast(error.message);
  }
}

load();
