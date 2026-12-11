#!/usr/bin/env python3
"""Build a copy-ready Gmail HTML draft (and Orca inline visual) for a [POSTMORTEM] email."""

import argparse
import base64
import hashlib
import html
import json
import os
import re
import shutil
import sys
import time


def format_inline_html(text: str) -> str:
    """Escape HTML and convert [label](url), bare URLs, and **bold** into Gmail-safe HTML."""
    placeholders: list[str] = []

    def stash(anchor_html: str) -> str:
        idx = len(placeholders)
        placeholders.append(anchor_html)
        return f"\x00LINK{idx}\x00"

    def replace_md_link(match: re.Match[str]) -> str:
        label = html.escape(match.group(1))
        label = re.sub(r"\*\*(.+?)\*\*", r"<strong>\1</strong>", label)
        url = html.escape(match.group(2), quote=True)
        return stash(f'<a href="{url}" style="color:#1155cc;text-decoration:underline;">{label}</a>')

    def replace_bare_url(match: re.Match[str]) -> str:
        raw_url = match.group(0)
        trimmed = raw_url.rstrip(".,;:!?)")
        trailing = raw_url[len(trimmed):]
        url = html.escape(trimmed, quote=True)
        return stash(f'<a href="{url}" style="color:#1155cc;text-decoration:underline;">{url}</a>') + trailing

    step1 = re.sub(r"\[([^\]]+)\]\((https?://[^\s)]+)\)", replace_md_link, text)
    step2 = re.sub(r"https?://[^\s<>]+", replace_bare_url, step1)
    escaped = html.escape(step2)
    bolded = re.sub(r"\*\*(.+?)\*\*", r"<strong>\1</strong>", escaped)
    for idx, anchor in enumerate(placeholders):
        bolded = bolded.replace(f"\x00LINK{idx}\x00", anchor)
    return bolded


def strip_markdown_bold(text: str) -> str:
    text = re.sub(r"\[([^\]]+)\]\((https?://[^\s)]+)\)", r"\1 (\2)", text)
    return re.sub(r"\*\*(.+?)\*\*", r"\1", text)


def slugify(text: str, max_len: int = 36) -> str:
    s = re.sub(r"^\[POSTMORTEM\]\s*", "", text, flags=re.I)
    s = re.sub(r"[^a-zA-Z0-9]+", "-", s).strip("-").lower()
    return (s[:max_len].strip("-") or "postmortem")


def render_resolution_html(resolution_lines: list[str] | None, badge_label: str = "Resolved") -> str:
    if not resolution_lines:
        return ""
    paras = "\n".join(
        f'      <p style="margin:0 0 8px;">{format_inline_html(str(line))}</p>'
        if idx < len(resolution_lines) - 1
        else f'      <p style="margin:0;">{format_inline_html(str(line))}</p>'
        for idx, line in enumerate(resolution_lines)
    )
    return (
        '    <div style="background:#f0fdf4;border-left:4px solid #16a34a;padding:12px 16px;margin:0 0 14px;border-radius:4px;color:#0f172a;">\n'
        f'      <p style="margin:0 0 6px;font-weight:700;color:#14532d;">{html.escape(badge_label)}</p>\n'
        f"{paras}\n"
        "    </div>"
    )


def render_summary_table_html(table: dict | None) -> str:
    if not table:
        return ""
    headers = table.get("headers", [])
    rows = table.get("rows", [])
    if not headers or not rows:
        return ""
    highlight_idx = table.get("highlight_row", -1)
    title = table.get("title", "")

    parts: list[str] = []
    if title:
        parts.append(f'    <p style="margin:18px 0 8px;"><strong>{html.escape(title)}:</strong></p>')

    th_cells = "".join(
        f'<th style="text-align:left;padding:8px 10px;background:#f1f5f9;border:1px solid #cbd5e1;font-size:13px;color:#0f172a;">{html.escape(str(h))}</th>'
        for h in headers
    )
    row_htmls: list[str] = []
    for idx, row in enumerate(rows):
        bg = "#f0fdf4" if idx == highlight_idx else "#ffffff"
        weight = "600" if idx == highlight_idx else "400"
        tds = "".join(
            f'<td style="padding:8px 10px;border:1px solid #cbd5e1;font-size:13px;color:#0f172a;background:{bg};font-weight:{weight if c_idx == 0 else "400"};">{format_inline_html(str(cell))}</td>'
            for c_idx, cell in enumerate(row)
        )
        row_htmls.append(f"      <tr>{tds}</tr>")

    parts.append(
        '    <table style="border-collapse:collapse;width:100%;margin:8px 0 18px;font-family:-apple-system,BlinkMacSystemFont,Segoe UI,Roboto,Arial,sans-serif;">\n'
        f"      <thead><tr>{th_cells}</tr></thead>\n"
        f"      <tbody>\n" + "\n".join(row_htmls) + "\n      </tbody>\n"
        "    </table>"
    )
    return "\n".join(parts)


