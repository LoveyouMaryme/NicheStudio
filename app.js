const $ = (id) => document.getElementById(id);
const sql = await initSqlJs({
  locateFile: (f) => "https://cdn.jsdelivr.net/npm/sql.js@1.13.0/dist/" + f,
});
let db,
  page = "overview",
  selected = null,
  queue = new Map(),
  filter = "",
  status = new Set();
const q = (s, a = []) => {
  const st = db.prepare(s);
  try {
    st.bind(a);
    const out = [];
    while (st.step()) out.push(st.getAsObject());
    return out;
  } finally {
    st.free();
  }
};
const has = (t) =>
  q("SELECT 1 FROM sqlite_master WHERE name=?", [t]).length > 0;
const rows = (t, s = "", a = []) =>
  has(t) ? q("SELECT * FROM " + t + " " + s, a) : [];
const campaign = () => $("campaign").value,
  day = () => $("day").value;
const fmt = (n) =>
  n == null
    ? "Not available"
    : Number(n).toLocaleString(undefined, { maximumFractionDigits: 2 });
function el(p, t, v, c) {
  const e = document.createElement(t);
  if (v != null) e.textContent = v;
  if (c) e.className = c;
  p.append(e);
  return e;
}
function button(p, label, fn) {
  const b = el(p, "button", label);
  b.onclick = fn;
  return b;
}
function opts(e, items) {
  e.replaceChildren();
  for (const [v, l] of items) {
    const o = el(e, "option", l);
    o.value = v;
  }
}
function card(p, label, value) {
  const e = el(p, "div", null, "card");
  el(e, "div", label, "muted");
  el(e, "div", value, "metric");
}
function link(p, title, url) {
  const a = el(p, "a", title);
  a.href = url;
  a.target = "_blank";
  a.rel = "noopener noreferrer";
}
function table(p, headers, data) {
  const wrap = el(p, "div", null, "scroll"),
    t = el(wrap, "table"),
    h = el(t, "tr");
  headers.forEach((x) => el(h, "th", x));
  for (const row of data) {
    const tr = el(t, "tr");
    row.forEach((x) => el(tr, "td", x ?? "Not available"));
  }
}
function members() {
  const c = campaign(),
    m = rows("campaign_channels", "WHERE campaign_id=?", [c]),
    meta = new Map(rows("channels").map((r) => [r.channel_id, r])),
    rel = new Map(
      rows("campaign_channel_relevance", "WHERE campaign_id=?", [c]).map(
        (r) => [r.channel_id, r],
      ),
    ),
    ev = rows("contextual_discovery_evidence", "WHERE campaign_id=?", [c]);
  const avatars = new Map(
    rows("channel_avatars").map((r) => [r.channel_id, r]),
  );
  return m.map((r) => ({
    ...meta.get(r.channel_id),
    displayMeta: avatars.get(r.channel_id),
    ...r,
    ...rel.get(r.channel_id),
    evidence: ev.filter((e) => e.candidate_id === r.channel_id),
    name:
      avatars.get(r.channel_id)?.channel_title ||
      meta.get(r.channel_id)?.title ||
      ev.find((e) => e.candidate_id === r.channel_id)?.channel_title ||
      "Channel name pending",
  }));
}
function videos() {
  const ids = new Set(
    members()
      .filter((r) => r.status === "active")
      .map((r) => r.channel_id),
  );
  return rows("video_intelligence", "WHERE snapshot_day=?", [day()]).filter(
    (r) => ids.has(r.channel_id),
  );
}
function creatorVideos(id) {
  const all = rows(
    "video_intelligence",
    "WHERE channel_id=? AND snapshot_day<=? ORDER BY snapshot_day DESC",
    [id, day()],
  );
  const latest = all[0]?.snapshot_day;
  return all.filter((v) => v.snapshot_day === latest);
}
function creatorStats(id) {
  return rows(
    "channel_intelligence",
    "WHERE channel_id=? AND snapshot_day<=? ORDER BY snapshot_day DESC LIMIT 1",
    [id, day()],
  )[0];
}
const performanceLabels = {
  positive: "Positive",
  normal: "Normal",
  negative: "Negative",
  too_recent: "Too recent",
  insufficient_evidence: "Insufficient evidence",
};
const performanceKey = (r) =>
  Object.hasOwn(performanceLabels, r.outlier_classification)
    ? r.outlier_classification
    : "insufficient_evidence";
const compact = (n) =>
  n == null
    ? "Not available"
    : Intl.NumberFormat(undefined, {
        notation: "compact",
        maximumFractionDigits: 1,
      }).format(n);
