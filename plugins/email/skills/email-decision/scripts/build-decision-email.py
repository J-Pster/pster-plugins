#!/usr/bin/env python3
"""Build a copy-ready Gmail HTML draft (and Orca inline visual) for a decision email.

Uses plain normal Gmail typography (no oversized headings, no <hr> dividers) so
the pasted email looks 100% hand-typed by a founder in Gmail.
"""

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
    """Escape HTML and convert **bold** markers to <strong> tags."""
    escaped = html.escape(text)
    return re.sub(r"\*\*(.+?)\*\*", r"<strong>\1</strong>", escaped)


def strip_markdown_bold(text: str) -> str:
    return re.sub(r"\*\*(.+?)\*\*", r"\1", text)


def slugify(text: str, max_len: int = 36) -> str:
    s = re.sub(r"^\[DECISION\]\s*", "", text, flags=re.I)
    s = re.sub(r"[^a-zA-Z0-9]+", "-", s).strip("-").lower()
    return (s[:max_len].strip("-") or "decision")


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
            f'    <div style="margin:14px 0;">\n'
            f"{title_html}"
            f'      <img src="{src}" alt="{html.escape(title or os.path.basename(path))}" style="max-width:100%;width:680px;height:auto;border-radius:8px;border:1px solid #e2e8f0;display:block;" />\n'
            f"    </div>"
        )
    return "\n".join(blocks)


def render_body_html(plain_body: str, images_html: str) -> str:
    """Convert plain-text body into plain normal-font Gmail HTML (no big headings, no <hr>)."""
    lines = plain_body.splitlines()
    parts: list[str] = []
    bullets: list[str] = []

    def flush_bullets():
        nonlocal bullets
        if not bullets:
            return
        items = "\n".join(f'      <li style="margin-bottom:6px;">{format_inline_html(b)}</li>' for b in bullets)
        parts.append(f'    <ul style="padding-left:20px;margin:6px 0 12px;">\n{items}\n    </ul>')
        bullets = []

    para_buf: list[str] = []
    seen_first_block = False

    def flush_para():
        nonlocal para_buf, seen_first_block
        if not para_buf:
            return
        text = "<br />".join(format_inline_html(x) for x in para_buf)
        is_bold_topic = (
            len(para_buf) == 1
            and para_buf[0].startswith("**")
            and para_buf[0].endswith("**")
            and len(para_buf[0]) < 80
        )
        if is_bold_topic:
            top = "16px" if seen_first_block else "0"
            parts.append(f'    <p style="margin:{top} 0 6px;">{text}</p>')
        elif len(para_buf) == 1 and para_buf[0].endswith(":"):
            top = "14px" if seen_first_block else "0"
            parts.append(f'    <p style="margin:{top} 0 6px;">{text}</p>')
        else:
            parts.append(f'    <p style="margin:0 0 12px;">{text}</p>')
        para_buf = []
        seen_first_block = True

    for raw in lines:
        line = raw.strip()
        if not line:
            flush_para()
            flush_bullets()
            continue
        if line == "---":
            # Never emit <hr> dividers; keep plain paragraph spacing only.
            flush_para()
            flush_bullets()
            continue
        if line.startswith("## "):
            # Render even markdown headings as normal-size bold topic lines (no oversized H2).
            flush_para()
            flush_bullets()
            top = "16px" if seen_first_block else "0"
            parts.append(f'    <p style="margin:{top} 0 6px;"><strong>{format_inline_html(line[3:].strip())}</strong></p>')
            seen_first_block = True
            continue
        if line.startswith("- "):
            flush_para()
            bullets.append(line[2:].strip())
            seen_first_block = True
        else:
            flush_bullets()
            para_buf.append(line)

    flush_para()
    flush_bullets()

    if images_html:
        parts.append(images_html)

    return "\n".join(parts)