def render_images_html(images: list[dict], orca_dir: str | None = None, file_prefix: str = "") -> str:
    blocks: list[str] = []
    for idx, img in enumerate(images):
        path = img["path"]
        title = img.get("title", "")
        title_html = (
            f'      <div style="font-size:13px;font-weight:600;color:#334155;margin-bottom:6px;">{html.escape(title)}</div>\n'
            if title
            else ""
        )
        if orca_dir:
            ext = os.path.splitext(path)[1].lower() or ".png"
            rel_name = f"{file_prefix}-img-{idx}{ext}"
            shutil.copy2(path, os.path.join(orca_dir, rel_name))
            src = html.escape(rel_name)
        else:
            with open(path, "rb") as f:
                b64 = base64.b64encode(f.read()).decode("ascii")
            ext = os.path.splitext(path)[1].lower().lstrip(".")
            mime = "image/jpeg" if ext in ("jpg", "jpeg") else "image/png"
            src = f"data:{mime};base64,{b64}"
        blocks.append(
            f'    <div style="margin:16px 0;">\n'
            f"{title_html}"
            f'      <img src="{src}" alt="{html.escape(title or os.path.basename(path))}" style="max-width:100%;width:680px;height:auto;border-radius:8px;border:1px solid #e2e8f0;display:block;" />\n'
            f"    </div>"
        )
    return "\n".join(blocks)


def render_body_html(plain_body: str, resolution_html: str, table_html: str, images_html: str) -> str:
    """Convert plain-text body (paragraphs + '- ' bullets + ## headings + --- + **bold**) into clean Gmail-safe HTML."""
    lines = plain_body.splitlines()
    parts: list[str] = [resolution_html] if resolution_html else []
    bullets: list[str] = []

    def flush_bullets():
        nonlocal bullets
        if not bullets:
            return
        items = "\n".join(f'      <li style="margin-bottom:6px;">{format_inline_html(b)}</li>' for b in bullets)
        parts.append(f'    <ul style="padding-left:20px;margin:6px 0 12px;">\n{items}\n    </ul>')
        bullets = []

    para_buf: list[str] = []

    def flush_para():
        nonlocal para_buf
        if not para_buf:
            return
        text = "<br />".join(format_inline_html(x) for x in para_buf)
        if len(para_buf) == 1 and (
            para_buf[0].endswith(":")
            or (para_buf[0].startswith("**") and para_buf[0].endswith("**") and len(para_buf[0]) < 64)
        ):
            if para_buf[0].endswith(":"):
                parts.append(f'    <p style="margin:14px 0 6px;"><strong>{text}</strong></p>')
            else:
                parts.append(f'    <p style="margin:14px 0 6px;">{text}</p>')
        else:
            parts.append(f'    <p style="margin:0 0 12px;">{text}</p>')
        para_buf = []

    seen_first_block = bool(resolution_html)
    for raw in lines:
        line = raw.strip()
        if not line:
            flush_para()
            flush_bullets()
            continue
        if line == "---":
            flush_para()
            flush_bullets()
            parts.append('    <hr style="border:0;border-top:1px solid #cbd5e1;margin:20px 0;" />')
            seen_first_block = True
            continue
        if line.startswith("## "):
            flush_para()
            flush_bullets()
            top_margin = "20px" if seen_first_block else "0"
            parts.append(
                f'    <h2 style="margin:{top_margin} 0 10px;font-size:19px;font-weight:700;line-height:1.3;color:#0f172a;">{format_inline_html(line[3:].strip())}</h2>'
            )
            seen_first_block = True
            continue
        if line.startswith("- "):
            flush_para()
            bullets.append(line[2:].strip())
            seen_first_block = True
        else:
            flush_bullets()
            para_buf.append(line)
            seen_first_block = True

    flush_para()
    flush_bullets()

    if table_html:
        parts.append(table_html)
    if images_html:
        parts.append(images_html)

    return "\n".join(parts)


