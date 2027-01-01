(() => {
  const root = document.documentElement;
  const headerEl = document.getElementById("site-header");
  const toggleBtn = document.getElementById("theme-toggle");
  const feedToggle = document.getElementById("feed-toggle");
  const feedDrawer = document.getElementById("feed-drawer");
  const feedClose = document.getElementById("feed-close");
  const archPicker = document.getElementById("arch-picker");
  const archTrigger = document.getElementById("arch-trigger");
  const archTriggerText = document.getElementById("arch-trigger-text");
  const archPopover = document.getElementById("arch-popover");
  const archSearch = document.getElementById("arch-search");
  const archQuick = document.getElementById("arch-quick");
  const archListbox = document.getElementById("arch-listbox");
  const searchInput = document.getElementById("search-input");
  const searchKbd = document.getElementById("search-kbd");
  const searchClear = document.getElementById("search-clear");
  const sortWrap = document.getElementById("sort-wrap");
  const sortSelect = document.getElementById("sort-select");
  const categoryTabsEl = document.getElementById("category-tabs");
  const tabFailedBtn = document.getElementById("tab-failed");
  const selectedOnlyBtn = document.getElementById("selected-only-toggle");
  const batchBar = document.getElementById("batch-bar");
  const batchInfoBtn = document.getElementById("batch-info");
  const batchIncludeI18n = document.getElementById("batch-include-i18n");
  const batchDownloadBtn = document.getElementById("batch-download");
  const batchCopyBtn = document.getElementById("batch-copy");
  const batchClearBtn = document.getElementById("batch-clear");
  const batchHint = document.getElementById("batch-hint");
  const srAnnounce = document.getElementById("sr-announce");

  const VALID_CATS = new Set(["all", "bin", "luci", "theme", "i18n", "failed"]);
  const FAMILY_ORDER = ["AArch64", "x86", "ARM", "MIPS", "RISC-V", "LoongArch", "PowerPC", "Other"];
  const QUICK_ARCHES = ["aarch64_cortex-a53", "x86_64", "aarch64_generic", "mipsel_24kc"];

  function announce(msg) {
    if (!srAnnounce) return;
    srAnnounce.textContent = "";
    requestAnimationFrame(() => {
      srAnnounce.textContent = msg;
    });
  }

  const colorSchemeMedia = window.matchMedia("(prefers-color-scheme: dark)");

  function getSavedThemePref() {
    try {
      const saved = localStorage.getItem("openwrt-oss-theme");
      if (saved === "dark" || saved === "light") return saved;
    } catch (e) {}
    return "auto";
  }

  function applyThemePref(pref) {
    const sysDark = colorSchemeMedia.matches;
    if (pref === "dark" || pref === "light") {
      root.setAttribute("data-theme", pref);
      const label = pref === "dark" ? "深色" : "浅色";
      toggleBtn.textContent = label;
      toggleBtn.title = "当前：" + label + "主题（点击切换）";
      toggleBtn.setAttribute("aria-label", "主题：" + label + "，点击切换");
    } else {
      root.removeAttribute("data-theme");
      const effective = sysDark ? "深色" : "浅色";
      toggleBtn.textContent = "自动";
      toggleBtn.title = "当前：跟随系统（" + effective + "），点击切换";
      toggleBtn.setAttribute("aria-label", "主题：跟随系统（当前" + effective + "），点击切换");
    }
  }

  let themePref = getSavedThemePref();
  applyThemePref(themePref);

  const onSystemThemeChange = () => {
    if (themePref === "auto") applyThemePref("auto");
  };
  if (typeof colorSchemeMedia.addEventListener === "function") {
    colorSchemeMedia.addEventListener("change", onSystemThemeChange);
  } else if (typeof colorSchemeMedia.addListener === "function") {
    colorSchemeMedia.addListener(onSystemThemeChange);
  }

  toggleBtn.addEventListener("click", () => {
    const sysDark = colorSchemeMedia.matches;
    const opposite = sysDark ? "light" : "dark";
    const sameAsSys = sysDark ? "dark" : "light";
    if (themePref === "auto") themePref = opposite;
    else if (themePref === opposite) themePref = sameAsSys;
    else themePref = "auto";

    try {
      if (themePref === "auto") localStorage.removeItem("openwrt-oss-theme");
      else localStorage.setItem("openwrt-oss-theme", themePref);
    } catch (e) {}

    applyThemePref(themePref);
    const spoken =
      themePref === "auto"
        ? "主题已切换为跟随系统"
        : "主题已切换为" + (themePref === "dark" ? "深色" : "浅色");
    announce(spoken);
  });

  function syncScrollState() {
    headerEl.classList.toggle("is-scrolled", window.scrollY > 4);
  }
  window.addEventListener("scroll", syncScrollState, { passive: true });
  syncScrollState();

  function setFeedOpen(open) {
    feedDrawer.classList.toggle("hidden", !open);
    feedToggle.setAttribute("aria-expanded", open ? "true" : "false");
    if (open) {
      const reduced = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
      feedDrawer.scrollIntoView({ behavior: reduced ? "auto" : "smooth", block: "nearest" });
    }
  }

  feedToggle.addEventListener("click", () => {
    setFeedOpen(feedDrawer.classList.contains("hidden"));
  });

  feedClose.addEventListener("click", () => {
    setFeedOpen(false);
    feedToggle.focus();
  });

  const state = {
    catalog: null,
    currentArchEntry: null,
    currentArch: null,
    metaPath: "",
    downloadBase: "",
    manifest: null,
    category: "all",
    query: "",
    sort: "group",
    selectedOnly: false,
    selected: new Map(),
    byFilename: new Map(),
    loadSeq: 0,
    abortController: null,
    archFilter: "",
    focusedArchIdx: -1,
  };

  function siteRootUrl() {
    return new URL("./", window.location.href).href.replace(/\/+$/, "");
  }

  function formatBytes(bytes) {
    if (!Number.isFinite(bytes) || bytes < 0) return "-";
    if (bytes < 1024) return bytes + " B";
    if (bytes < 1024 * 1024) return (bytes / 1024).toFixed(1) + " KB";
    return (bytes / (1024 * 1024)).toFixed(2) + " MB";
  }

  function getCategory(pkg) {
    if (pkg.category) return pkg.category;
    if (pkg.name.startsWith("luci-i18n-")) return "i18n";
    if (pkg.name.startsWith("luci-theme-")) return "theme";
    if (pkg.name.startsWith("luci-")) return "luci";
    return "bin";
  }

  const copyTimers = new WeakMap();

  function copyText(text, btn, idleLabel, announceLabel) {
    if (!btn.dataset.idleLabel) {
      btn.dataset.idleLabel = idleLabel || btn.textContent;
    }
    const baseLabel = btn.dataset.idleLabel;
    const done = () => {
      const prevTimer = copyTimers.get(btn);
      if (prevTimer) clearTimeout(prevTimer);
      btn.textContent = "已复制";
      if (announceLabel) announce(announceLabel);
      const tid = setTimeout(() => {
        btn.textContent = baseLabel;
        copyTimers.delete(btn);
      }, 1500);
      copyTimers.set(btn, tid);
    };
    if (navigator.clipboard && window.isSecureContext) {
      navigator.clipboard.writeText(text).then(done).catch(() => fallbackCopy(text, done));
    } else {
      fallbackCopy(text, done);
    }
  }

  function fallbackCopy(text, cb) {
    const ta = document.createElement("textarea");
    ta.value = text;
    ta.style.position = "fixed";
    ta.style.opacity = "0";
    document.body.appendChild(ta);
    ta.select();
    try {
      document.execCommand("copy");
      cb();
    } finally {
      document.body.removeChild(ta);
    }
  }

  function syncUrlState() {
    const url = new URL(window.location.href);
    if (state.currentArch) url.searchParams.set("arch", state.currentArch);
    if (state.category && state.category !== "all") url.searchParams.set("cat", state.category);
    else url.searchParams.delete("cat");
    const q = state.query.trim();
    if (q) url.searchParams.set("q", q);
    else url.searchParams.delete("q");
    window.history.replaceState(null, "", url.toString());
  }

  function resolveBatchFiles() {
    const includeI18n = batchIncludeI18n.checked;
    const files = new Map();
    const names = new Set();
    for (const p of state.selected.values()) {
      files.set(p.filename, p);
      names.add(p.name);
      if (includeI18n && p.i18n_name) {
        names.add(p.i18n_name);
        if (p.i18n_filename && state.byFilename.has(p.i18n_filename)) {
          files.set(p.i18n_filename, state.byFilename.get(p.i18n_filename));
        }
      }
    }
    return { files: Array.from(files.values()), names: Array.from(names) };
  }

  function updateBatchBar() {
    const baseCount = state.selected.size;
    const hideForFailed = state.category === "failed";
    if (baseCount === 0) {
      state.selectedOnly = false;
      selectedOnlyBtn.classList.add("hidden");
      batchBar.classList.add("hidden");
      batchHint.classList.add("hidden");
      document.body.classList.remove("has-batch");
      return;
    }

    const { files } = resolveBatchFiles();
    const totalBytes = files.reduce((s, p) => s + (p.size || 0), 0);
    const extraI18n = files.length - baseCount;
    const label =
      extraI18n > 0
        ? "已选 " + baseCount + " 项（含 " + extraI18n + " 中文包）· " + formatBytes(totalBytes)
        : "已选 " + baseCount + " 项 · " + formatBytes(totalBytes);
    batchInfoBtn.textContent = label;

    selectedOnlyBtn.classList.toggle("hidden", hideForFailed);
    selectedOnlyBtn.setAttribute("aria-pressed", state.selectedOnly ? "true" : "false");
    selectedOnlyBtn.textContent = state.selectedOnly ? "仅看已选 (" + baseCount + ") ×" : "仅看已选 (" + baseCount + ")";

    if (hideForFailed) {
      batchBar.classList.add("hidden");
      document.body.classList.remove("has-batch");
      return;
    }

    batchBar.classList.remove("hidden");
    document.body.classList.add("has-batch");
    if (files.length >= 4) {
      batchHint.textContent = "多文件下载若被浏览器拦截，请允许弹窗或改点「复制命令」。";
      batchHint.classList.remove("hidden");
    } else {
      batchHint.classList.add("hidden");
    }
  }

  function syncGroupCheckbox(masterChk, mobileBtn, items) {
    let selectedInGroup = 0;
    for (const p of items) {
      if (state.selected.has(p.filename)) selectedInGroup += 1;
    }
    const allChecked = items.length > 0 && selectedInGroup === items.length;
    masterChk.checked = allChecked;
    masterChk.indeterminate = selectedInGroup > 0 && selectedInGroup < items.length;
    if (mobileBtn) {
      mobileBtn.textContent = allChecked ? "取消全选" : "全选本组";
    }
  }

  function renderSkeleton() {
    const container = document.getElementById("catalog-root");
    container.setAttribute("aria-busy", "true");
    container.innerHTML = "";
    const wrap = document.createElement("div");
    wrap.className = "table-wrap";
    for (let i = 0; i < 6; i += 1) {
      const row = document.createElement("div");
      row.className = "skeleton-row";
      row.innerHTML =
        '<span class="skel-bar skel-main"></span><span class="skel-bar skel-ver"></span><span class="skel-bar skel-act"></span>';
      wrap.appendChild(row);
    }
    container.appendChild(wrap);
    document.getElementById("list-status").textContent = "加载软件包清单...";
  }

  function renderErrorState(title, desc, retryFn, retryLabel) {
    const container = document.getElementById("catalog-root");
    container.setAttribute("aria-busy", "false");
    container.innerHTML = "";
    const box = document.createElement("div");
    box.className = "error-state";
    const h = document.createElement("p");
    h.className = "state-title";
    h.textContent = title;
    const p = document.createElement("p");
    p.className = "state-desc";
    p.textContent = desc;
    const actions = document.createElement("div");
    actions.className = "state-actions";
    const btn = document.createElement("button");
    btn.type = "button";
    btn.className = "state-btn state-btn-primary";
    btn.textContent = retryLabel || "重试";
    btn.addEventListener("click", retryFn);
    actions.appendChild(btn);
    box.append(h, p, actions);
    container.appendChild(box);
  }

  function shouldShowFilenameSubrow(pkg, query) {
    const canonical = pkg.version ? pkg.name + "-" + pkg.version + ".apk" : "";
    if (!canonical || pkg.filename !== canonical) return true;
    if (query && !pkg.name.toLowerCase().includes(query) && pkg.filename.toLowerCase().includes(query)) {
      return true;
    }
    return false;
  }

  function buildPackageTable(items, mobileSelectBtn) {
    const wrap = document.createElement("div");
    wrap.className = "table-wrap";
    const table = document.createElement("table");
    table.className = "pkg-table";

    const thead = document.createElement("thead");
    const headRow = document.createElement("tr");

    const thChk = document.createElement("th");
    thChk.className = "col-check";
    const masterLabel = document.createElement("label");
    masterLabel.className = "check-hit";
    const masterChk = document.createElement("input");
    masterChk.type = "checkbox";
    masterChk.className = "pkg-check";
    masterChk.setAttribute("aria-label", "全选本组");
    masterLabel.appendChild(masterChk);
    thChk.appendChild(masterLabel);

    const thName = document.createElement("th");
    thName.scope = "col";
    thName.textContent = "软件包";
    const thVer = document.createElement("th");
    thVer.scope = "col";
    thVer.className = "col-ver";
    thVer.textContent = "版本";
    const thSize = document.createElement("th");
    thSize.scope = "col";
    thSize.className = "col-size";
    thSize.textContent = "大小";
    const thAct = document.createElement("th");
    thAct.scope = "col";
    thAct.className = "col-actions";
    thAct.textContent = "操作";

    headRow.append(thChk, thName, thVer, thSize, thAct);
    thead.appendChild(headRow);
    table.appendChild(thead);

    const tbody = document.createElement("tbody");
    const rowEntries = [];
    const q = state.query.trim().toLowerCase();

    for (const p of items) {
      const tr = document.createElement("tr");
      const isChecked = state.selected.has(p.filename);
      if (isChecked) tr.classList.add("is-selected");

      const tdChk = document.createElement("td");
      tdChk.className = "col-check";
      const chkLabel = document.createElement("label");
      chkLabel.className = "check-hit";
      const chk = document.createElement("input");
      chk.type = "checkbox";
      chk.className = "pkg-check";
      chk.checked = isChecked;
      chk.setAttribute("aria-label", "选择 " + p.name);
      chk.addEventListener("change", () => {
        if (chk.checked) {
          state.selected.set(p.filename, p);
          tr.classList.add("is-selected");
        } else {
          state.selected.delete(p.filename);
          tr.classList.remove("is-selected");
        }
        syncGroupCheckbox(masterChk, mobileSelectBtn, items);
        updateBatchBar();
        if (state.selectedOnly) render();
      });
      chkLabel.appendChild(chk);
      tdChk.appendChild(chkLabel);
      rowEntries.push({ pkg: p, chk, tr });

      const tdMain = document.createElement("td");
      tdMain.className = "col-main";
      const nameEl = document.createElement("span");
      nameEl.className = "pkg-name";
      nameEl.textContent = p.name;
      nameEl.title = p.filename;
      tdMain.appendChild(nameEl);
      if (shouldShowFilenameSubrow(p, q)) {
        const fileEl = document.createElement("span");
        fileEl.className = "pkg-file";
        fileEl.textContent = p.filename;
        tdMain.appendChild(fileEl);
      }

      const tdVer = document.createElement("td");
      tdVer.className = "col-ver";
      const verEl = document.createElement("span");
      verEl.className = "pkg-ver";
      verEl.textContent = p.version || "-";
      tdVer.appendChild(verEl);

      const tdSize = document.createElement("td");
      tdSize.className = "col-size";
      tdSize.textContent = formatBytes(p.size);

      const tdAct = document.createElement("td");
      tdAct.className = "col-actions";
      const actions = document.createElement("div");
      actions.className = "row-actions";

      if (p.i18n_filename && getCategory(p) !== "i18n") {
        const i18nLink = document.createElement("a");
        i18nLink.className = "i18n-link action-slot-i18n";
        i18nLink.href = state.downloadBase + "/" + encodeURIComponent(p.i18n_filename);
        i18nLink.setAttribute("download", p.i18n_filename);
        i18nLink.title = p.i18n_filename;
        i18nLink.setAttribute("aria-label", "下载 " + p.name + " 中文包");
        i18nLink.textContent = "中文包";
        actions.appendChild(i18nLink);
      }

      const dl = document.createElement("a");
      dl.className = "dl-link action-slot-dl";
      dl.href = state.downloadBase + "/" + encodeURIComponent(p.filename);
      dl.setAttribute("download", p.filename);
      dl.setAttribute("aria-label", "下载 " + p.name);
      dl.textContent = "下载";
      actions.appendChild(dl);

      const copyBtn = document.createElement("button");
      copyBtn.type = "button";
      copyBtn.className = "copy-inline action-slot-copy";
      copyBtn.textContent = "复制命令";
      const cmd = p.i18n_name ? "apk add " + p.name + " " + p.i18n_name : "apk add " + p.name;
      copyBtn.title = "复制：" + cmd;
      copyBtn.setAttribute("aria-label", "复制 " + p.name + " 安装命令");
      copyBtn.addEventListener("click", () => copyText(cmd, copyBtn, "复制命令", "已复制 " + p.name + " 安装命令"));
      actions.appendChild(copyBtn);

      tdAct.appendChild(actions);
      tr.append(tdChk, tdMain, tdVer, tdSize, tdAct);
      tbody.appendChild(tr);
    }

    const toggleGroupAll = (checked) => {
      for (const row of rowEntries) {
        row.chk.checked = checked;
        if (checked) {
          state.selected.set(row.pkg.filename, row.pkg);
          row.tr.classList.add("is-selected");
        } else {
          state.selected.delete(row.pkg.filename);
          row.tr.classList.remove("is-selected");
        }
      }
      syncGroupCheckbox(masterChk, mobileSelectBtn, items);
      updateBatchBar();
      if (state.selectedOnly && !checked) render();
    };

    syncGroupCheckbox(masterChk, mobileSelectBtn, items);
    masterChk.addEventListener("change", () => toggleGroupAll(masterChk.checked));
    if (mobileSelectBtn) {
      mobileSelectBtn.addEventListener("click", () => toggleGroupAll(!masterChk.checked));
    }

    table.appendChild(tbody);
    wrap.appendChild(table);
    return wrap;
  }

  function formatFailureReason(source, rawReason) {
    const raw = (rawReason || "").trim();
    if (!raw) return { text: "编译失败", raw: "" };
    const m = raw.match(/package\/feeds\/[^/]+\/([^\s]+)\s+failed to build/i);
    if (m) {
      const failedPkg = m[1];
      if (failedPkg === source) {
        return { text: "编译失败（查看构建日志）", raw };
      }
      return { text: "依赖 " + failedPkg + " 编译失败", raw };
    }
    return { text: raw, raw };
  }

  function buildFailedTable(failed) {
    const wrap = document.createElement("div");
    wrap.className = "table-wrap";
    const table = document.createElement("table");
    table.className = "pkg-table fail-table";

    const thead = document.createElement("thead");
    thead.innerHTML =
      '<tr><th scope="col">源码目录</th><th scope="col" class="fail-reason-col">原因</th><th scope="col" class="col-actions">操作</th></tr>';
    table.appendChild(thead);

    const tbody = document.createElement("tbody");
    for (const item of failed) {
      const tr = document.createElement("tr");

      const tdSrc = document.createElement("td");
      tdSrc.className = "col-main";
      const nameEl = document.createElement("span");
      nameEl.className = "pkg-name";
      nameEl.textContent = item.source;
      tdSrc.appendChild(nameEl);

      const tdReason = document.createElement("td");
      tdReason.className = "fail-reason-col";
      const reasonEl = document.createElement("span");
      reasonEl.className = "fail-text";
      const formatted = formatFailureReason(item.source, item.reason);
      reasonEl.textContent = formatted.text;
      if (formatted.raw && formatted.raw !== formatted.text) {
        reasonEl.title = formatted.raw;
      }
      tdReason.appendChild(reasonEl);

      const tdAct = document.createElement("td");
      tdAct.className = "col-actions";
      if (item.log) {
        const a = document.createElement("a");
        a.className = "i18n-link";
        a.href = state.metaPath + "/" + item.log;
        a.target = "_blank";
        a.rel = "noopener";
        a.setAttribute("aria-label", "查看 " + item.source + " 构建日志");
        a.textContent = "查看日志";
        tdAct.appendChild(a);
      }

      tr.append(tdSrc, tdReason, tdAct);
      tbody.appendChild(tr);
    }

    table.appendChild(tbody);
    wrap.appendChild(table);
    return wrap;
  }

  function sortItems(items) {
    return items.slice().sort((a, b) => {
      if (state.sort === "size-desc") return (b.size || 0) - (a.size || 0);
      if (state.sort === "size-asc") return (a.size || 0) - (b.size || 0);
      return a.name.localeCompare(b.name);
    });
  }

  function syncSortAvailability() {
    const isFailed = state.category === "failed";
    sortWrap.classList.toggle("hidden", isFailed);
    const groupOpt = sortSelect.querySelector('option[value="group"]');
    const canGroup = state.category === "all" && !state.query.trim() && !state.selectedOnly;
    if (groupOpt) {
      groupOpt.disabled = !canGroup;
      if (!canGroup && sortSelect.value === "group") {
        sortSelect.value = "name";
      } else if (canGroup && state.sort === "group") {
        sortSelect.value = "group";
      }
    }
  }

  function updateTabCounts() {
    const m = state.manifest;
    if (!m) return;
    const q = state.query.trim().toLowerCase();
    const pkgs = m.packages || [];
    const failed = m.failed || [];

    const counts = { all: 0, bin: 0, luci: 0, theme: 0, i18n: 0, failed: 0 };
    for (const p of pkgs) {
      if (state.selectedOnly && !state.selected.has(p.filename)) continue;
      if (
        q &&
        !p.name.toLowerCase().includes(q) &&
        !p.filename.toLowerCase().includes(q) &&
        !(p.version || "").toLowerCase().includes(q)
      ) {
        continue;
      }
      counts.all += 1;
      const c = getCategory(p);
      if (counts[c] !== undefined) counts[c] += 1;
    }
    for (const f of failed) {
      if (!q || f.source.toLowerCase().includes(q) || (f.reason || "").toLowerCase().includes(q)) {
        counts.failed += 1;
      }
    }

    for (const el of document.querySelectorAll("[data-count]")) {
      const k = el.dataset.count;
      if (counts[k] !== undefined) el.textContent = String(counts[k]);
    }
    return counts;
  }

  function selectTab(cat, skipUrlSync) {
    if (!VALID_CATS.has(cat)) cat = "all";
    state.category = cat;
    const isFailed = cat === "failed";

    for (const el of categoryTabsEl.querySelectorAll('button[role="tab"]')) {
      const active = !isFailed && el.dataset.cat === cat;
      el.setAttribute("aria-selected", active ? "true" : "false");
      el.tabIndex = active || (isFailed && el.dataset.cat === "all") ? 0 : -1;
    }
    tabFailedBtn.setAttribute("aria-pressed", isFailed ? "true" : "false");

    const panel = document.getElementById("catalog-root");
    panel.setAttribute("aria-labelledby", isFailed ? "tab-failed" : "tab-" + cat);

    searchInput.placeholder = isFailed ? "搜索失败源码或错误" : "搜索包名、版本或文件名";
    syncSortAvailability();
    updateBatchBar();
    if (!skipUrlSync) syncUrlState();
    render();
  }

  function render() {
    const m = state.manifest;
    const container = document.getElementById("catalog-root");
    const statusEl = document.getElementById("list-status");
    if (!m) return;

    container.setAttribute("aria-busy", "false");
    container.innerHTML = "";
    const q = state.query.trim().toLowerCase();
    const counts = updateTabCounts() || { all: 0, failed: 0 };
    syncSortAvailability();

    if (state.category === "failed") {
      const failed = (m.failed || []).filter(
        (f) => !q || f.source.toLowerCase().includes(q) || (f.reason || "").toLowerCase().includes(q)
      );
      statusEl.textContent = failed.length + " 项失败记录";
      if (failed.length === 0) {
        const box = document.createElement("div");
        box.className = "empty-state";
        const t = document.createElement("p");
        t.className = "state-title";
        t.textContent = q ? "未找到匹配的失败记录" : "无失败记录";
        const actions = document.createElement("div");
        actions.className = "state-actions";
        if (q) {
          const clr = document.createElement("button");
          clr.type = "button";
          clr.className = "state-btn";
          clr.textContent = "清空搜索";
          clr.addEventListener("click", clearSearch);
          actions.appendChild(clr);
        }
        const back = document.createElement("button");
        back.type = "button";
        back.className = "state-btn state-btn-primary";
        back.textContent = "返回全部软件包";
        back.addEventListener("click", () => selectTab("all"));
        actions.appendChild(back);
        box.append(t, actions);
        container.appendChild(box);
        return;
      }
      container.appendChild(buildFailedTable(failed));
      return;
    }

    const allPkgs = m.packages || [];
    const filtered = allPkgs.filter((p) => {
      if (state.selectedOnly && !state.selected.has(p.filename)) return false;
      if (state.category !== "all" && getCategory(p) !== state.category) return false;
      if (!q) return true;
      return (
        p.name.toLowerCase().includes(q) ||
        p.filename.toLowerCase().includes(q) ||
        (p.version || "").toLowerCase().includes(q)
      );
    });

    const filteredBytes = filtered.reduce((s, p) => s + (p.size || 0), 0);
    statusEl.textContent =
      filtered.length === allPkgs.length
        ? allPkgs.length + " 个软件包 · " + formatBytes(filteredBytes)
        : filtered.length + " / " + allPkgs.length + " 个软件包 · " + formatBytes(filteredBytes);

    if (filtered.length === 0) {
      const box = document.createElement("div");
      box.className = "empty-state";
      const t = document.createElement("p");
      t.className = "state-title";
      t.textContent = q ? "未找到 “" + state.query.trim() + "”" : "当前筛选无匹配项";
      box.appendChild(t);

      const otherMatches = state.category !== "all" ? counts.all : 0;
      if (otherMatches > 0) {
        const d = document.createElement("p");
        d.className = "state-desc";
        d.textContent = "「全部」分类中有 " + otherMatches + " 项匹配";
        box.appendChild(d);
      }

      const actions = document.createElement("div");
      actions.className = "state-actions";
      if (otherMatches > 0) {
        const allBtn = document.createElement("button");
        allBtn.type = "button";
        allBtn.className = "state-btn state-btn-primary";
        allBtn.textContent = "查看全部 (" + otherMatches + ")";
        allBtn.addEventListener("click", () => selectTab("all"));
        actions.appendChild(allBtn);
      }
      if (q) {
        const clrBtn = document.createElement("button");
        clrBtn.type = "button";
        clrBtn.className = "state-btn";
        clrBtn.textContent = "清空搜索";
        clrBtn.addEventListener("click", clearSearch);
        actions.appendChild(clrBtn);
      }
      if (state.selectedOnly) {
        const offBtn = document.createElement("button");
        offBtn.type = "button";
        offBtn.className = "state-btn";
        offBtn.textContent = "退出仅看已选";
        offBtn.addEventListener("click", () => {
          state.selectedOnly = false;
          updateBatchBar();
          render();
        });
        actions.appendChild(offBtn);
      }
      if (actions.children.length > 0) box.appendChild(actions);
      container.appendChild(box);
      return;
    }

    if (state.category === "all" && state.sort === "group" && !q && !state.selectedOnly) {
      const groups = [
        { key: "bin", title: "核心程序", items: [] },
        { key: "luci", title: "LuCI 插件", items: [] },
        { key: "theme", title: "主题", items: [] },
      ];
      const i18nItems = [];
      const map = Object.fromEntries(groups.map((g) => [g.key, g.items]));

      for (const p of filtered) {
        const c = getCategory(p);
        if (c === "i18n") i18nItems.push(p);
        else if (map[c]) map[c].push(p);
        else map.bin.push(p);
      }

      for (const g of groups) {
        if (g.items.length === 0) continue;
        const sec = document.createElement("div");
        sec.className = "group-block";

        const hdr = document.createElement("div");
        hdr.className = "group-header";
        const h2 = document.createElement("h2");
        h2.className = "group-title";
        h2.textContent = g.title;

        const metaWrap = document.createElement("div");
        metaWrap.className = "group-meta-wrap";
        const meta = document.createElement("span");
        meta.className = "group-meta";
        const gSize = g.items.reduce((s, x) => s + (x.size || 0), 0);
        meta.textContent = g.items.length + " · " + formatBytes(gSize);

        const mobileSelBtn = document.createElement("button");
        mobileSelBtn.type = "button";
        mobileSelBtn.className = "group-select-btn";
        mobileSelBtn.textContent = "全选本组";

        metaWrap.append(meta, mobileSelBtn);
        hdr.append(h2, metaWrap);

        sec.append(hdr, buildPackageTable(sortItems(g.items), mobileSelBtn));
        container.appendChild(sec);
      }

      if (i18nItems.length > 0) {
        const details = document.createElement("details");
        details.className = "i18n-disclosure";
        const summary = document.createElement("summary");
        summary.textContent = "中文语言包（" + i18nItems.length + "）";
        const stateLabel = document.createElement("span");
        stateLabel.className = "disclosure-state";
        summary.appendChild(stateLabel);
        details.append(summary, buildPackageTable(sortItems(i18nItems), null));
        container.appendChild(details);
      }
      return;
    }

    container.appendChild(buildPackageTable(sortItems(filtered), null));
  }

  function updateFeedSnippet(metaPath, downloadBase, archLabel) {
    const rootUrl = siteRootUrl();
    const series = (state.catalog && state.catalog.openwrt_series) || "25.12";
    const feedUrl = downloadBase + "/packages.adb";
    const keyUrl = rootUrl + "/public-key.pem";
    const feedBase = downloadBase.replace(/\/[^/]+$/, "");
    document.getElementById("setup-cmd").textContent =
      'ARCH="$(. /etc/openwrt_release && echo "$DISTRIB_ARCH")"\n' +
      'KEY="' + keyUrl + '"\n' +
      'FEED="' + feedBase + '/' + series + '-${ARCH}/packages.adb"\n' +
      'wget -O /etc/apk/keys/openwrt-packages.pem "$KEY"\n' +
      'echo "$FEED" > /etc/apk/repositories.d/openwrt-packages.list\n' +
      "apk update";

    document.getElementById("feed-arch-label").textContent = archLabel ? "自动匹配本机架构（当前预览 " + archLabel + "）" : "自动匹配本机架构";

    const idxLink = document.getElementById("feed-index-link");
    idxLink.href = feedUrl;
    idxLink.classList.remove("is-disabled");
    idxLink.removeAttribute("aria-disabled");

    const shaLink = document.getElementById("feed-sha-link");
    shaLink.href = metaPath + "/sha256sums";
    shaLink.classList.remove("is-disabled");
    shaLink.removeAttribute("aria-disabled");

    const footerSha = document.getElementById("footer-sha-link");
    footerSha.href = metaPath + "/sha256sums";
    footerSha.classList.remove("is-disabled");
    footerSha.removeAttribute("aria-disabled");
  }

  function loadArch(archEntry, initialHash) {
    if (!archEntry) return;
    if (state.abortController) state.abortController.abort();
    const controller = new AbortController();
    state.abortController = controller;
    const seq = ++state.loadSeq;

    state.currentArchEntry = archEntry;
    state.currentArch = archEntry.arch;
    state.metaPath = archEntry.meta_path;
    state.downloadBase = archEntry.download_base;
    state.manifest = null;
    state.byFilename.clear();
    state.selected.clear();
    state.selectedOnly = false;
    updateBatchBar();
    updateFeedSnippet(archEntry.meta_path, archEntry.download_base, archEntry.arch);

    archTriggerText.textContent = archEntry.arch + " · " + archEntry.target;
    archTrigger.title = archEntry.arch + " · " + archEntry.target + " (" + archEntry.package_count + ")";
    document.title = archEntry.arch + " · OpenWrt APK";
    localStorage.setItem("openwrt-oss-arch", archEntry.arch);
    syncUrlState();
    renderArchList();
    renderSkeleton();

    fetch(archEntry.meta_path + "/manifest.json", { cache: "no-store", signal: controller.signal })
      .then((res) => {
        if (!res.ok) throw new Error("HTTP " + res.status);
        return res.json();
      })
      .then((data) => {
        if (seq !== state.loadSeq) return;
        state.manifest = data;
        const pkgs = data.packages || [];
        const failed = data.failed || [];
        state.byFilename = new Map(pkgs.map((p) => [p.filename, p]));

        if (data.download_base) {
          state.downloadBase = data.download_base;
          updateFeedSnippet(archEntry.meta_path, data.download_base, data.arch);
        }

        document.getElementById("header-target").textContent = data.openwrt_release + " / " + data.arch;
        const summaryEl = document.getElementById("summary-line");
        summaryEl.innerHTML = "";
        const appendItem = (text, cls, title) => {
          const el = document.createElement("span");
          el.className = cls || "meta-item";
          el.textContent = text;
          if (title) el.title = title;
          summaryEl.appendChild(el);
        };
        appendItem(data.openwrt_release, "meta-item summary-ver");
        appendItem("ECDSA 签名");
        appendItem("更新于 " + data.built_at);
        appendItem("每日自动增量构建");
        const topCommit = state.catalog?.kenzo_commit || "";
        if (data.kenzo_commit && topCommit && data.kenzo_commit !== topCommit) {
          appendItem(
            "滞后于最新提交",
            "meta-stale",
            "本架构停留在 " + data.kenzo_commit + "，最新构建提交为 " + topCommit + "，下次构建将自动补齐"
          );
        }

        document.getElementById("metric-ok").textContent = String(pkgs.length);
        const totalBytes = pkgs.reduce((acc, p) => acc + (p.size || 0), 0);
        document.getElementById("metric-size").textContent = formatBytes(totalBytes);

        const failBtn = document.getElementById("metric-fail");
        failBtn.textContent = String(failed.length);
        failBtn.disabled = failed.length === 0;
        failBtn.classList.toggle("is-danger", failed.length > 0);
        failBtn.setAttribute(
          "aria-label",
          failed.length > 0 ? "失败 " + failed.length + " 项，查看失败列表" : "无失败项"
        );
        tabFailedBtn.classList.toggle("hidden", failed.length === 0);

        const footerCommit = document.getElementById("footer-commit");
        footerCommit.innerHTML = "";
        footerCommit.append(document.createTextNode(data.target + " · "));
        if (data.kenzo_commit) {
          const shaLink = document.createElement("a");
          shaLink.href = "https://github.com/kenzok8/openwrt-packages/commit/" + encodeURIComponent(data.kenzo_commit);
          shaLink.target = "_blank";
          shaLink.rel = "noopener";
          shaLink.textContent = data.kenzo_commit;
          footerCommit.appendChild(shaLink);
        } else {
          footerCommit.append(document.createTextNode("-"));
        }
        footerCommit.append(document.createTextNode(" · GitHub Actions"));

        announce("已加载 " + data.arch + "，" + pkgs.length + " 个软件包");

        if (initialHash === "#failed" && failed.length > 0) {
          selectTab("failed", true);
        } else if (initialHash === "#feed-setup") {
          setFeedOpen(true);
          selectTab(state.category, true);
        } else {
          if (state.category === "failed" && failed.length === 0) state.category = "all";
          selectTab(state.category, true);
        }
      })
      .catch((err) => {
        if (err && err.name === "AbortError") return;
        if (seq !== state.loadSeq) return;
        document.getElementById("summary-line").textContent = "加载 " + archEntry.arch + " 清单失败";
        document.getElementById("list-status").textContent = "加载失败";
        renderErrorState(
          "无法加载 " + archEntry.arch + " 软件包清单",
          "请检查网络连接后重试。",
          () => loadArch(archEntry, ""),
          "重新加载 " + archEntry.arch
        );
      });
  }

  /* Searchable 35-arch picker */
  function getFilteredArches() {
    const arches = state.catalog?.arches || [];
    const q = state.archFilter.trim().toLowerCase();
    if (!q) return arches;
    return arches.filter(
      (a) =>
        a.arch.toLowerCase().includes(q) ||
        (a.target || "").toLowerCase().includes(q) ||
        (a.family || "").toLowerCase().includes(q)
    );
  }

  function renderQuickArches() {
    const arches = state.catalog?.arches || [];
    const byName = new Map(arches.map((a) => [a.arch, a]));
    const picks = QUICK_ARCHES.map((k) => byName.get(k)).filter(Boolean);
    if (picks.length === 0 || state.archFilter.trim()) {
      archQuick.classList.add("hidden");
      return;
    }
    archQuick.innerHTML = "";
    const lbl = document.createElement("span");
    lbl.className = "arch-quick-label";
    lbl.textContent = "常用：";
    archQuick.appendChild(lbl);
    for (const a of picks) {
      const btn = document.createElement("button");
      btn.type = "button";
      btn.className = "arch-quick-btn";
      btn.textContent = a.arch;
      if (a.arch === state.currentArch) btn.setAttribute("aria-current", "true");
      btn.addEventListener("click", () => {
        closeArchPopover(true);
        if (a.arch !== state.currentArch) loadArch(a, "");
      });
      archQuick.appendChild(btn);
    }
    archQuick.classList.remove("hidden");
  }

  function renderArchList() {
    renderQuickArches();
    const list = getFilteredArches();
    archListbox.innerHTML = "";
    if (list.length === 0) {
      const empty = document.createElement("div");
      empty.className = "arch-empty";
      empty.textContent = "无匹配架构";
      archListbox.appendChild(empty);
      state.focusedArchIdx = -1;
      return;
    }

    const byFamily = new Map();
    for (const a of list) {
      const fam = a.family || "Other";
      if (!byFamily.has(fam)) byFamily.set(fam, []);
      byFamily.get(fam).push(a);
    }

    let flatIdx = 0;
    for (const fam of FAMILY_ORDER) {
      const items = byFamily.get(fam);
      if (!items || items.length === 0) continue;
      const lbl = document.createElement("div");
      lbl.className = "arch-group-label";
      lbl.textContent = fam + " (" + items.length + ")";
      archListbox.appendChild(lbl);

      for (const a of items) {
        const idx = flatIdx++;
        const optId = "arch-opt-" + idx;
        const btn = document.createElement("button");
        btn.type = "button";
        btn.id = optId;
        btn.className = "arch-option" + (idx === state.focusedArchIdx ? " is-focused" : "");
        btn.setAttribute("role", "option");
        btn.setAttribute("aria-selected", a.arch === state.currentArch ? "true" : "false");
        btn.dataset.arch = a.arch;

        const nameSpan = document.createElement("span");
        nameSpan.className = "arch-option-name";
        nameSpan.textContent = a.arch;
        const metaSpan = document.createElement("span");
        metaSpan.className = "arch-option-meta";
        metaSpan.textContent = a.target + " · " + a.package_count;
        const topCommit = state.catalog?.kenzo_commit || "";
        if (a.kenzo_commit && topCommit && a.kenzo_commit !== topCommit) {
          const staleTag = document.createElement("span");
          staleTag.className = "arch-option-stale";
          staleTag.textContent = "滞后";
          staleTag.title = "停留在 " + a.kenzo_commit + "（最新 " + topCommit + "）";
          metaSpan.appendChild(staleTag);
        }

        btn.append(nameSpan, metaSpan);
        btn.addEventListener("click", () => {
          closeArchPopover(true);
          if (a.arch !== state.currentArch) loadArch(a, "");
        });
        archListbox.appendChild(btn);
      }
    }
    const activeOpt = archListbox.querySelector(".arch-option.is-focused");
    archSearch.setAttribute("aria-activedescendant", activeOpt ? activeOpt.id : "");
  }

  function openArchPopover() {
    state.archFilter = "";
    state.focusedArchIdx = -1;
    archSearch.value = "";
    renderArchList();
    archPopover.classList.remove("hidden");
    archTrigger.setAttribute("aria-expanded", "true");
    requestAnimationFrame(() => {
      archSearch.focus();
      const active = archListbox.querySelector('[aria-selected="true"]');
      if (active) active.scrollIntoView({ block: "nearest" });
    });
  }

  function closeArchPopover(returnFocus) {
    if (archPopover.classList.contains("hidden")) return;
    archPopover.classList.add("hidden");
    archTrigger.setAttribute("aria-expanded", "false");
    if (returnFocus) archTrigger.focus();
  }

  archTrigger.addEventListener("click", () => {
    if (archPopover.classList.contains("hidden")) openArchPopover();
    else closeArchPopover(false);
  });

  archSearch.addEventListener("input", (e) => {
    state.archFilter = e.target.value;
    state.focusedArchIdx = 0;
    renderArchList();
  });

  archSearch.addEventListener("keydown", (e) => {
    const opts = Array.from(archListbox.querySelectorAll(".arch-option"));
    if (e.key === "Escape") {
      e.preventDefault();
      closeArchPopover(true);
    } else if (e.key === "ArrowDown" && opts.length > 0) {
      e.preventDefault();
      state.focusedArchIdx = (state.focusedArchIdx + 1) % opts.length;
      renderArchList();
      archListbox.querySelector(".arch-option.is-focused")?.scrollIntoView({ block: "nearest" });
    } else if (e.key === "ArrowUp" && opts.length > 0) {
      e.preventDefault();
      state.focusedArchIdx = state.focusedArchIdx <= 0 ? opts.length - 1 : state.focusedArchIdx - 1;
      renderArchList();
      archListbox.querySelector(".arch-option.is-focused")?.scrollIntoView({ block: "nearest" });
    } else if (e.key === "Enter" && opts.length > 0) {
      e.preventDefault();
      const targetBtn = archListbox.querySelector(".arch-option.is-focused") || opts[0];
      targetBtn?.click();
    }
  });

  document.addEventListener("click", (e) => {
    if (!archPicker.contains(e.target)) closeArchPopover(false);
  });

  document.getElementById("copy-print-arch").addEventListener("click", (e) => {
    copyText("grep DISTRIB_ARCH /etc/openwrt_release", e.currentTarget, "复制命令", "已复制查询架构命令");
  });

  /* Search & keyboard shortcuts */
  function syncSearchDecorations() {
    const hasText = searchInput.value.length > 0;
    searchClear.classList.toggle("hidden", !hasText);
    searchKbd.classList.toggle("hidden", hasText || document.activeElement === searchInput);
  }

  function clearSearch() {
    searchInput.value = "";
    state.query = "";
    syncSearchDecorations();
    syncUrlState();
    render();
    searchInput.focus();
  }

  searchInput.addEventListener("input", (e) => {
    state.query = e.target.value;
    syncSearchDecorations();
    syncUrlState();
    render();
  });

  searchInput.addEventListener("focus", syncSearchDecorations);
  searchInput.addEventListener("blur", syncSearchDecorations);
  searchClear.addEventListener("click", clearSearch);

  searchInput.addEventListener("keydown", (e) => {
    if (e.key === "Escape") {
      if (searchInput.value) {
        e.preventDefault();
        clearSearch();
      } else {
        searchInput.blur();
      }
    }
  });

  document.addEventListener("keydown", (e) => {
    if (
      e.key === "/" &&
      document.activeElement !== searchInput &&
      document.activeElement !== archSearch &&
      !e.ctrlKey &&
      !e.metaKey &&
      !e.altKey
    ) {
      e.preventDefault();
      searchInput.focus();
    } else if (e.key === "Escape" && !archPopover.classList.contains("hidden")) {
      closeArchPopover(true);
    } else if (
      e.key === "Escape" &&
      !feedDrawer.classList.contains("hidden") &&
      feedDrawer.contains(document.activeElement)
    ) {
      setFeedOpen(false);
      feedToggle.focus();
    }
  });

  sortSelect.addEventListener("change", (e) => {
    state.sort = e.target.value;
    render();
  });

  /* WAI-ARIA tablist click + keyboard navigation */
  const pkgTabs = Array.from(categoryTabsEl.querySelectorAll('button[role="tab"]'));
  categoryTabsEl.addEventListener("click", (e) => {
    const btn = e.target.closest('button[role="tab"]');
    if (btn) selectTab(btn.dataset.cat);
  });

  categoryTabsEl.addEventListener("keydown", (e) => {
    const idx = pkgTabs.indexOf(document.activeElement);
    if (idx === -1) return;
    let next = -1;
    if (e.key === "ArrowRight") next = (idx + 1) % pkgTabs.length;
    else if (e.key === "ArrowLeft") next = (idx - 1 + pkgTabs.length) % pkgTabs.length;
    else if (e.key === "Home") next = 0;
    else if (e.key === "End") next = pkgTabs.length - 1;
    if (next !== -1) {
      e.preventDefault();
      pkgTabs[next].focus();
      selectTab(pkgTabs[next].dataset.cat);
    }
  });

  tabFailedBtn.addEventListener("click", () => {
    selectTab(state.category === "failed" ? "all" : "failed");
  });

  document.getElementById("metric-fail").addEventListener("click", () => {
    if ((state.manifest?.failed || []).length > 0) selectTab("failed");
  });

  selectedOnlyBtn.addEventListener("click", () => {
    state.selectedOnly = !state.selectedOnly;
    updateBatchBar();
    render();
  });

  batchInfoBtn.addEventListener("click", () => {
    state.selectedOnly = !state.selectedOnly;
    updateBatchBar();
    render();
  });

  batchIncludeI18n.addEventListener("change", updateBatchBar);

  batchDownloadBtn.addEventListener("click", () => {
    const { files } = resolveBatchFiles();
    if (files.length === 0) return;
    batchDownloadBtn.disabled = true;
    files.forEach((p, idx) => {
      setTimeout(() => {
        batchDownloadBtn.textContent = "下载中 " + (idx + 1) + "/" + files.length;
        const a = document.createElement("a");
        a.href = state.downloadBase + "/" + encodeURIComponent(p.filename);
        a.setAttribute("download", p.filename);
        document.body.appendChild(a);
        a.click();
        a.remove();
        if (idx === files.length - 1) {
          setTimeout(() => {
            batchDownloadBtn.disabled = false;
            batchDownloadBtn.textContent = "下载已选";
          }, 400);
        }
      }, idx * 280);
    });
  });

  batchCopyBtn.addEventListener("click", (e) => {
    const { names } = resolveBatchFiles();
    if (names.length === 0) return;
    copyText("apk add " + names.join(" "), e.currentTarget, "复制命令", "已复制批量安装命令");
  });

  batchClearBtn.addEventListener("click", () => {
    state.selected.clear();
    state.selectedOnly = false;
    updateBatchBar();
    render();
  });

  for (const btn of document.querySelectorAll("[data-copy-target]")) {
    btn.addEventListener("click", () => {
      const target = document.getElementById(btn.dataset.copyTarget);
      if (target) copyText(target.textContent, btn, btn.textContent, "已复制软件源配置命令");
    });
  }

  function loadCatalog() {
    renderSkeleton();
    fetch("catalog.json", { cache: "no-store" })
      .then((res) => {
        if (!res.ok) throw new Error("HTTP " + res.status);
        return res.json();
      })
      .then((catalog) => {
        state.catalog = catalog;
        const arches = catalog.arches || [];
        if (arches.length === 0) {
          document.getElementById("summary-line").textContent = "暂无构建记录";
          renderErrorState("等待首次构建发布", "GitHub Actions 完成后将自动生成软件包列表。", loadCatalog);
          return;
        }

        const params = new URLSearchParams(window.location.search);
        const paramArch = params.get("arch");
        const paramCat = params.get("cat");
        const paramQ = params.get("q");
        if (paramCat && VALID_CATS.has(paramCat)) state.category = paramCat;
        if (paramQ) {
          state.query = paramQ;
          searchInput.value = paramQ;
          syncSearchDecorations();
        }

        const savedArch = localStorage.getItem("openwrt-oss-arch");
        const chosen =
          arches.find((a) => a.arch === paramArch) ||
          arches.find((a) => a.arch === savedArch) ||
          arches.find((a) => a.arch === catalog.default_arch) ||
          arches[0];

        loadArch(chosen, location.hash);
      })
      .catch(() => {
        document.getElementById("summary-line").textContent = "加载架构目录失败";
        document.getElementById("list-status").textContent = "加载失败";
        renderErrorState("无法读取构建目录", "可能首次构建尚未发布，或网络连接异常。", loadCatalog, "重新加载构建目录");
      });
  }

  syncSearchDecorations();
  loadCatalog();
})();
