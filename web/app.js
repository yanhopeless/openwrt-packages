(() => {
  const root = document.documentElement;
  const headerEl = document.getElementById("site-header");
  const toggleBtn = document.getElementById("theme-toggle");
  const archSelect = document.getElementById("arch-select");

  function resolveTheme() {
    const saved = localStorage.getItem("openwrt-oss-theme");
    if (saved === "dark" || saved === "light") return saved;
    return window.matchMedia("(prefers-color-scheme: dark)").matches ? "dark" : "light";
  }

  function applyTheme(theme) {
    root.setAttribute("data-theme", theme);
    toggleBtn.textContent = theme === "dark" ? "浅色" : "深色";
  }

  applyTheme(resolveTheme());
  toggleBtn.addEventListener("click", () => {
    const next = root.getAttribute("data-theme") === "dark" ? "light" : "dark";
    localStorage.setItem("openwrt-oss-theme", next);
    applyTheme(next);
  });

  function syncScrollState() {
    headerEl.classList.toggle("is-scrolled", window.scrollY > 4);
  }
  window.addEventListener("scroll", syncScrollState, { passive: true });
  syncScrollState();

  const state = {
    catalog: null,
    currentArch: null,
    metaPath: "",
    downloadBase: "",
    manifest: null,
    category: "all",
    query: "",
    sort: "group",
    selected: new Map(),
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

  function copyText(text, btn, idleLabel) {
    const done = () => {
      btn.textContent = "已复制";
      setTimeout(() => {
        btn.textContent = idleLabel;
      }, 1500);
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

  function updateBatchBar() {
    const bar = document.getElementById("batch-bar");
    const info = document.getElementById("batch-info");
    const count = state.selected.size;
    if (count === 0) {
      bar.classList.add("hidden");
      document.body.classList.remove("has-batch");
      return;
    }
    let totalBytes = 0;
    for (const p of state.selected.values()) {
      totalBytes += p.size || 0;
    }
    info.textContent = "已选 " + count + " 项 · " + formatBytes(totalBytes);
    bar.classList.remove("hidden");
    document.body.classList.add("has-batch");
  }

  function syncGroupCheckbox(masterChk, items) {
    let selectedInGroup = 0;
    for (const p of items) {
      if (state.selected.has(p.filename)) selectedInGroup += 1;
    }
    masterChk.checked = items.length > 0 && selectedInGroup === items.length;
    masterChk.indeterminate = selectedInGroup > 0 && selectedInGroup < items.length;
  }

  function buildPackageTable(items) {
    const wrap = document.createElement("div");
    wrap.className = "table-wrap";

    const table = document.createElement("table");
    table.className = "pkg-table";

    const thead = document.createElement("thead");
    const headRow = document.createElement("tr");

    const thChk = document.createElement("th");
    thChk.scope = "col";
    thChk.className = "col-check";
    const masterChk = document.createElement("input");
    masterChk.type = "checkbox";
    masterChk.className = "pkg-check";
    masterChk.setAttribute("aria-label", "全选本组");
    thChk.appendChild(masterChk);

    const thPkg = document.createElement("th");
    thPkg.scope = "col";
    thPkg.textContent = "软件包";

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

    headRow.append(thChk, thPkg, thVer, thSize, thAct);
    thead.appendChild(headRow);
    table.appendChild(thead);

    const tbody = document.createElement("tbody");
    const rowEntries = [];

    for (const p of items) {
      const tr = document.createElement("tr");
      const isChecked = state.selected.has(p.filename);
      if (isChecked) tr.classList.add("is-selected");

      const tdChk = document.createElement("td");
      tdChk.className = "col-check";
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
        syncGroupCheckbox(masterChk, items);
        updateBatchBar();
      });
      tdChk.appendChild(chk);
      rowEntries.push({ pkg: p, chk, tr });

      const tdMain = document.createElement("td");
      tdMain.className = "col-main";
      const nameEl = document.createElement("span");
      nameEl.className = "pkg-name";
      nameEl.textContent = p.name;
      const fileEl = document.createElement("span");
      fileEl.className = "pkg-file";
      fileEl.textContent = p.filename;
      tdMain.append(nameEl, fileEl);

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

      const dl = document.createElement("a");
      dl.className = "dl-link";
      dl.href = state.downloadBase + "/" + encodeURIComponent(p.filename);
      dl.setAttribute("download", p.filename);
      dl.textContent = "下载";
      actions.appendChild(dl);

      if (p.i18n_filename && getCategory(p) !== "i18n") {
        const i18nLink = document.createElement("a");
        i18nLink.className = "i18n-link";
        i18nLink.href = state.downloadBase + "/" + encodeURIComponent(p.i18n_filename);
        i18nLink.setAttribute("download", p.i18n_filename);
        i18nLink.title = p.i18n_filename;
        i18nLink.textContent = "中文包";
        actions.appendChild(i18nLink);
      }

      const copyBtn = document.createElement("button");
      copyBtn.type = "button";
      copyBtn.className = "copy-inline";
      copyBtn.textContent = "复制";
      const cmd = p.i18n_name
        ? "apk add " + p.name + "@kenzo " + p.i18n_name + "@kenzo"
        : "apk add " + p.name + "@kenzo";
      copyBtn.addEventListener("click", () => copyText(cmd, copyBtn, "复制"));
      actions.appendChild(copyBtn);

      tdAct.appendChild(actions);
      tr.append(tdChk, tdMain, tdVer, tdSize, tdAct);
      tbody.appendChild(tr);
    }

    syncGroupCheckbox(masterChk, items);
    masterChk.addEventListener("change", () => {
      for (const row of rowEntries) {
        row.chk.checked = masterChk.checked;
        if (masterChk.checked) {
          state.selected.set(row.pkg.filename, row.pkg);
          row.tr.classList.add("is-selected");
        } else {
          state.selected.delete(row.pkg.filename);
          row.tr.classList.remove("is-selected");
        }
      }
      masterChk.indeterminate = false;
      updateBatchBar();
    });

    table.appendChild(tbody);
    wrap.appendChild(table);
    return wrap;
  }

  function buildFailedTable(failed) {
    const wrap = document.createElement("div");
    wrap.className = "table-wrap";
    const table = document.createElement("table");
    table.className = "pkg-table fail-table";

    const thead = document.createElement("thead");
    thead.innerHTML =
      '<tr><th scope="col">源码目录</th><th scope="col" class="fail-reason-col">错误</th><th scope="col" class="col-actions">日志</th></tr>';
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
      reasonEl.textContent = item.reason || "编译失败";
      tdReason.appendChild(reasonEl);

      const tdAct = document.createElement("td");
      tdAct.className = "col-actions";
      if (item.log) {
        const a = document.createElement("a");
        a.className = "dl-link";
        a.href = state.metaPath + "/" + item.log;
        a.target = "_blank";
        a.rel = "noopener";
        a.textContent = "日志";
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

  function selectTab(cat) {
    state.category = cat;
    for (const el of document.querySelectorAll("#category-tabs button")) {
      el.setAttribute("aria-selected", el.dataset.cat === cat ? "true" : "false");
    }
    const sortWrap = document.querySelector(".sort-wrap");
    if (sortWrap) sortWrap.classList.toggle("hidden", cat === "failed");
    render();
  }

  function render() {
    const m = state.manifest;
    const container = document.getElementById("catalog-root");
    const statusEl = document.getElementById("list-status");
    if (!m) return;

    container.innerHTML = "";
    const q = state.query.trim().toLowerCase();

    if (state.category === "failed") {
      const failed = (m.failed || []).filter((f) =>
        !q || f.source.toLowerCase().includes(q) || (f.reason || "").toLowerCase().includes(q)
      );
      statusEl.textContent = failed.length + " 项";
      if (failed.length === 0) {
        const empty = document.createElement("p");
        empty.className = "empty-state";
        empty.textContent = "无失败记录";
        container.appendChild(empty);
        return;
      }
      container.appendChild(buildFailedTable(failed));
      return;
    }

    const allPkgs = m.packages || [];
    const filtered = allPkgs.filter((p) => {
      if (state.category !== "all" && getCategory(p) !== state.category) return false;
      if (!q) return true;
      return (
        p.name.toLowerCase().includes(q) ||
        p.filename.toLowerCase().includes(q) ||
        (p.version || "").toLowerCase().includes(q)
      );
    });

    statusEl.textContent =
      filtered.length === allPkgs.length
        ? allPkgs.length + " 个文件"
        : filtered.length + " / " + allPkgs.length + " 个文件";

    if (filtered.length === 0) {
      const empty = document.createElement("p");
      empty.className = "empty-state";
      empty.textContent = "无匹配项";
      container.appendChild(empty);
      return;
    }

    if (state.category === "all" && state.sort === "group" && !q) {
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
        const meta = document.createElement("span");
        meta.className = "group-meta";
        const gSize = g.items.reduce((s, x) => s + (x.size || 0), 0);
        meta.textContent = g.items.length + " · " + formatBytes(gSize);
        hdr.append(h2, meta);

        sec.append(hdr, buildPackageTable(sortItems(g.items)));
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
        details.append(summary, buildPackageTable(sortItems(i18nItems)));
        container.appendChild(details);
      }
      return;
    }

    container.appendChild(buildPackageTable(sortItems(filtered)));
  }

  function updateFeedSnippet(metaPath, downloadBase) {
    const rootUrl = siteRootUrl();
    const feedUrl = downloadBase + "/packages.adb";
    const keyUrl = rootUrl + "/public-key.pem";
    document.getElementById("setup-cmd").textContent =
      'FEED="' + feedUrl + '"\n' +
      'wget -O /etc/apk/keys/kenzo-oss.pem "' + keyUrl + '"\n' +
      'grep -q "$FEED" /etc/apk/repositories.d/customfeeds.list || \\\n' +
      '  echo "@kenzo $FEED" >> /etc/apk/repositories.d/customfeeds.list\n' +
      'apk update';

    const navIndex = document.getElementById("nav-index");
    navIndex.href = feedUrl;
    navIndex.setAttribute("download", "packages.adb");
    const navSha = document.getElementById("nav-sha");
    navSha.href = metaPath + "/sha256sums";
    navSha.target = "_blank";
    navSha.rel = "noopener";
  }

  function loadArch(archEntry, initialHash) {
    state.currentArch = archEntry.arch;
    state.metaPath = archEntry.meta_path;
    state.downloadBase = archEntry.download_base;
    state.selected.clear();
    updateBatchBar();
    updateFeedSnippet(archEntry.meta_path, archEntry.download_base);

    const url = new URL(window.location.href);
    url.searchParams.set("arch", archEntry.arch);
    window.history.replaceState(null, "", url.toString());
    localStorage.setItem("openwrt-oss-arch", archEntry.arch);

    fetch(archEntry.meta_path + "/manifest.json", { cache: "no-store" })
      .then((res) => {
        if (!res.ok) throw new Error("HTTP " + res.status);
        return res.json();
      })
      .then((data) => {
        state.manifest = data;
        if (data.download_base) {
          state.downloadBase = data.download_base;
          updateFeedSnippet(archEntry.meta_path, data.download_base);
        }
        const pkgs = data.packages || [];
        const failed = data.failed || [];

        document.getElementById("header-target").textContent =
          data.openwrt_release + " / " + data.arch;
        document.getElementById("summary-line").textContent =
          "构建于 " + data.built_at + " · " + data.duration_human + " · 每周三、日 01:00";

        document.getElementById("metric-ok").textContent = String(pkgs.length);
        const totalBytes = pkgs.reduce((acc, p) => acc + (p.size || 0), 0);
        document.getElementById("metric-size").textContent = formatBytes(totalBytes);

        const failBtn = document.getElementById("metric-fail");
        failBtn.textContent = String(failed.length);
        failBtn.classList.toggle("is-danger", failed.length > 0);

        document.getElementById("footer-commit").textContent =
          data.target + " · " + (data.kenzo_commit || "-") + " · GitHub Actions";

        const counts = { all: pkgs.length, bin: 0, luci: 0, theme: 0, i18n: 0, failed: failed.length };
        for (const p of pkgs) {
          const c = getCategory(p);
          if (counts[c] !== undefined) counts[c] += 1;
        }
        for (const el of document.querySelectorAll("[data-count]")) {
          const k = el.dataset.count;
          if (counts[k] !== undefined) el.textContent = String(counts[k]);
        }

        if (initialHash === "#failed") {
          selectTab("failed");
        } else {
          render();
          if (initialHash) {
            const target = document.getElementById(initialHash.slice(1));
            if (target) target.scrollIntoView();
          }
        }
      })
      .catch(() => {
        document.getElementById("summary-line").textContent = "加载清单失败";
      });
  }

  const searchInput = document.getElementById("search-input");
  searchInput.addEventListener("input", (e) => {
    state.query = e.target.value;
    render();
  });

  document.addEventListener("keydown", (e) => {
    if (e.key === "/" && document.activeElement !== searchInput && !e.ctrlKey && !e.metaKey && !e.altKey) {
      e.preventDefault();
      searchInput.focus();
    }
  });

  document.getElementById("sort-select").addEventListener("change", (e) => {
    state.sort = e.target.value;
    render();
  });

  document.getElementById("category-tabs").addEventListener("click", (e) => {
    const btn = e.target.closest("button[data-cat]");
    if (btn) selectTab(btn.dataset.cat);
  });

  document.getElementById("metric-fail").addEventListener("click", () => {
    selectTab("failed");
  });

  archSelect.addEventListener("change", () => {
    const found = (state.catalog?.arches || []).find((a) => a.arch === archSelect.value);
    if (found) loadArch(found, "");
  });

  document.getElementById("batch-download").addEventListener("click", () => {
    const files = Array.from(state.selected.values());
    files.forEach((p, idx) => {
      setTimeout(() => {
        const a = document.createElement("a");
        a.href = state.downloadBase + "/" + encodeURIComponent(p.filename);
        a.setAttribute("download", p.filename);
        document.body.appendChild(a);
        a.click();
        a.remove();
      }, idx * 280);
    });
  });

  document.getElementById("batch-copy").addEventListener("click", (e) => {
    const names = new Set();
    for (const p of state.selected.values()) {
      names.add(p.name + "@kenzo");
      if (p.i18n_name) names.add(p.i18n_name + "@kenzo");
    }
    copyText("apk add " + Array.from(names).join(" "), e.currentTarget, "复制命令");
  });

  document.getElementById("batch-clear").addEventListener("click", () => {
    state.selected.clear();
    updateBatchBar();
    render();
  });

  for (const btn of document.querySelectorAll("[data-copy-target]")) {
    btn.addEventListener("click", () => {
      const target = document.getElementById(btn.dataset.copyTarget);
      if (target) copyText(target.textContent, btn, "复制");
    });
  }

  fetch("catalog.json", { cache: "no-store" })
    .then((res) => {
      if (!res.ok) throw new Error("HTTP " + res.status);
      return res.json();
    })
    .then((catalog) => {
      state.catalog = catalog;
      const arches = catalog.arches || [];
      archSelect.innerHTML = "";

      const familyOrder = ["AArch64", "x86", "ARM", "MIPS", "RISC-V", "LoongArch", "PowerPC", "Other"];
      const byFamily = new Map();
      for (const a of arches) {
        const fam = a.family || "Other";
        if (!byFamily.has(fam)) byFamily.set(fam, []);
        byFamily.get(fam).push(a);
      }

      for (const fam of familyOrder) {
        const list = byFamily.get(fam);
        if (!list || list.length === 0) continue;
        const grp = document.createElement("optgroup");
        grp.label = fam + " (" + list.length + ")";
        for (const a of list) {
          const opt = document.createElement("option");
          opt.value = a.arch;
          opt.textContent = a.arch + " · " + a.target + " (" + a.package_count + ")";
          grp.appendChild(opt);
        }
        archSelect.appendChild(grp);
      }

      const paramArch = new URLSearchParams(window.location.search).get("arch");
      const savedArch = localStorage.getItem("openwrt-oss-arch");
      const chosen =
        arches.find((a) => a.arch === paramArch) ||
        arches.find((a) => a.arch === savedArch) ||
        arches.find((a) => a.arch === catalog.default_arch) ||
        arches[0];

      if (chosen) {
        archSelect.value = chosen.arch;
        loadArch(chosen, location.hash);
      }
    })
    .catch(() => {
      document.getElementById("summary-line").textContent = "暂无构建记录";
      const empty = document.createElement("p");
      empty.className = "empty-state";
      empty.textContent = "等待首次构建发布";
      document.getElementById("catalog-root").appendChild(empty);
    });
})();