def build_page_html(
    subject: str,
    body_html: str,
    plain_for_clip: str,
    inline_mode: bool,
    has_local_images: bool,
) -> str:
    allow_script = not (inline_mode and has_local_images)

    body_css = (
        "margin:0;padding:0;background:transparent;color:var(--foreground,#0f172a);"
        "font-family:var(--font-sans,-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,Arial,sans-serif);"
        if inline_mode
        else "margin:0;padding:24px;background:var(--background,#f8fafc);color:var(--foreground,#0f172a);"
        "font-family:var(--font-sans,-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,Arial,sans-serif);"
    )
    wrap_css = "width:100%;" if inline_mode else "max-width:760px;margin:0 auto;"

    actions_html = (
        """      <div class="toolbar-actions">
        <button class="secondary" type="button" onclick="copySubject()">Copy subject</button>
        <button type="button" onclick="copyEmail()">Copy formatted email</button>
      </div>"""
        if allow_script
        else '      <div class="toolbar-hint">Select and press Ctrl+C to paste into Gmail</div>'
    )

    script_html = (
        f"""  <script>
    const plainFallback = {json.dumps(plain_for_clip)};
    function setStatus(msg) {{
      const el = document.getElementById('status');
      if (el) el.textContent = msg;
    }}
    function execCopyElement(el) {{
      const range = document.createRange();
      range.selectNodeContents(el);
      const sel = window.getSelection();
      sel.removeAllRanges();
      sel.addRange(range);
      const ok = document.execCommand('copy');
      sel.removeAllRanges();
      return ok;
    }}
    async function copySubject() {{
      const el = document.getElementById('subject-text');
      const text = el.innerText;
      try {{
        await navigator.clipboard.writeText(text);
        setStatus('Subject copied!');
      }} catch (e) {{
        execCopyElement(el);
        setStatus('Subject copied!');
      }}
    }}
    async function copyEmail() {{
      const el = document.getElementById('email-body');
      try {{
        const htmlBlob = new Blob([el.innerHTML], {{ type: 'text/html' }});
        const textBlob = new Blob([plainFallback], {{ type: 'text/plain' }});
        await navigator.clipboard.write([new ClipboardItem({{ 'text/html': htmlBlob, 'text/plain': textBlob }})]);
        setStatus('Formatted email copied! Paste (Ctrl+V) into Gmail.');
      }} catch (e) {{
        execCopyElement(el);
        setStatus('Formatted email copied! Paste (Ctrl+V) into Gmail.');
      }}
    }}
  </script>"""
        if allow_script
        else ""
    )

    return f"""<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <title>{html.escape(subject)}</title>
  <style>
    * {{ box-sizing: border-box; }}
    html, body {{ {body_css} }}
    .wrap {{ {wrap_css} }}
    .toolbar {{
      background: var(--card, #ffffff);
      color: var(--card-foreground, #0f172a);
      border: 1px solid var(--border, #e2e8f0);
      border-radius: var(--radius, 10px);
      padding: 12px 16px;
      margin: 0 0 10px;
      display: flex;
      flex-wrap: wrap;
      gap: 10px;
      align-items: center;
      justify-content: space-between;
    }}
    .subject-line {{
      font-size: 13px;
      line-height: 1.4;
      flex: 1 1 260px;
      min-width: 0;
    }}
    .subject-label {{
      color: var(--muted-foreground, #64748b);
      font-weight: 600;
      margin-right: 6px;
    }}
    .subject-text {{
      color: var(--foreground, #0f172a);
      font-weight: 600;
      word-break: break-word;
    }}
    .status {{
      font-size: 12px;
      color: #16a34a;
      font-weight: 600;
      margin-top: 3px;
      min-height: 16px;
    }}
    .toolbar-actions {{
      display: flex;
      gap: 8px;
      flex-wrap: wrap;
    }}
    .toolbar-hint {{
      font-size: 12px;
      color: var(--muted-foreground, #64748b);
    }}
    button {{
      background: #16a34a;
      color: #ffffff;
      border: 0;
      border-radius: calc(var(--radius, 8px) - 2px);
      padding: 7px 12px;
      font-size: 12.5px;
      font-weight: 600;
      cursor: pointer;
    }}
    button.secondary {{
      background: var(--secondary, #f1f5f9);
      color: var(--secondary-foreground, #0f172a);
      border: 1px solid var(--border, #cbd5e1);
    }}
    button:hover {{ opacity: 0.9; }}
    .email-canvas {{
      background: #ffffff;
      color: #222222;
      border: 1px solid var(--border, #e2e8f0);
      border-radius: var(--radius, 10px);
      padding: 20px 22px;
      line-height: 1.5;
      font-size: small;
      font-family: Arial, Helvetica, sans-serif;
    }}
  </style>
</head>
<body>
  <div class="wrap">
    <div class="toolbar">
      <div class="subject-line">
        <div>
          <span class="subject-label">Subject:</span>
          <span id="subject-text" class="subject-text">{html.escape(subject)}</span>
        </div>
        <div id="status" class="status"></div>
      </div>
{actions_html}
    </div>

    <div id="email-body" class="email-canvas">
{body_html}
    </div>
  </div>
{script_html}
</body>
</html>
"""