def build_page_html(
    subject: str,
    header_label: str,
    body_html: str,
    plain_for_clip: str,
    inline_mode: bool,
    has_local_images: bool,
) -> str:
    allow_script = not (inline_mode and has_local_images)
    has_subject = bool(subject)

    body_css = (
        "margin:0;padding:0;background:transparent;color:var(--foreground,#0f172a);"
        "font-family:var(--font-sans,-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,Arial,sans-serif);"
        if inline_mode
        else "margin:0;padding:24px;background:var(--background,#f8fafc);color:var(--foreground,#0f172a);"
        "font-family:var(--font-sans,-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,Arial,sans-serif);"
    )
    wrap_css = "width:100%;" if inline_mode else "max-width:760px;margin:0 auto;"

    if has_subject:
        header_html = (
            '        <div>\n'
            '          <span class="subject-label">Subject:</span>\n'
            f'          <span id="subject-text" class="subject-text">{html.escape(subject)}</span>\n'
            '        </div>'
        )
    else:
        header_html = (
            '        <div>\n'
            f'          <span class="subject-text">{html.escape(header_label)}</span>\n'
            '        </div>'
        )

    copy_subject_btn = (
        '        <button class="secondary" type="button" onclick="copySubject()">Copy subject</button>\n'
        if has_subject
        else ""
    )

    actions_html = (
        f"""      <div class="toolbar-actions">
{copy_subject_btn}        <button type="button" onclick="copyEmail()">Copy formatted email</button>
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
      if (!el) return;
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

    page_title = subject or header_label

    return f"""<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <title>{html.escape(page_title)}</title>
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
      flex: 1 1 240px;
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
      color: var(--primary, #16a34a);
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
      background: var(--primary, #2563eb);
      color: var(--primary-foreground, #ffffff);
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
      color: #0f172a;
      border: 1px solid var(--border, #e2e8f0);
      border-radius: var(--radius, 10px);
      padding: 20px 22px;
      line-height: 1.55;
      font-size: 14.5px;
      font-family: Arial, Helvetica, -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif;
    }}
  </style>
</head>
<body>
  <div class="wrap">
    <div class="toolbar">
      <div class="subject-line">
{header_html}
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
    parser = argparse.ArgumentParser(description="Generate plain-font Gmail HTML draft (and Orca inline visual) for a decision email.")
    parser.add_argument("--spec", required=True, help="Path to JSON spec file.")
    args = parser.parse_args()

    with open(args.spec, "r", encoding="utf-8") as f:
        spec = json.load(f)

    out_dir = spec["out_dir"]
    os.makedirs(out_dir, exist_ok=True)

    subject = str(spec.get("subject", "")).strip()
    if subject and not subject.startswith("[DECISION] ") and not subject.lower().startswith("re:"):
        print("ERROR: new-thread subject must start with '[DECISION] ' (or leave empty for a reply)", file=sys.stderr)
        return 1
    header_label = str(spec.get("title", "")).strip() or "Decision Email Reply"

    with open(spec["body_txt"], "r", encoding="utf-8") as f:
        plain_body = f.read().strip()

    images = spec.get("images", [])
    plain_for_clip = strip_markdown_bold(plain_body)

    browser_images_html = render_images_html(images, orca_dir=None)
    browser_body_html = render_body_html(plain_body, browser_images_html)
    browser_page = build_page_html(
        subject=subject,
        header_label=header_label,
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
        seed = subject or header_label
        short_hash = hashlib.sha1(f"{seed}:{time.time_ns()}".encode("utf-8")).hexdigest()[:6]
        prefix = f"decision-{slugify(seed)}-{short_hash}"
        orca_file = f"{prefix}.html"
        orca_path = os.path.join(orca_dir, orca_file)

        orca_images_html = render_images_html(images, orca_dir=orca_dir, file_prefix=prefix)
        orca_body_html = render_body_html(plain_body, orca_images_html)
        orca_page = build_page_html(
            subject=subject,
            header_label=header_label,
            body_html=orca_body_html,
            plain_for_clip=plain_for_clip,
            inline_mode=True,
            has_local_images=bool(images),
        )
        with open(orca_path, "w", encoding="utf-8") as f:
            f.write(orca_page)
        safe_title = (subject or header_label).replace('"', "'")
        print("ORCA_HTML:", orca_path)
        print(f'ORCA_VISUAL: ::orca-visual{{file="{orca_file}" title="{safe_title}"}}')

    return 0


if __name__ == "__main__":
    raise SystemExit(main())