function distribution(p, vs, options = {}) {
  const panel = el(p, "section", null, "card outlier-panel"),
    head = el(panel, "div", null, "outlier-head");
  el(head, "h3", "Outlier analysis");
  if (options.channel) {
    const values = vs
        .map((v) => v.views)
        .filter((v) => typeof v === "number" && Number.isFinite(v))
        .sort((a, b) => a - b),
      m = values.length >> 1;
    const median = values.length
      ? (values[m] + values[(values.length - 1) >> 1]) / 2
      : null;
    const label = el(
      head,
      "strong",
      "Channel median views: " + compact(median),
    );
    label.title =
      "Median of collected videos in this snapshot. Individual outlier scores use age-group peer medians.";
  }
  el(head, "span", vs.length + " videos", "muted");
  const chosen = new Set(options.initialKeys || []),
    buttons = new Map();
  function refresh() {
    for (const [k, b] of buttons) {
      b.setAttribute("aria-pressed", String(chosen.has(k)));
      b.classList.toggle("dimmed", chosen.size > 0 && !chosen.has(k));
    }
    options.onFilter?.(chosen);
  }
  if (options.onFilter)
    button(head, "Reset", () => {
      chosen.clear();
      refresh();
    });
  if (!vs.length) {
    el(panel, "p", "No collected performance yet", "muted");
    return;
  }
  const bar = el(panel, "div", null, "outlier-bar");
  for (const [k, label] of Object.entries(performanceLabels)) {
    const n = vs.filter((r) => performanceKey(r) === k).length;
    if (!n) continue;
    const pct = (n / vs.length) * 100;
    const b = el(
      bar,
      options.onFilter ? "button" : "span",
      pct.toFixed(1) + "%",
      "outlier-segment perf-" + k,
    );
    b.style.flexGrow = String(n);
    b.title = label + ": " + n + " videos (" + pct.toFixed(1) + "%)";
    b.setAttribute("aria-label", b.title);
    if (options.onFilter) {
      b.type = "button";
      buttons.set(k, b);
      b.onclick = () => {
        chosen.has(k) ? chosen.delete(k) : chosen.add(k);
        refresh();
      };
    }
  }
  if (options.onFilter) refresh();
}
function video(p, r) {
  const key = performanceKey(r),
    a = el(p, "article", null, "video-card perf-" + key);
  a.title = r.outlier_classification
    ? performanceLabels[key]
    : "Discovery evidence only";
  const thumb = el(a, "div", null, "video-thumb");
  if (/^[A-Za-z0-9_-]{11}$/.test(r.video_id)) {
    const img = el(thumb, "img");
    img.src = "https://i.ytimg.com/vi/" + r.video_id + "/mqdefault.jpg";
    img.alt = "Video thumbnail";
    img.loading = "lazy";
    img.referrerPolicy = "no-referrer";
    img.width = 320;
    img.height = 180;
    img.onerror = () => img.remove();
  }
  if (r.outlier_score == null) {
    const badge = el(thumb, "span", "×", "video-multiplier");
    badge.title = "Baseline unavailable";
    badge.setAttribute("aria-label", "Baseline unavailable");
  } else if (key === "positive" || key === "negative") {
    const badge = el(
      thumb,
      "span",
      fmt(r.outlier_score) + "×",
      "video-multiplier",
    );
    badge.title = performanceLabels[key] + " · age-group peer baseline";
  }
  if (
    new Set(
      rows("video_statistics", "WHERE video_id=?", [r.video_id])
        .filter(
          (v) =>
            v.view_count != null &&
            Number.isFinite(Number(v.view_count)) &&
            Number.isFinite(Date.parse(v.collected_at)),
        )
        .map((v) => Date.parse(v.collected_at)),
    ).size >= 2
  ) {
    const b = button(thumb, "↗", () => navigate("video-detail", r.video_id));
    b.className = "video-growth-icon";
    b.title = "View video analytics";
    b.setAttribute("aria-label", "View video analytics");
  }
  if (r.views != null)
    el(thumb, "span", compact(r.views) + " views", "video-views");
  const url =
    "https://www.youtube.com/watch?v=" + encodeURIComponent(r.video_id);
  const titleButton = el(
    a,
    "a",
    r.title || r.video_title || r.video_id,
    "video-title-link",
  );
  titleButton.href = url;
  titleButton.target = "_blank";
  titleButton.rel = "noopener noreferrer";
  thumb.onclick = (e) => {
    if (!e.target.closest("button,a"))
      window.open(url, "_blank", "noopener,noreferrer");
  };
  if (!r.outlier_classification) el(a, "p", "Discovery evidence only", "muted");
}
const performancePreferences = new Map();
function performanceVideos(p, vs, channel = false) {
  const key = JSON.stringify([campaign(), channel ? selected : page]);
  if (!performancePreferences.has(key))
    performancePreferences.set(key, { keys: new Set(), sort: "newest" });
  const prefs = performancePreferences.get(key);
  const section = el(p, "section", null, "performance-section");
  const panel = el(section, "div"),
    head = el(section, "div", null, "outlier-head");
  el(head, "h3", "Videos");
  const sort = el(head, "select");
  sort.setAttribute("aria-label", "Sort videos");
  opts(sort, [
    ["newest", "Newest"],
    ["views", "Most views"],
    ["score", "Highest multiplier"],
    ["low", "Lowest multiplier"],
  ]);
  const grid = el(section, "div", null, "performance-grid");
  sort.value = prefs.sort;
  let selectedKeys = new Set(prefs.keys);
  function draw() {
    grid.replaceChildren();
    const list = vs.filter(
      (v) => !selectedKeys.size || selectedKeys.has(performanceKey(v)),
    );
    list.sort((a, b) =>
      sort.value === "views"
        ? (b.views ?? -1) - (a.views ?? -1)
        : sort.value === "score"
          ? (b.outlier_score ?? -Infinity) - (a.outlier_score ?? -Infinity)
          : sort.value === "low"
            ? (a.outlier_score ?? Infinity) - (b.outlier_score ?? Infinity)
            : (a.age_days ?? Infinity) - (b.age_days ?? Infinity),
    );
    for (const v of list) video(grid, v);
    if (!list.length) el(grid, "p", "No matching videos", "muted");
  }
  sort.onchange = () => {
    prefs.sort = sort.value;
    draw();
  };
  distribution(panel, vs, {
    channel,
    initialKeys: prefs.keys,
    onFilter: (keys) => {
      selectedKeys = new Set(keys);
      prefs.keys = new Set(keys);
      draw();
    },
  });
  draw();
}
function review(p, r) {
  const a = el(p, "article");
  el(a, "h3", "Review creator");
  const s = el(a, "select");
  opts(s, [
    ["approve", "Approve"],
    ["curious", "Curious"],
    ["reject", "Reject"],
  ]);
  const reason = el(a, "textarea");
  reason.placeholder = "Reason for decision";
  const key = campaign() + ":" + r.channel_id;
  const old = queue.get(key);
  if (old) {
    s.value = old.decision;
    reason.value = old.reason;
  }
  button(a, "Queue decision", () => {
    queue.set(key, {
      campaign_id: campaign(),
      channel_id: r.channel_id,
      decision: s.value,
      reason: reason.value,
    });
    $("export").textContent = "Export reviews (" + queue.size + ")";
    render();
  });
  if (old) el(a, "p", "Queued: " + old.decision, "good");
}
function profile(p, r) {
  const back = button(p, "←", () => {
    if (history.state?.selected) history.back();
    else navigate("creators");
  });
  back.setAttribute("aria-label", "Back to catalog");
  el(p, "h2", r.name);
  link(
    p,
    "Open YouTube channel",
    "https://www.youtube.com/channel/" + encodeURIComponent(r.channel_id),
  );
  growthPage(p, [r], r, true);
  const g = el(p, "div", null, "grid");
  card(g, "Status", r.status);
  card(
    g,
    "Relevance",
    r.relevance_percent == null ? "Not scored" : fmt(r.relevance_percent) + "%",
  );
  card(
    g,
    "Evidence coverage",
    r.confidence_percent == null
      ? "Not scored"
      : fmt(r.confidence_percent) + "%",
  );
  card(g, "Evidence videos", fmt(r.evidence_videos));
  let dimensions = {};
  try {
    dimensions = JSON.parse(r.dimensions || "{}");
  } catch {}
  el(p, "h3", "Dimension match");
  table(
    p,
    ["Dimension", "Evidence match"],
    Object.entries(dimensions).map(([k, v]) => [k, fmt(v * 100) + "%"]),
  );
  el(p, "h3", "Discovery history");
  const events = rows("discovery_events", "WHERE campaign_id=?", [campaign()]);
  const hits = rows("discovery_event_hits").filter(
    (h) => h.candidate_id === r.channel_id,
  );
  table(
    p,
    ["Mode", "Query", "Source", "Date"],
    events
      .filter((e) => hits.some((h) => h.event_id === e.event_id))
      .map((e) => [e.mode, e.query, e.source_id, e.observed_at]),
  );
  el(p, "h3", "Matching videos");
  const unique = new Map(r.evidence.map((e) => [e.video_id, e]));
  for (const e of unique.values()) video(p, e);
  el(p, "h3", "Content performance");
  const vs = creatorVideos(r.channel_id);
  el(
    p,
    "p",
    vs.length
      ? "Performance snapshot: " + vs[0].snapshot_day
      : "No collected performance yet",
    "muted",
  );
  performanceVideos(p, vs, true);
  review(p, r);
}
let growthMetric = "subscribers",
  growthRange = "30",
  growthMode = "absolute",
  growthStatus = "all",
  growthChosen = null;