def main() -> int:
    parser = argparse.ArgumentParser(description="Generate Gmail HTML draft (and Orca inline visual when available) for a [POSTMORTEM] email.")
    parser.add_argument("--spec", required=True, help="Path to JSON spec file.")
    args = parser.parse_args()

    with open(args.spec, "r", encoding="utf-8") as f:
        spec = json.load(f)

    out_dir = spec["out_dir"]
    os.makedirs(out_dir, exist_ok=True)

    subject = spec["subject"].strip()
    if not subject.startswith("[POSTMORTEM] "):
        print("ERROR: subject must start with '[POSTMORTEM] '", file=sys.stderr)
        return 1

    with open(spec["body_txt"], "r", encoding="utf-8") as f:
        plain_body = f.read().strip()

    resolution_lines = spec.get("resolution", [])
    badge_label = spec.get("status_label", "Resolved")
    resolution_html = render_resolution_html(resolution_lines, badge_label=badge_label)
    table_html = render_summary_table_html(spec.get("summary_table"))
    images = spec.get("images", [])

    plain_resolution = (
        f"{badge_label}\n" + "\n".join(strip_markdown_bold(str(line)) for line in resolution_lines) + "\n\n"
        if resolution_lines
        else ""
    )
    plain_for_clip = plain_resolution + strip_markdown_bold(plain_body)

    browser_images_html = render_images_html(images, orca_dir=None)
    browser_body_html = render_body_html(plain_body, resolution_html, table_html, browser_images_html)
    browser_page = build_page_html(
        subject=subject,
        body_html=browser_body_html,
        plain_for_clip=plain_for_clip,
        inline_mode=False,
        has_local_images=bool(images),
    )
    html_name = spec.get("html_name", "email-draft.html")
    html_path = os.path.join(out_dir, html_name)
    with open(html_path, "w", encoding="utf-8") as f:
        f.write(browser_page)
    print("HTML:", html_path)

    orca_dir = os.environ.get("ORCA_CHAT_SCRATCH_DIR", "").strip()
    if orca_dir and spec.get("orca_inline", True):
        os.makedirs(orca_dir, exist_ok=True)
        short_hash = hashlib.sha1(f"{subject}:{time.time_ns()}".encode("utf-8")).hexdigest()[:6]
        prefix = f"postmortem-{slugify(subject)}-{short_hash}"
        orca_file = f"{prefix}.html"
        orca_path = os.path.join(orca_dir, orca_file)

        # Prefer inline base64 images when total HTML fits under Orca's 512 KB cap so Copy buttons stay enabled.
        orca_inline_candidate = build_page_html(
            subject=subject,
            body_html=browser_body_html,
            plain_for_clip=plain_for_clip,
            inline_mode=True,
            has_local_images=False,
        )
        if len(orca_inline_candidate.encode("utf-8")) <= 490 * 1024:
            orca_page = orca_inline_candidate
        else:
            orca_images_html = render_images_html(images, orca_dir=orca_dir, file_prefix=prefix)
            orca_body_html = render_body_html(plain_body, resolution_html, table_html, orca_images_html)
            orca_page = build_page_html(
                subject=subject,
                body_html=orca_body_html,
                plain_for_clip=plain_for_clip,
                inline_mode=True,
                has_local_images=bool(images),
            )
        with open(orca_path, "w", encoding="utf-8") as f:
            f.write(orca_page)
        safe_title = subject.replace('"', "'")
        print("ORCA_HTML:", orca_path)
        print(f'ORCA_VISUAL: ::orca-visual{{file="{orca_file}" title="{safe_title}"}}')

    return 0


if __name__ == "__main__":
    raise SystemExit(main())
