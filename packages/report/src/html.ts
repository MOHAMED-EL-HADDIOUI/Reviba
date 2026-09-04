import type { ReviewResult } from '@reviba/core';

export class HtmlRenderer {
  public render(result: ReviewResult): string {
    // SECURITY: findings carry model- and path-controlled strings. The JSON
    // is embedded inside a <script> block, so a literal "</script>" in any
    // field would break out and execute. Escaping `<` as \u003c keeps the
    // JSON identical after parsing while making breakout impossible.
    const findingsJson = JSON.stringify(result.findings).replace(/</g, '\\u003c');

    return `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8">
  <meta name="viewport" content="width=device-width, initial-scale=1.0">
  <!-- Defense-in-depth: even if a rendering sink is ever missed, injected
       markup cannot exfiltrate anywhere (no network, no plugins, no frames).
       Inline script/style stay allowed because the report needs them; images
       load from the report's own directory only ('self' covers file:// too). -->
  <meta http-equiv="Content-Security-Policy" content="default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; img-src 'self' data:; font-src 'self' data:; connect-src 'none'; frame-src 'none'; object-src 'none'; base-uri 'none'; form-action 'none'">
  <title>Reviba AI Code Review Report</title>
  <style>
    :root {
      --bg: #0d1117;
      --card-bg: #161b22;
      --border: #30363d;
      --text: #c9d1d9;
      --text-bright: #f0f6fc;
      --text-muted: #8b949e;
      --critical: #f85149;
      --warning: #e3b341;
      --suggestion: #58a6ff;
      --success: #3fb950;
      --code-bg: #0b0e14;
    }
    * { box-sizing: border-box; margin: 0; padding: 0; }
    body {
      font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, Helvetica, Arial, sans-serif;
      background-color: var(--bg);
      color: var(--text);
      line-height: 1.5;
      padding: 2rem 1rem;
    }
    .container { max-width: 1100px; margin: 0 auto; }
    header { margin-bottom: 2rem; border-bottom: 1px solid var(--border); padding-bottom: 1.5rem; }
    h1 { color: var(--text-bright); font-size: 1.75rem; display: flex; align-items: center; gap: 0.75rem; }
    .brand-logo { height: 44px; width: auto; background: #ffffff; border-radius: 8px; padding: 4px 8px; }
    .subtitle { color: var(--text-muted); font-size: 0.95rem; margin-top: 0.25rem; }
    footer { margin-top: 2rem; padding-top: 1rem; border-top: 1px solid var(--border); color: var(--text-muted); font-size: 0.8rem; text-align: center; }
    
    .stats-grid {
      display: grid;
      grid-template-columns: repeat(auto-fit, minmax(180px, 1fr));
      gap: 1rem;
      margin-bottom: 2rem;
    }
    .stat-card {
      background: var(--card-bg);
      border: 1px solid var(--border);
      border-radius: 8px;
      padding: 1.2rem;
      text-align: center;
    }
    .stat-val { font-size: 2rem; font-weight: 700; margin-bottom: 0.2rem; }
    .stat-label { font-size: 0.85rem; text-transform: uppercase; color: var(--text-muted); letter-spacing: 0.05em; }
    
    .controls {
      display: flex;
      flex-wrap: wrap;
      gap: 0.75rem;
      margin-bottom: 1.5rem;
      align-items: center;
    }
    .filter-btn {
      background: var(--card-bg);
      border: 1px solid var(--border);
      color: var(--text);
      padding: 0.4rem 0.8rem;
      border-radius: 6px;
      cursor: pointer;
      font-size: 0.85rem;
      transition: all 0.15s ease;
    }
    .filter-btn.active, .filter-btn:hover {
      background: #21262d;
      border-color: #8b949e;
      color: var(--text-bright);
    }
    .search-input {
      flex: 1;
      min-width: 220px;
      background: var(--card-bg);
      border: 1px solid var(--border);
      color: var(--text-bright);
      padding: 0.4rem 0.8rem;
      border-radius: 6px;
      font-size: 0.9rem;
    }
    .search-input:focus { outline: none; border-color: var(--suggestion); }

    .findings-list { display: flex; flex-direction: column; gap: 1rem; }
    .finding-card {
      background: var(--card-bg);
      border: 1px solid var(--border);
      border-left: 4px solid var(--border);
      border-radius: 6px;
      padding: 1.25rem;
    }
    .finding-card.critical { border-left-color: var(--critical); }
    .finding-card.warning { border-left-color: var(--warning); }
    .finding-card.suggestion { border-left-color: var(--suggestion); }

    .finding-top { display: flex; justify-content: space-between; align-items: baseline; margin-bottom: 0.5rem; flex-wrap: wrap; gap: 0.5rem; }
    .badge {
      font-size: 0.75rem;
      font-weight: 700;
      padding: 0.15rem 0.45rem;
      border-radius: 4px;
      text-transform: uppercase;
    }
    .badge.critical { background: rgba(248, 81, 73, 0.2); color: var(--critical); border: 1px solid var(--critical); }
    .badge.warning { background: rgba(227, 179, 65, 0.2); color: var(--warning); border: 1px solid var(--warning); }
    .badge.suggestion { background: rgba(88, 166, 255, 0.2); color: var(--suggestion); border: 1px solid var(--suggestion); }
    
    .meta-tag { color: var(--text-muted); font-size: 0.8rem; margin-left: 0.5rem; }
    .finding-title { color: var(--text-bright); font-size: 1.1rem; font-weight: 600; margin-bottom: 0.4rem; }
    .file-loc { font-family: monospace; font-size: 0.85rem; color: var(--suggestion); margin-bottom: 0.6rem; }
    .explanation { color: var(--text); margin-bottom: 0.8rem; font-size: 0.95rem; }
    
    pre {
      background: var(--code-bg);
      border: 1px solid var(--border);
      padding: 0.75rem;
      border-radius: 4px;
      font-family: ui-monospace, SFMono-Regular, Consolas, monospace;
      font-size: 0.85rem;
      overflow-x: auto;
      margin-top: 0.5rem;
    }
    .fix-box {
      margin-top: 0.8rem;
      border-left: 3px solid var(--success);
      padding-left: 0.75rem;
    }
    .fix-label { font-size: 0.8rem; color: var(--success); font-weight: 600; text-transform: uppercase; }
    .code-label { font-size: 0.8rem; color: var(--text-muted); font-weight: 600; text-transform: uppercase; }
    .diff-grid {
      display: grid;
      grid-template-columns: 1fr 1fr;
      gap: 0.75rem;
      margin-top: 0.5rem;
    }
    .diff-pane { min-width: 0; }
    .diff-pane.before pre { border-top: 2px solid var(--critical); }
    .diff-pane.after pre { border-top: 2px solid var(--success); }
    @media (max-width: 760px) {
      .diff-grid { grid-template-columns: 1fr; }
    }
  </style>
</head>
<body>
  <div class="container">
    <header>
      <h1><img src="logo/logo.png" alt="Reviba Logo" class="brand-logo" onerror="this.style.display='none'"/>⚡ Reviba AI Code Review</h1>
      <div class="subtitle">Generated at ${result.timestamp} • ${result.filesReviewed.length} file(s) analyzed</div>
    </header>

    <div class="stats-grid">
      <div class="stat-card">
        <div class="stat-val" style="color: var(--text-bright);">${result.findings.length}</div>
        <div class="stat-label">Total Findings</div>
      </div>
      <div class="stat-card">
        <div class="stat-val" style="color: var(--critical);">${result.summary.critical}</div>
        <div class="stat-label">Critical</div>
      </div>
      <div class="stat-card">
        <div class="stat-val" style="color: var(--warning);">${result.summary.warning}</div>
        <div class="stat-label">Warning</div>
      </div>
      <div class="stat-card">
        <div class="stat-val" style="color: var(--suggestion);">${result.summary.suggestion}</div>
        <div class="stat-label">Suggestion</div>
      </div>
      <div class="stat-card">
        <div class="stat-val" style="color: var(--text-muted);">${result.dismissedCount}</div>
        <div class="stat-label">Dismissed</div>
      </div>
    </div>

    <div class="controls">
      <button class="filter-btn active" onclick="setFilter('all')">All</button>
      <button class="filter-btn" onclick="setFilter('critical')">Critical</button>
      <button class="filter-btn" onclick="setFilter('warning')">Warning</button>
      <button class="filter-btn" onclick="setFilter('suggestion')">Suggestion</button>
      <input type="text" id="searchInput" class="search-input" placeholder="Filter by file or title..." oninput="filterItems()">
    </div>

    <div id="findingsContainer" class="findings-list"></div>

    <footer>Generated by <strong>Reviba</strong> — AI-Powered Senior Code Review • <img src="logo/logo.png" alt="Reviba" height="16" style="vertical-align: middle;" onerror="this.style.display='none'"/></footer>
  </div>

  <script>
    const allFindings = ${findingsJson};
    let currentFilter = 'all';

    function setFilter(filter) {
      currentFilter = filter;
      document.querySelectorAll('.filter-btn').forEach(b => {
        b.classList.toggle('active', b.textContent.toLowerCase() === filter);
      });
      filterItems();
    }

    function filterItems() {
      const query = document.getElementById('searchInput').value.toLowerCase();
      const container = document.getElementById('findingsContainer');
      container.innerHTML = '';

      const filtered = allFindings.filter(f => {
        const matchesSeverity = currentFilter === 'all' || f.severity === currentFilter;
        const matchesQuery = !query || f.file.toLowerCase().includes(query) || f.title.toLowerCase().includes(query) || f.explanation.toLowerCase().includes(query);
        return matchesSeverity && matchesQuery;
      });

      if (filtered.length === 0) {
        container.innerHTML = '<div style="text-align: center; color: var(--text-muted); padding: 3rem;">No findings match the selected filter.</div>';
        return;
      }

      for (const f of filtered) {
        const card = document.createElement('div');
        card.className = 'finding-card ' + f.severity;
        card.innerHTML = \`
          <div class="finding-top">
            <div>
              <span class="badge \${f.severity}">\${f.severity}</span>
              <span class="meta-tag">[\${escapeHtml(f.category.toUpperCase())}]</span>
              <span class="meta-tag">(\${escapeHtml(f.source)}\${f.rule_id ? ':' + escapeHtml(f.rule_id) : ''})</span>
            </div>
            <span class="meta-tag">confidence: \${Math.round(f.confidence * 100)}%</span>
          </div>
          <div class="finding-title">\${escapeHtml(f.title)}</div>
          <div class="file-loc">\${escapeHtml(f.file)}:\${f.line_start}-\${f.line_end}</div>
          <div class="explanation">\${escapeHtml(f.explanation)}</div>
          \${renderCodeComparison(f)}
        \`;
        container.appendChild(card);
      }
    }

    function escapeHtml(str) {
      if (!str) return '';
      return str.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
    }

    function renderCodeComparison(f) {
      const hasBefore = Boolean(f.code_snippet);
      const hasAfter = Boolean(f.suggested_fix);
      if (hasBefore && hasAfter) {
        return '<div class="diff-grid">' +
          '<div class="diff-pane before"><div class="code-label">Before</div><pre><code>' + escapeHtml(f.code_snippet) + '</code></pre></div>' +
          '<div class="diff-pane after"><div class="code-label">After</div><pre><code>' + escapeHtml(f.suggested_fix) + '</code></pre></div>' +
          '</div>';
      }
      if (hasBefore) {
        return '<div class="code-label">Flagged code</div><pre><code>' + escapeHtml(f.code_snippet) + '</code></pre>';
      }
      if (hasAfter) {
        return '<div class="fix-box"><div class="fix-label">Suggested Fix:</div><pre><code>' + escapeHtml(f.suggested_fix) + '</code></pre></div>';
      }
      return '';
    }

    filterItems();
  </script>
</body>
</html>`;
  }
}