function chartHover(svg, point, label) {
  if (!svg._hoverPoints) {
    svg._hoverPoints = [];
    let tip = null;
    const hide = () => {
      tip?.remove();
      tip = null;
    };
    const show = (p) => {
      hide();
      tip = document.createElement("div");
      tip.textContent = p.label;
      Object.assign(tip.style, {
        position: "fixed",
        zIndex: "2147483647",
        background: "#203c34",
        color: "white",
        padding: "10px 14px",
        borderRadius: "8px",
        fontSize: "13px",
        pointerEvents: "none",
        boxShadow: "0 2px 8px #0003",
      });
      document.body.append(tip);
      const b = p.point.getBoundingClientRect(),
        t = tip.getBoundingClientRect();
      tip.style.left =
        Math.max(
          4,
          Math.min(
            innerWidth - t.width - 4,
            b.left + b.width / 2 - t.width / 2,
          ),
        ) + "px";
      tip.style.top = Math.max(4, b.top - t.height - 8) + "px";
    };
    const move = (e) => {
      const nearest = svg._hoverPoints.reduce((best, p) => {
        const b = p.point.getBoundingClientRect(),
          d = Math.abs(e.clientX - b.left - b.width / 2);
        return !best || d < best.d ? { p, d } : best;
      }, null);
      if (nearest) show(nearest.p);
    };
    svg.addEventListener("pointermove", move);
    svg.addEventListener("pointerdown", move);
    svg.addEventListener("pointerleave", hide);
    svg.addEventListener("focusout", hide);
    svg._showPoint = show;
    svg.style.pointerEvents = "all";
    const bg = document.createElementNS(svg.namespaceURI, "rect");
    bg.setAttribute("width", "100%");
    bg.setAttribute("height", "100%");
    bg.setAttribute("fill", "transparent");
    bg.setAttribute("pointer-events", "all");
    svg.prepend(bg);
  }
  const p = { point, label };
  svg._hoverPoints.push(p);
  point.setAttribute("tabindex", "0");
  point.addEventListener("focus", () => svg._showPoint(p));
}
function growthPage(p, ms, embeddedTarget = null, embedded = false) {
  el(p, embedded ? "h3" : "h2", "Channel growth");
  const target = embeddedTarget || ms.find((r) => r.channel_id === selected);
  if (target && !embedded) {
    button(p, "← Back", () => history.back());
    el(p, "h3", target.name);
  }
  const bar = el(p, "div", null, "toolbar");
  function control(label, items, value, fn) {
    const l = el(bar, "label", label),
      s = el(l, "select");
    opts(s, items);
    s.value = value;
    s.onchange = () => {
      fn(s.value);
      render();
    };
  }
  control(
    "Metric",
    [
      ["subscribers", "Subscribers"],
      ["views", "Total channel views"],
    ],
    growthMetric,
    (x) => (growthMetric = x),
  );
  control(
    "Period",
    ["7", "14", "30", "90", "all"].map((x) => [
      x,
      x === "all" ? "All history" : x + " days",
    ]),
    growthRange,
    (x) => (growthRange = x),
  );
  control(
    "Display",
    [
      ["absolute", "Actual counts"],
      ["relative", "Change (%)"],
    ],
    growthMode,
    (x) => (growthMode = x),
  );
  if (!target)
    control(
      "Status",
      [
        ["active", "Active"],
        ["all", "All statuses"],
        ["paused", "Paused"],
        ["candidate", "Candidate"],
        ["curious", "Curious"],
        ["rejected", "Canceled"],
        ["expired", "Expired"],
      ],
      growthStatus,
      (x) => {
        growthStatus = x;
        growthChosen = null;
      },
    );
  const eligible = target
    ? [target]
    : ms.filter((r) => growthStatus === "all" || r.status === growthStatus);
  const end = Date.now(),
    start =
      growthRange === "all" ? -Infinity : end - Number(growthRange) * 86400000;
  const raw = rows("channel_statistics"),
    fields = raw.length ? Object.keys(raw[0]) : [],
    dateField = [
      "observed_at",
      "snapshot_day",
      "observed_date",
      "collected_at",
      "snapshot_date",
    ].find((k) => fields.includes(k)),
    metricField = (
      growthMetric === "views"
        ? ["view_count", "views", "total_views"]
        : ["subscriber_count", "subscribers"]
    ).find((k) => fields.includes(k));
  const fallback =
      growthMetric === "subscribers" ? rows("channel_intelligence") : [],
    source = dateField && metricField ? raw : fallback;
  const dkey = dateField && metricField ? dateField : "snapshot_day",
    mkey = dateField && metricField ? metricField : "subscribers";
  const series = eligible.map((r) => {
    const byDay = new Map();
    for (const v of source) {
      if (
        v.channel_id !== r.channel_id ||
        v[mkey] == null ||
        !Number.isFinite(Number(v[mkey]))
      )
        continue;
      const date = String(v[dkey] || ""),
        t = Date.parse(date);
      if (!Number.isFinite(t) || t < start || t > end) continue;
      const old = byDay.get(date);
      if (!old || String(v[dkey]) >= old.stamp)
        byDay.set(date, {
          date,
          t,
          value: Number(v[mkey]),
          stamp: String(v[dkey]),
        });
    }
    const points = [...byDay.values()].sort((a, b) => a.t - b.t);
    const first = points[0],
      last = points.at(-1),
      delta = points.length > 1 ? last.value - first.value : null,
      pct =
        delta != null && first.value > 0 ? (100 * delta) / first.value : null;
    return { ...r, points, first, last, delta, pct };
  });
  if (!target) {
    const picker = el(p, "div", null, "growth-picker");
    button(picker, "Select all", () => {
      growthChosen = null;
      render();
    });
    button(picker, "Clear", () => {
      growthChosen = new Set();
      render();
    });
    for (const r of series) {
      const l = el(picker, "label"),
        c = el(l, "input");
      c.type = "checkbox";
      c.checked = growthChosen === null || growthChosen.has(r.channel_id);
      c.onchange = () => {
        if (growthChosen === null)
          growthChosen = new Set(series.map((x) => x.channel_id));
        c.checked
          ? growthChosen.add(r.channel_id)
          : growthChosen.delete(r.channel_id);
        render();
      };
      el(l, "span", r.name);
    }
  }
  const visible = series.filter(
    (r) => target || growthChosen === null || growthChosen.has(r.channel_id),
  );
  el(
    p,
    "p",
    "Observed channel totals through " +
      new Date(end).toISOString().slice(0, 10) +
      ". Changes use the first and last available observations within the selected period; missing history is not estimated.",
    "muted",
  );
  const colors = [
    "#387d65",
    "#bb7842",
    "#597eb2",
    "#a05c96",
    "#8b883c",
    "#507e85",
  ];
  const lines = visible
    .map((r, i) => ({
      ...r,
      color: colors[i % colors.length],
      plot: r.points
        .filter((v) => growthMode !== "relative" || r.first.value > 0)
        .map((v) => ({
          ...v,
          y:
            growthMode === "relative"
              ? (100 * (v.value - r.first.value)) / r.first.value
              : v.value,
        })),
    }))
    .filter((r) => r.plot.length);
  if (lines.length) {
    const points = lines.flatMap((r) => r.plot),
      xmin = Math.min(...points.map((v) => v.t)),
      xmax = Math.max(...points.map((v) => v.t)),
      ymin = Math.min(...points.map((v) => v.y)),
      ymax = Math.max(...points.map((v) => v.y)),
      X = (t) => 65 + (690 * (t - xmin)) / (xmax - xmin || 1),
      Y = (y) => 240 - (210 * (y - ymin)) / (ymax - ymin || 1);
    const panel = el(p, "div", null, "card");
    const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
    svg.setAttribute("viewBox", "0 0 790 280");
    svg.setAttribute("role", "img");
    svg.setAttribute("aria-label", "Creator growth history");
    panel.append(svg);
    function node(tag, attrs, label) {
      const n = document.createElementNS(svg.namespaceURI, tag);
      for (const [k, v] of Object.entries(attrs)) n.setAttribute(k, v);
      if (label != null) n.textContent = label;
      svg.append(n);
      return n;
    }
    for (let i = 0; i <= 4; i++) {
      const y = ymin + ((ymax - ymin) * i) / 4;
      node("line", { x1: 65, x2: 755, y1: Y(y), y2: Y(y), stroke: "#dce3df" });
      node(
        "text",
        {
          x: 58,
          y: Y(y) + 4,
          "text-anchor": "end",
          "font-size": 11,
          fill: "currentColor",
        },
        compact(y) + (growthMode === "relative" ? "%" : ""),
      );
    }
    for (const r of lines) {
      node("polygon", {
        points: [
          X(r.plot[0].t) + ",240",
          ...r.plot.map((v) => X(v.t) + "," + Y(v.y)),
          X(r.plot.at(-1).t) + ",240",
        ].join(" "),
        fill: r.color,
        "fill-opacity": 0.22,
      });
      node("polyline", {
        points: r.plot.map((v) => X(v.t) + "," + Y(v.y)).join(" "),
        fill: "none",
        stroke: r.color,
        "stroke-width": 2,
      });
      for (const [i, v] of r.plot.entries()) {
        const n = node("circle", {
          cx: X(v.t),
          cy: Y(v.y),
          r: 3,
          fill: r.color,
        });
        const title = document.createElementNS(svg.namespaceURI, "title");
        title.textContent =
          r.name +
          " · " +
          v.date +
          " · " +
          fmt(v.value) +
          (growthMetric === "views" ? " views" : " subscribers") +
          (i ? " · Change: " + fmt(v.value - r.plot[i - 1].value) : "");
        n.setAttribute("tabindex", "0");
        n.append(title);
        chartHover(svg, n, title.textContent);
      }
    }
    node(
      "text",
      { x: 65, y: 265, "font-size": 11, fill: "currentColor" },
      new Date(xmin).toISOString().slice(0, 10),
    );
    if (xmax !== xmin)
      node(
        "text",
        {
          x: 755,
          y: 265,
          "text-anchor": "end",
          "font-size": 11,
          fill: "currentColor",
        },
        new Date(xmax).toISOString().slice(0, 10),
      );
    const legend = el(panel, "div", null, "growth-picker");
    for (const r of lines) {
      const l = el(legend, "span", r.name);
      l.style.borderLeft = "4px solid " + r.color;
      l.style.paddingLeft = "6px";
    }
  } else el(p, "p", "No observations available for this selection.", "muted");
  if (embedded) return;
  el(p, "h3", "Growth leaderboard");
  const sorted = visible
    .slice()
    .sort(
      (a, b) =>
        (growthMode === "relative"
          ? (b.pct ?? -Infinity)
          : (b.delta ?? -Infinity)) -
        (growthMode === "relative"
          ? (a.pct ?? -Infinity)
          : (a.delta ?? -Infinity)),
    );
  const growthTableStart = p.children.length;
  table(
    p,
    [
      "Creator",
      "First observation",
      "Latest observation",
      "Latest count",
      "Change",
      "Growth %",
      "Days observed",
    ],
    sorted.map((r) => [
      r.name,
      r.first?.date,
      r.last?.date,
      fmt(r.last?.value),
      fmt(r.delta),
      r.pct == null ? "Not available" : fmt(r.pct) + "%",
      r.points.length,
    ]),
  );
  const trs = p.children[growthTableStart].querySelectorAll("tr");
  sorted.forEach((r, i) => {
    const cell = trs[i + 1]?.cells[0];
    if (cell) {
      cell.replaceChildren();
      button(cell, r.name, () => navigate("creators", r.channel_id));
    }
  });
}

function render() {
  if (!db) return;
  const p = $("view");
  p.replaceChildren();
  document
    .querySelectorAll("nav button")
    .forEach((b) => b.setAttribute("aria-current", b.dataset.page === page));
  try {
    const ms = members(),
      vs = videos();
    if (page === "overview") {
      el(p, "h2", "Campaign overview");
      const g = el(p, "div", null, "grid");
      card(
        g,
        "Active creators",
        ms.filter((r) => r.status === "active").length,
      );
      card(g, "Candidates", ms.filter((r) => r.status === "candidate").length);
      card(g, "Analyzed videos", vs.length);
      card(
        g,
        "Scored creators",
        ms.filter((r) => r.relevance_percent != null).length,
      );
      el(p, "h3", "Discovery effectiveness");
      table(
        p,
        [
          "Strategy",
          "Discovered",
          "Approved",
          "Rejected",
          "Curious",
          "Approval rate",
        ],
        rows("discovery_approval_analytics", "WHERE campaign_id=?", [
          campaign(),
        ]).map((r) => [
          r.mode,
          r.discovered,
          r.active,
          r.rejected,
          r.curious,
          r.approval_percent == null
            ? "No decisions"
            : fmt(r.approval_percent) + "%",
        ]),
      );
      el(p, "h3", "Outlier distribution");
      distribution(p, vs);
      outlierLegend(p);
    }
    if (page === "creators") {
      const r = ms.find((r) => r.channel_id === selected);
      if (r) {
        profile(p, r);
        return;
      }
      el(p, "h2", "Creator catalog");
      outlierLegend(p);
      const bar = el(p, "div", null, "toolbar"),
        search = el(bar, "input");
      search.placeholder = "Search creators or discovery keywords";
      search.value = filter;
      search.onchange = () => {
        filter = search.value;
        render();
      };
      const filters = el(bar, "div", null, "status-filters");
      for (const [key, label] of [
        ["all", "All"],
        ["active", "Active"],
        ["paused", "Paused"],
        ["candidate", "Candidate"],
        ["curious", "Curious"],
        ["rejected", "Canceled"],
        ["expired", "Expired"],
      ]) {
        const b = button(
          filters,
          label +
            " (" +
            (key === "all"
              ? ms.length
              : ms.filter((r) => r.status === key).length) +
            ")",
          () => {
            if (key === "all") status.clear();
            else if (status.has(key)) status.delete(key);
            else status.add(key);
            render();
          },
        );
        b.className = "pill status-" + key;
        b.setAttribute(
          "aria-pressed",
          String(key === "all" ? status.size === 0 : status.has(key)),
        );
        b.style.cssText =
          "margin:3px;padding:8px 12px;border:2px solid " +
          ((key === "all" ? status.size === 0 : status.has(key))
            ? "#203c34"
            : "transparent");
      }
      for (const r of ms
        .filter(
          (r) =>
            (!status.size || status.has(r.status)) &&
            [r.name, ...r.evidence.map((e) => e.query)]
              .join(" ")
              .toLowerCase()
              .includes(filter.toLowerCase()),
        )
        .sort(
          (a, b) => (b.relevance_percent ?? -1) - (a.relevance_percent ?? -1),
        )) {
        creatorCard(p, r, vs);
      }
    }

    if (page === "keywords") {
      el(p, "h2", "Keyword laboratory");
      const pref = rows("discovery_preferences", "WHERE campaign_id=?", [
        campaign(),
      ])[0];
      el(
        p,
        "p",
        "Excluded discovery concepts: " +
          (pref?.disabled || "Default: travel, review, tutorial"),
      );
      el(p, "h3", "Search rotations");
      table(
        p,
        ["Mode", "Query", "Source", "Date"],
        rows(
          "discovery_events",
          "WHERE campaign_id=? ORDER BY observed_at DESC",
          [campaign()],
        ).map((e) => [e.mode, e.query, e.source_id, e.observed_at]),
      );
      el(p, "h3", "Keyword performance");
      keywordLab(p);
    }

    if (page === "video-detail") {
      const v =
        rows(
          "video_intelligence",
          "WHERE video_id=? AND snapshot_day<=? ORDER BY snapshot_day DESC LIMIT 1",
          [selected, day()],
        )[0] ||
        ms.flatMap((m) => m.evidence).find((v) => v.video_id === selected);
      if (v) videoGrowth(v, p);
      else el(p, "p", "Video information unavailable");
      return;
    }
    if (page === "growth") {
      growthPage(p, ms);
      return;
    }
    if (page === "videos") {
      el(p, "h2", "Content intelligence");
      performanceVideos(p, vs);
    }
    if (!p.children.length) el(p, "p", "Unknown or empty page: " + page, "bad");
  } catch (e) {
    console.error("Render failed", page, e);
    el(p, "p", "Cannot render this snapshot: " + e.message, "bad");
  }
}
async function loadSnapshot(bytes, name, source) {
  if (name.endsWith(".gz"))
    bytes = await new Response(
      new Blob([bytes]).stream().pipeThrough(new DecompressionStream("gzip")),
    ).arrayBuffer();
  const next = new sql.Database(new Uint8Array(bytes));
  if (db) db.close();
  db = next;
  const oldCampaign = campaign(),
    oldDay = day(),
    wasLatest = $("day").selectedIndex <= 0;
  opts(
    $("campaign"),
    rows("campaigns").map((r) => [
      r.campaign_id,
      r.name || r.title || r.campaign_id,
    ]),
  );
  opts(
    $("day"),
    has("video_intelligence")
      ? q(
          "SELECT DISTINCT snapshot_day FROM video_intelligence ORDER BY snapshot_day DESC",
        ).map((r) => [r.snapshot_day, r.snapshot_day])
      : [],
  );
  if ([...$("campaign").options].some((o) => o.value === oldCampaign))
    $("campaign").value = oldCampaign;
  if (!wasLatest && [...$("day").options].some((o) => o.value === oldDay))
    $("day").value = oldDay;
  $("status").textContent = name + " · " + source;
  render();
}
let driveToken = null,
  driveExpires = 0,
  driveBusy = false,
  driveModified = null,
  driveGeneration = 0,
  authBusy = false;
const cacheName = "niche-studio-private-snapshot-v1";
const cacheKey = () => new URL("./__private_snapshot", location.href).href;
const driveStatus = (s) => ($("drive-status").textContent = s);
async function saveSnapshot(bytes, meta, id, generation) {
  try {
    const cache = await caches.open(cacheName);
    if (generation !== driveGeneration) return;
    await cache.put(
      cacheKey(),
      new Response(bytes, {
        headers: {
          "X-Snapshot-Modified": meta.modifiedTime,
          "X-Snapshot-Id": id,
        },
      }),
    );
  } catch {
    driveStatus("Snapshot loaded; local caching unavailable");
  }
}
async function restoreSnapshot() {
  try {
    const cache = await caches.open(cacheName),
      r = await cache.match(cacheKey());
    if (
      !r ||
      r.headers.get("X-Snapshot-Id") !==
        localStorage.getItem("niche-drive-file-id")
    )
      return;
    const bytes = await r.arrayBuffer();
    await loadSnapshot(bytes, "analysis.db.gz", "cached on this device");
    driveModified = r.headers.get("X-Snapshot-Modified");
    driveStatus(
      "Cached snapshot: " +
        new Date(driveModified).toLocaleString() +
        " · checking authorization",
    );
  } catch {
    driveStatus("Local cache unavailable");
  }
}
async function driveRequest(url) {
  const response = await fetch(url, {
    headers: { Authorization: "Bearer " + driveToken },
    cache: "no-store",
  });
  if (!response.ok) {
    if (response.status === 401) {
      driveToken = null;
      driveExpires = 0;
    }
    throw Error("Drive request failed (" + response.status + ")");
  }
  return response;
}
async function refreshDrive() {
  if (driveBusy) return;
  driveBusy = true;
  const generation = driveGeneration;
  try {
    if (!driveToken || Date.now() >= driveExpires)
      throw Error("Reconnect Google Drive to refresh");
    driveStatus("Checking Drive…");
    const id = localStorage.getItem("niche-drive-file-id");
    const base =
      "https://www.googleapis.com/drive/v3/files/" + encodeURIComponent(id);
    const meta = await (
      await driveRequest(
        base +
          "?supportsAllDrives=true&fields=id,name,modifiedTime,size,trashed",
      )
    ).json();
    if (generation !== driveGeneration) return;
    if (meta.trashed || meta.name !== "analysis.db.gz")
      throw Error("Select the analysis.db.gz file");
    if (Number(meta.size) > 268435456) throw Error("Snapshot exceeds 256 MiB");
    if (!db || driveModified !== meta.modifiedTime) {
      const bytes = await (
        await driveRequest(base + "?supportsAllDrives=true&alt=media")
      ).arrayBuffer();
      if (generation !== driveGeneration) return;
      await loadSnapshot(bytes, meta.name, "Google Drive");
      if (generation !== driveGeneration) return;
      driveModified = meta.modifiedTime;
      await saveSnapshot(bytes, meta, id, generation);
    }
    if (generation === driveGeneration)
      driveStatus(
        "Drive snapshot updated: " +
          new Date(meta.modifiedTime).toLocaleString() +
          " · checked " +
          new Date().toLocaleTimeString(),
      );
  } catch (e) {
    if (generation === driveGeneration)
      driveStatus(e.message + (db ? " · showing existing snapshot" : ""));
  } finally {
    driveBusy = false;
  }
}
function connectDrive(automatic = false) {
  if (authBusy) return;
  if (driveToken && Date.now() < driveExpires) {
    refreshDrive();
    return;
  }
  const clientId = localStorage.getItem("niche-drive-client-id"),
    raw = localStorage.getItem("niche-drive-file-id");
  if (!clientId || !raw) {
    if (!automatic) openDriveSettings();
    return;
  }
  const id = raw.match(/\/d\/([\w-]+)/)?.[1] || raw.trim();
  if (
    !/^[\w-]+$/.test(id) ||
    !clientId.endsWith(".apps.googleusercontent.com")
  ) {
    driveStatus("Invalid client or file ID");
    return;
  }
  if (!window.google?.accounts?.oauth2) {
    driveStatus("Google sign-in not ready; click Connect to retry");
    return;
  }
  localStorage.setItem("niche-drive-client-id", clientId);
  localStorage.setItem("niche-drive-file-id", id);
  const generation = driveGeneration;
  authBusy = true;
  const fail = () => {
    if (generation !== driveGeneration) return;
    authBusy = false;
    driveStatus(
      "Click Connect Google Drive to authorize" +
        (db ? " · showing cached snapshot" : ""),
    );
  };
  try {
    google.accounts.oauth2
      .initTokenClient({
        client_id: clientId,
        scope: "https://www.googleapis.com/auth/drive.readonly",
        callback: (r) => {
          if (generation !== driveGeneration) return;
          authBusy = false;
          if (r.error) {
            fail();
            return;
          }
          driveToken = r.access_token;
          driveExpires = Date.now() + Number(r.expires_in) * 1000 - 30000;
          refreshDrive();
        },
        error_callback: fail,
      })
      .requestAccessToken({ prompt: automatic ? "none" : "" });
  } catch {
    fail();
  }
}
function openDriveSettings() {
  $("drive-client").value = localStorage.getItem("niche-drive-client-id") || "";
  $("drive-file").value = localStorage.getItem("niche-drive-file-id") || "";
  $("drive-error").textContent = "";
  $("drive-dialog").showModal();
}
$("drive-connect").onclick = () => connectDrive();
$("drive-settings").onclick = openDriveSettings;
$("drive-cancel").onclick = () => $("drive-dialog").close();
$("drive-form").onsubmit = (e) => {
  e.preventDefault();
  const client = $("drive-client").value.trim(),
    raw = $("drive-file").value.trim(),
    id = raw.match(/\/d\/([\w-]+)/)?.[1] || raw;
  if (!client.endsWith(".apps.googleusercontent.com") || !/^[\w-]+$/.test(id)) {
    $("drive-error").textContent =
      "Enter a valid OAuth client ID and Drive file ID or sharing link.";
    return;
  }
  driveGeneration++;
  driveToken = null;
  driveExpires = 0;
  driveModified = null;
  authBusy = false;
  localStorage.setItem("niche-drive-client-id", client);
  localStorage.setItem("niche-drive-file-id", id);
  $("drive-dialog").close();
  connectDrive();
};
$("drive-reset").onclick = async () => {
  if (
    !confirm(
      "Remove saved Drive settings and the cached database from this device?",
    )
  )
    return;
  driveGeneration++;
  driveToken = null;
  driveExpires = 0;
  driveModified = null;
  authBusy = false;
  localStorage.removeItem("niche-drive-client-id");
  localStorage.removeItem("niche-drive-file-id");
  try {
    await caches.delete(cacheName);
  } catch {}
  location.reload();
};
setInterval(() => {
  if (driveToken && Date.now() < driveExpires) refreshDrive();
  else if (localStorage.getItem("niche-drive-client-id"))
    driveStatus("Click Connect Google Drive to refresh authorization");
}, 300000);
window.addEventListener("focus", () => {
  if (driveToken && Date.now() < driveExpires) refreshDrive();
});
async function startDrive() {
  await restoreSnapshot();
  if (!localStorage.getItem("niche-drive-client-id")) return;
  for (let i = 0; i < 30 && !window.google?.accounts?.oauth2; i++)
    await new Promise((r) => setTimeout(r, 200));
  connectDrive(true);
}

function navigate(next, id = null) {
  history.replaceState({ page, selected, scroll: window.scrollY }, "");
  page = next;
  selected = id;
  history.pushState({ page, selected, scroll: 0 }, "");
  render();
  window.scrollTo(0, 0);
}
history.replaceState({ page, selected, scroll: 0 }, "");
window.addEventListener("popstate", (e) => {
  page = e.state?.page || "overview";
  selected = e.state?.selected || null;
  render();
  requestAnimationFrame(() => window.scrollTo(0, e.state?.scroll || 0));
});
$("campaign").onchange = $("day").onchange = () => {
  selected = null;
  history.replaceState({ page, selected, scroll: 0 }, "");
  render();
};
$("nav").onclick = (e) => {
  if (e.target.dataset.page) navigate(e.target.dataset.page);
};
$("export").onclick = () => {
  if (!queue.size) return;
  const quote = (v) => '"' + String(v).replaceAll('"', '""') + '"';
  const fields = ["campaign_id", "channel_id", "decision", "reason"];
  const csv = [
    fields.join(","),
    ...[...queue.values()].map((r) => fields.map((k) => quote(r[k])).join(",")),
  ].join("\r\n");
  const url = URL.createObjectURL(
    new Blob([csv], { type: "text/csv;charset=utf-8" }),
  );
  const a = document.createElement("a");
  a.href = url;
  a.download = "decisions.csv";
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
};
if ("serviceWorker" in navigator)
  navigator.serviceWorker.register("sw.js?v=26.7").catch(() => {});

const taxonomy = {
  subject: {
    gaming: ["gaming", "games", "genshin impact"],
    anime: ["anime", "manga"],
    "desk setup": ["desk setup", "gaming pc", "gaming room"],
    cooking: ["cooking", "baking"],
    travel: ["travel", "beach trip", "vacation"],
    crafts: ["crafts", "sewing"],
  },
  format: {
    "silent vlog": ["silent vlog", "no talking"],
    diary: ["diary", "diaries"],
    vlog: ["vlog"],
    makeover: ["makeover"],
    review: ["review", "reviews"],
    tutorial: ["tutorial", "tutorials"],
    unboxing: ["unboxing"],
  },
  atmosphere: {
    cozy: ["cozy", "cosy"],
    aesthetic: ["aesthetic"],
    cinematic: ["cinematic"],
    peaceful: ["peaceful", "quiet", "calm"],
  },
  lifestyle: {
    "slow living": ["slow living", "slow life"],
    homebody: ["homebody", "at home"],
    introvert: ["introvert", "introverted"],
    "living alone": ["living alone"],
  },
};
let keywordDimension = "all",
  keywordOrder = "support",
  keywordSearch = "",
  keywordMin = "2",
  keywordExcluded = "hide";
function keywordLab(p) {
  const pref = rows("discovery_preferences", "WHERE campaign_id=?", [
    campaign(),
  ])[0];
  let disabled = ["travel", "review", "tutorial"];
  try {
    if (pref) disabled = JSON.parse(pref.disabled);
  } catch {}
  const raw = rows(
    "keyword_performance",
    "WHERE campaign_id=? AND snapshot_day=?",
    [campaign(), day()],
  );
  const concepts = Object.entries(taxonomy).flatMap(([dimension, items]) =>
    Object.entries(items).map(([concept, aliases]) => ({
      dimension,
      concept,
      aliases,
    })),
  );
  const lookup = new Map(concepts.flatMap((c) => c.aliases.map((a) => [a, c])));
  const matches = raw
    .filter((r) => lookup.has(String(r.phrase).trim().toLowerCase()))
    .map((r) => ({ ...r, ...lookup.get(r.phrase.trim().toLowerCase()) }));
  const bar = el(p, "div", null, "toolbar");
  function select(label, items, value, change) {
    const l = el(bar, "label", label),
      s = el(l, "select");
    opts(s, items);
    s.value = value;
    s.onchange = () => {
      change(s.value);
      render();
    };
  }
  select(
    "Dimension",
    ["all", ...Object.keys(taxonomy)].map((x) => [x, x]),
    keywordDimension,
    (x) => (keywordDimension = x),
  );
  select(
    "Order by",
    [
      ["support", "Creator coverage"],
      ["positive", "Positive outlier rate"],
      ["negative", "Negative outlier rate"],
      ["videos", "Video count"],
      ["name", "Concept name"],
    ],
    keywordOrder,
    (x) => (keywordOrder = x),
  );
  select(
    "Minimum creators",
    [
      ["1", "1"],
      ["2", "2"],
      ["3", "3"],
      ["5", "5"],
    ],
    keywordMin,
    (x) => (keywordMin = x),
  );
  select(
    "Excluded concepts",
    [
      ["hide", "Hide excluded"],
      ["show", "Show all"],
      ["only", "Excluded only"],
    ],
    keywordExcluded,
    (x) => (keywordExcluded = x),
  );
  const search = el(bar, "input");
  search.placeholder = "Find concept";
  search.value = keywordSearch;
  search.onchange = () => {
    keywordSearch = search.value;
    render();
  };
  const rate = (r, k) => {
    const n =
      (r.positive_count || 0) + (r.normal_count || 0) + (r.negative_count || 0);
    return n && r[k] != null ? r[k] / n : null;
  };
  const visible = matches.filter(
    (r) =>
      (keywordDimension === "all" || r.dimension === keywordDimension) &&
      r.keyword_creator_count >= Number(keywordMin) &&
      (keywordExcluded === "show" ||
        (keywordExcluded === "only") === disabled.includes(r.concept)) &&
      [r.concept, r.phrase].join(" ").includes(keywordSearch.toLowerCase()),
  );
  visible.sort((a, b) =>
    keywordOrder === "name"
      ? a.concept.localeCompare(b.concept)
      : keywordOrder === "positive"
        ? (rate(b, "positive_count") ?? -1) - (rate(a, "positive_count") ?? -1)
        : keywordOrder === "negative"
          ? (rate(b, "negative_count") ?? -1) -
            (rate(a, "negative_count") ?? -1)
          : keywordOrder === "videos"
            ? b.keyword_video_count - a.keyword_video_count
            : b.keyword_creator_count - a.keyword_creator_count ||
              b.keyword_video_count - a.keyword_video_count,
  );
  el(
    p,
    "p",
    visible.length +
      " concept-aligned phrases · " +
      (raw.length - matches.length) +
      " other phrases hidden. Aliases are shown separately to avoid double-counting overlapping videos.",
    "muted",
  );
  const percent = (n) => (n == null ? "Not available" : fmt(n * 100) + "%");
  const legend = el(p, "div", null, "performance-legend");
  for (const [label, color] of [
    ["Positive", "#388568"],
    ["Normal", "#aebbb5"],
    ["Negative", "#cc7777"],
  ]) {
    const item = el(legend, "span");
    item.style.cssText =
      "display:inline-flex;align-items:center;gap:6px;margin-right:16px";
    const dot = el(item, "span");
    dot.style.cssText =
      "width:12px;height:12px;border-radius:3px;background:" + color;
    el(item, "span", label);
  }
  const wrap = el(p, "div", null, "scroll"),
    t = el(wrap, "table"),
    h = el(t, "tr");
  [
    "Concept / phrase",
    "Dimension",
    "Creators",
    "Videos",
    "Performance distribution",
  ].forEach((x) => el(h, "th", x));
  for (const r of visible) {
    const tr = el(t, "tr");
    [
      r.concept +
        (r.phrase !== r.concept ? " (" + r.phrase + ")" : "") +
        (disabled.includes(r.concept) ? " · excluded" : ""),
      r.dimension,
      r.keyword_creator_count,
      r.keyword_video_count,
    ].forEach((x) => el(tr, "td", x ?? "Not available"));
    const cell = el(tr, "td");
    cell.style.minWidth = "260px";
    const vals = ["positive_count", "normal_count", "negative_count"].map((k) =>
      rate(r, k),
    );
    if (vals.some((v) => v == null)) {
      el(cell, "span", "Not available", "muted");
      continue;
    }
    const bar = el(cell, "div");
    bar.style.cssText =
      "display:flex;height:30px;border-radius:6px;overflow:hidden;width:100%;background:#e7eee7";
    const labels = ["Positive", "Normal", "Negative"];
    const summary = vals
      .map((v, i) => labels[i] + ": " + percent(v))
      .join(" · ");
    bar.setAttribute("role", "img");
    bar.setAttribute("aria-label", summary);
    bar.title = summary;
    vals.forEach((v, i) => {
      if (v <= 0) return;
      const seg = el(bar, "span", v >= 0.1 ? Math.round(v * 100) + "%" : "");
      seg.style.cssText =
        "display:flex;align-items:center;justify-content:center;overflow:hidden;white-space:nowrap;font-size:12px;font-weight:600;flex:0 0 " +
        v * 100 +
        "%;background:" +
        ["#388568", "#aebbb5", "#cc7777"][i] +
        ";color:" +
        (i === 1 ? "#203c34" : "#fff");
      seg.title = labels[i] + ": " + percent(v);
    });
  }
  if (!visible.length)
    el(p, "p", "No matching concept evidence for these filters.");
  el(
    p,
    "p",
    "Rates use classified videos only. Coverage and outlier rates describe observed evidence, not causal keyword effects.",
    "muted",
  );
}

function creatorCard(p, r, vs) {
  const a = el(p, "article", null, "creator-card");
  const head = el(a, "button", null, "creator-head");
  head.onclick = () => navigate("creators", r.channel_id);
  const avatar = el(head, "span", r.name.slice(0, 2).toUpperCase(), "avatar");
  const url =
    rows("channel_avatars", "WHERE channel_id=?", [r.channel_id])[0]
      ?.thumbnail_url ||
    r.thumbnail_url ||
    r.profile_picture_url ||
    r.avatar_url;
  try {
    const u = new URL(url);
    if (
      u.protocol === "https:" &&
      /(^|\.)(ytimg\.com|googleusercontent\.com|ggpht\.com)$/.test(u.hostname)
    ) {
      const img = el(avatar, "img");
      img.src = u.href;
      img.alt = "";
      img.loading = "lazy";
      img.referrerPolicy = "no-referrer";
      img.onload = () => {
        avatar.firstChild.nodeType === 3 && avatar.firstChild.remove();
      };
      img.onerror = () => img.remove();
    }
  } catch {}
  const info = el(head, "span", null, "creator-info");
  el(info, "strong", r.name);
  const stats = creatorStats(r.channel_id);
  el(
    info,
    "small",
    (r.displayMeta?.subscribers ?? stats?.subscribers) != null
      ? fmt(r.displayMeta?.subscribers ?? stats?.subscribers) + " subscribers"
      : "Subscriber count unavailable",
  );
  el(head, "span", "›", "creator-arrow");
  el(
    a,
    "span",
    r.status === "rejected"
      ? "Canceled"
      : r.status.charAt(0).toUpperCase() + r.status.slice(1),
    "pill status-" + r.status,
  );
  const cv = creatorVideos(r.channel_id),
    classified = cv.filter((v) =>
      ["positive", "normal", "negative"].includes(v.outlier_classification),
    );
  const metrics = el(a, "div", null, "creator-metrics");
  for (const [label, value] of [
    [
      "Relevance",
      r.relevance_percent == null
        ? "Not scored"
        : fmt(r.relevance_percent) + "%",
    ],
    ["Videos", cv.length ? cv.length : "Not collected"],
    [
      "Positive rate",
      classified.length
        ? fmt(
            (100 *
              classified.filter((v) => v.outlier_classification === "positive")
                .length) /
              classified.length,
          ) + "%"
        : "Not scored",
    ],
  ]) {
    const cell = el(metrics, "div");
    el(cell, "small", label);
    el(cell, "strong", value);
  }
  el(
    a,
    "small",
    cv.length
      ? "Performance as of " + cv[0].snapshot_day
      : stats?.snapshot_day
        ? "Channel stats as of " + stats.snapshot_day
        : "No performance snapshot yet",
    "muted",
  );
  const modes = [...new Set(r.evidence.map((e) => e.mode))];
  el(
    a,
    "small",
    modes.length
      ? modes.join(" / ") + " discovery"
      : "Discovery origin unavailable",
    "muted",
  );
  const tags = new Set();
  for (const v of [...cv, ...r.evidence]) {
    const title = (v.title || v.video_title || "").toLowerCase();
    for (const items of Object.values(taxonomy))
      for (const [concept, aliases] of Object.entries(items))
        if (
          aliases.some((x) =>
            (" " + title.replace(/[^\p{L}\p{N}]+/gu, " ") + " ").includes(
              " " + x + " ",
            ),
          )
        )
          tags.add(concept);
  }
  for (const tag of [...tags].slice(0, 8)) el(a, "span", tag, "pill");
  for (const query of [...new Set(r.evidence.map((e) => e.query))].slice(0, 3))
    el(a, "div", query, "muted");
}

function outlierLegend(p) {
  const l = el(p, "div", null, "outlier-legend");
  for (const [k, label] of Object.entries(performanceLabels)) {
    const item = el(l, "span");
    el(item, "i", null, "outlier-segment perf-" + k);
    el(item, "span", label);
  }
}
startDrive().catch(() => driveStatus("Click the database icon to connect"));

let videoRange = "all";
function videoGrowth(r, p) {
  const d = el(p, "section", null, "video-detail");
  button(d, "← Back", () => history.back());
  el(d, "h2", r.title || r.video_title || "Video growth");
  link(
    d,
    "Open on YouTube",
    "https://www.youtube.com/watch?v=" + encodeURIComponent(r.video_id),
  );
  const metrics = el(d, "div", null, "grid");
  card(metrics, "Views", fmt(r.views));
  card(
    metrics,
    "Video age",
    r.age_days == null ? "Not available" : fmt(r.age_days) + " days old",
  );
  card(
    metrics,
    "Outlier",
    r.outlier_score == null ? "Not available" : fmt(r.outlier_score) + "×",
  );
  card(
    metrics,
    "Lifetime views/hour",
    r.lifetime_velocity == null || !r.age_days
      ? "Not available"
      : fmt(r.views / (r.age_days * 24)),
  );
  const raw = rows("video_statistics", "WHERE video_id=?", [r.video_id]),
    fallback = rows("video_intelligence", "WHERE video_id=?", [r.video_id]);
  const points = new Map();
  for (const v of [...fallback, ...raw]) {
    const date = String(
      v.collected_at ||
        v.observed_at ||
        v.snapshot_day ||
        v.observed_date ||
        "",
    );
    const time = Date.parse(date),
      value = v.view_count ?? v.views;
    if (
      !Number.isFinite(time) ||
      value == null ||
      !Number.isFinite(Number(value))
    )
      continue;
    points.set(new Date(time).toISOString(), Number(value));
  }
  const all = [...points].sort((a, b) => a[0].localeCompare(b[0]));
  const meta = rows("videos", "WHERE video_id=?", [r.video_id])[0];
  const published = Date.parse(meta?.published_at || "");
  const range = el(d, "select");
  opts(range, [
    ["all", "All history"],
    ["1", "First 24 hours"],
    ["7", "First 7 days"],
    ["28", "First 28 days"],
  ]);
  range.value = videoRange;
  range.onchange = () => {
    videoRange = range.value;
    render();
  };
  const data = all.filter(
    ([date]) =>
      videoRange === "all" ||
      (Number.isFinite(published) &&
        Date.parse(date) >= published &&
        Date.parse(date) <= published + Number(videoRange) * 86400000),
  );
  if (data.length) {
    const first = data[0][1],
      last = data.at(-1)[1];
    el(
      d,
      "p",
      data.length > 1
        ? "Views gained: " + fmt(last - first)
        : "Only one observation available",
    );
    const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
    svg.setAttribute("viewBox", "0 0 600 220");
    svg.setAttribute("role", "img");
    svg.setAttribute("aria-label", "Video view history");
    const lo = Math.min(...data.map((x) => x[1])),
      hi = Math.max(...data.map((x) => x[1])),
      t0 = Date.parse(data[0][0]),
      t1 = Date.parse(data.at(-1)[0]);
    const coords = data.map(([date, v]) => [
      40 + (520 * (Date.parse(date) - t0)) / (t1 - t0 || 1),
      180 - (150 * (v - lo)) / (hi - lo || 1),
    ]);
    const line = document.createElementNS(svg.namespaceURI, "polyline");
    line.setAttribute("points", coords.map((x) => x.join(",")).join(" "));
    line.setAttribute("fill", "none");
    line.setAttribute("stroke", "#387d65");
    line.setAttribute("stroke-width", "3");
    const area = document.createElementNS(svg.namespaceURI, "polygon");
    area.setAttribute(
      "points",
      [[coords[0][0], 180], ...coords, [coords.at(-1)[0], 180]]
        .map((x) => x.join(","))
        .join(" "),
    );
    area.setAttribute("fill", "#387d65");
    area.setAttribute("fill-opacity", ".22");
    svg.append(area);
    for (let i = 0; i <= 4; i++) {
      const y = 180 - (150 * i) / 4;
      const grid = document.createElementNS(svg.namespaceURI, "line");
      for (const [k, v] of Object.entries({
        x1: 40,
        x2: 560,
        y1: y,
        y2: y,
        stroke: "#dce3df",
      }))
        grid.setAttribute(k, v);
      svg.append(grid);
      const label = document.createElementNS(svg.namespaceURI, "text");
      for (const [k, v] of Object.entries({
        x: 35,
        y: y + 4,
        "text-anchor": "end",
        "font-size": 10,
        fill: "currentColor",
      }))
        label.setAttribute(k, v);
      label.textContent = compact(lo + ((hi - lo) * i) / 4);
      svg.append(label);
    }
    for (const [t, x, anchor] of [
      [t0, 40, "start"],
      [t1, 560, "end"],
    ]) {
      const label = document.createElementNS(svg.namespaceURI, "text");
      for (const [k, v] of Object.entries({
        x,
        y: 202,
        "text-anchor": anchor,
        "font-size": 10,
        fill: "currentColor",
      }))
        label.setAttribute(k, v);
      label.textContent = new Date(t).toISOString().slice(0, 10);
      svg.append(label);
    }
    svg.append(line);
    for (const [i, [x, y]] of coords.entries()) {
      const c = document.createElementNS(svg.namespaceURI, "circle");
      c.setAttribute("cx", x);
      c.setAttribute("cy", y);
      c.setAttribute("r", 4);
      c.setAttribute("fill", "#387d65");
      c.setAttribute("tabindex", "0");
      const tip = document.createElementNS(svg.namespaceURI, "title");
      const [date, value] = data[i];
      tip.textContent =
        date +
        " · " +
        fmt(value) +
        " views" +
        (i ? " · Change: " + fmt(value - data[i - 1][1]) : "");
      c.append(tip);
      svg.append(c);
      chartHover(svg, c, tip.textContent);
    }
    const panel = el(d, "div", null, "card");
    panel.append(svg);
  } else el(d, "p", "No historical views collected yet.");
}
