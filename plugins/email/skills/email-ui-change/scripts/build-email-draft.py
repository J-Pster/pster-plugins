#!/usr/bin/env python3
"""Build side-by-side Before/After PNG comparisons, local Gmail HTML draft, and Orca inline visual."""

import argparse
import base64
import hashlib
import html
import io
import json
import os
import re
import shutil
import sys
import time
from PIL import Image, ImageDraw, ImageFont

DEFAULT_MAX_GMAIL_MIME_MB = 20.0
BASE64_OVERHEAD = 4 / 3


def slugify(text: str, max_len: int = 36) -> str:
    s = re.sub(r"^\[DESIGN CHANGE\]\s*", "", text, flags=re.I)
    s = re.sub(r"[^a-zA-Z0-9]+", "-", s).strip("-").lower()
    return (s[:max_len].strip("-") or "ui-change")


def load_font(size: int):
    for path in (
        "/usr/share/fonts/truetype/dejavu/DejaVuSans-Bold.ttf",
        "/usr/share/fonts/truetype/liberation/LiberationSans-Bold.ttf",
        "/System/Library/Fonts/Supplemental/Arial Bold.ttf",
    ):
        if os.path.exists(path):
            return ImageFont.truetype(path, size)
    return ImageFont.load_default()


def crop_top(im: Image.Image, pct: float) -> Image.Image:
    if pct <= 0:
        return im
    w, h = im.size
    return im.crop((0, int(h * pct), w, h))


def encode_best_png(canvas: Image.Image, max_colors: int = 256) -> bytes:
    """Compress a UI comparison canvas as the smallest lossless/palette PNG without JPEG text artifacts."""
    buf_24 = io.BytesIO()
    canvas.save(buf_24, "PNG", optimize=True, compress_level=9)
    png24 = buf_24.getvalue()

    paletted = canvas.quantize(
        colors=max_colors,
        method=Image.Quantize.FASTOCTREE,
        dither=Image.Dither.NONE,
    )
    buf_8 = io.BytesIO()
    paletted.save(buf_8, "PNG", optimize=True, compress_level=9)
    png8 = buf_8.getvalue()

    return png8 if len(png8) < len(png24) else png24


def render_pair_canvas(pair: dict, panel_width: int) -> Image.Image:
    im1 = Image.open(pair["before"]).convert("RGB")
    im2 = Image.open(pair["after"]).convert("RGB")

    crop_pct = float(pair.get("crop_top_pct", 0.0))
    im1 = crop_top(im1, crop_pct)
    im2 = crop_top(im2, crop_pct)

    target_w = panel_width
    im1 = im1.resize((target_w, int(im1.height * target_w / im1.width)), Image.LANCZOS)
    im2 = im2.resize((target_w, int(im2.height * target_w / im2.width)), Image.LANCZOS)

    h_max = max(im1.height, im2.height)
    pad = 32
    gap = 32
    header_h = 80
    label_h = 40

    canvas_w = pad * 2 + target_w * 2 + gap
    canvas_h = header_h + label_h + h_max + pad
    canvas = Image.new("RGB", (canvas_w, canvas_h), (18, 18, 20))
    draw = ImageDraw.Draw(canvas)

    font_title = load_font(26)
    font_label = load_font(18)

    draw.text((pad, 24), pair["title"], fill=(244, 244, 245), font=font_title)
    draw.text((pad, header_h + 4), "BEFORE", fill=(161, 161, 170), font=font_label)
    draw.text((pad + target_w + gap, header_h + 4), "AFTER", fill=(96, 165, 250), font=font_label)

    y_img = header_h + label_h
    canvas.paste(im1, (pad, y_img))
    canvas.paste(im2, (pad + target_w + gap, y_img))

    border = (50, 50, 56)
    draw.rectangle([pad - 1, y_img - 1, pad + target_w, y_img + im1.height], outline=border, width=1)
    draw.rectangle(
        [pad + target_w + gap - 1, y_img - 1, pad + target_w * 2 + gap, y_img + im2.height],
        outline=border,
        width=1,
    )
    return canvas


def build_compressed_pairs(pairs: list[dict], out_dir: str, max_gmail_mime_mb: float) -> tuple[list[tuple[dict, str, bytes]], int]:
    """Build all comparison PNGs and automatically step down resolution/palette only if total MIME size exceeds Gmail's budget."""
    budget_bytes = int(max_gmail_mime_mb * 1024 * 1024)
    tiers = [
        (None, 256),
        (420, 256),
        (360, 256),
        (320, 128),
        (280, 128),
    ]

    last_results: list[tuple[dict, str, bytes]] = []
    last_mime_total = 0

    for override_width, max_colors in tiers:
        results: list[tuple[dict, str, bytes]] = []
        raw_total = 0
        for pair in pairs:
            w = override_width if override_width is not None else int(pair.get("panel_width", 500))
            canvas = render_pair_canvas(pair, w)
            data = encode_best_png(canvas, max_colors=max_colors)
            out_path = os.path.join(out_dir, pair["out_name"])
            results.append((pair, out_path, data))
            raw_total += len(data)
        mime_total = int(raw_total * BASE64_OVERHEAD)
        last_results = results
        last_mime_total = mime_total
        if mime_total <= budget_bytes:
            break

    for _pair, out_path, data in last_results:
        with open(out_path, "wb") as f:
            f.write(data)

    return last_results, last_mime_total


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


def render_intro_html(plain_body: str) -> str:
    """Convert plain-text intro/body (paragraphs + optional '- ' bullets + **bold**) into Gmail-safe HTML."""
    lines = plain_body.splitlines()
    parts: list[str] = []
    bullets: list[str] = []

    def flush_bullets():
        nonlocal bullets
        if not bullets:
            return
        items = "\n".join(f'      <li style="margin-bottom:8px;">{format_inline_html(b)}</li>' for b in bullets)
        parts.append(f'    <ul style="padding-left:20px;margin:8px 0 18px;">\n{items}\n    </ul>')
        bullets = []

    para_buf: list[str] = []

    def flush_para():
        nonlocal para_buf
        if not para_buf:
            return
        text = "<br />".join(format_inline_html(x) for x in para_buf)
        if len(para_buf) == 1 and para_buf[0].endswith(":"):
            parts.append(f'    <p style="margin:14px 0 6px;"><strong>{text}</strong></p>')
        else:
            parts.append(f'    <p style="margin:0 0 12px;">{text}</p>')
        para_buf = []

    for raw in lines:
        line = raw.strip()
        if not line:
            flush_para()
            flush_bullets()
            continue
        if line.startswith("- "):
            flush_para()
            bullets.append(line[2:].strip())
        else:
            flush_bullets()
            para_buf.append(line)

    flush_para()
    flush_bullets()
    return "\n".join(parts)


def render_pair_block_html(title: str, src: str) -> str:
    return (
        '    <div style="margin:22px 0 24px;">\n'
        f'      <p style="margin:0 0 8px;font-size:15px;font-weight:700;color:#0f172a;">{html.escape(title)}</p>\n'
        f'      <img src="{src}" alt="{html.escape(title)}" style="max-width:100%;width:680px;height:auto;border-radius:8px;border:1px solid #e2e8f0;display:block;" />\n'
        '    </div>'
    )


def build_plain_fallback(intro: str, _pairs: list[dict]) -> str:
    return strip_markdown_bold(intro).strip()


ORCA_MAX_INLINE_BYTES = 490 * 1024


def build_orca_inline_html(
    subject: str,
    size_badge: str,
    body_html: str,
    plain_fallback: str,
    allow_script: bool = True,
) -> str:
    """Orca inline visual HTML with one-click Copy subject + Copy formatted email buttons when under Orca's 512 KB cap."""
    actions_html = (
        """      <div class="toolbar-actions">
        <button class="secondary" type="button" onclick="copySubject()">Copy subject</button>
        <button type="button" onclick="copyEmail()">Copy formatted email</button>
      </div>"""
        if allow_script
        else f'      <div class="meta">Images: {html.escape(size_badge)} - Open the browser draft link below for one-click Copy with embedded images.</div>'
    )
    meta_html = (
        f'        <div class="meta">Images: {html.escape(size_badge)}</div>'
        if allow_script
        else ""
    )
    script_html = (
        f"""
  <script>
    const plainFallback = {json.dumps(plain_fallback)};
    function setStatus(msg) {{
      const el = document.getElementById('status');
      if (el) el.textContent = msg;
    }}
    function execCopyText(text) {{
      const ta = document.createElement('textarea');
      ta.value = text;
      ta.style.position = 'fixed';
      ta.style.opacity = '0';
      document.body.appendChild(ta);
      ta.select();
      try {{ document.execCommand('copy'); }} finally {{ document.body.removeChild(ta); }}
    }}
    function execCopyElement(el) {{
      const range = document.createRange();
      range.selectNodeContents(el);
      const sel = window.getSelection();
      sel.removeAllRanges();
      sel.addRange(range);
      try {{ document.execCommand('copy'); }} finally {{ sel.removeAllRanges(); }}
    }}
    async function copySubject() {{
      const text = document.getElementById('subject-text').innerText;
      try {{
        await navigator.clipboard.writeText(text);
      }} catch (e) {{
        execCopyText(text);
      }}
      setStatus('Subject copied!');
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
    html, body {{
      margin: 0;
      padding: 0;
      background: transparent;
      color: var(--foreground, #0f172a);
      font-family: var(--font-sans, -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, Arial, sans-serif);
    }}
    .wrap {{ width: 100%; }}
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
      font-size: 13.5px;
      word-break: break-word;
    }}
    .meta {{
      font-size: 12px;
      color: var(--muted-foreground, #64748b);
      margin-top: 3px;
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
{meta_html}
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
    parser = argparse.ArgumentParser(description="Generate Before/After PNGs, local Gmail HTML draft, and Orca inline visual.")
    parser.add_argument("--spec", required=True, help="Path to JSON spec file.")
    args = parser.parse_args()

    with open(args.spec, "r", encoding="utf-8") as f:
        spec = json.load(f)

    out_dir = spec["out_dir"]
    os.makedirs(out_dir, exist_ok=True)

    subject = spec["subject"].strip()
    if not subject.startswith("[DESIGN CHANGE] "):
        print("ERROR: subject must start with '[DESIGN CHANGE] '", file=sys.stderr)
        return 1

    with open(spec["body_txt"], "r", encoding="utf-8") as f:
        plain_body = f.read().strip()

    pairs = spec.get("pairs", [])
    max_gmail_mime_mb = float(spec.get("max_gmail_mime_mb", DEFAULT_MAX_GMAIL_MIME_MB))
    built_pairs, mime_total = build_compressed_pairs(pairs, out_dir, max_gmail_mime_mb)

    raw_total = sum(len(data) for _, _, data in built_pairs)
    raw_mb = raw_total / (1024 * 1024)
    mime_mb = mime_total / (1024 * 1024)

    pair_blocks: list[str] = []
    for pair, out_path, data in built_pairs:
        kb = len(data) / 1024
        print(f"PNG: {out_path} ({kb:.0f} KB)")
        b64 = base64.b64encode(data).decode("ascii")
        pair_blocks.append(render_pair_block_html(pair["title"], f"data:image/png;base64,{b64}"))

    print(f"TOTAL IMAGES: {raw_mb:.2f} MB raw (~{mime_mb:.2f} MB Gmail MIME / {max_gmail_mime_mb:.0f} MB budget)")
    if mime_mb > max_gmail_mime_mb:
        print(
            f"ERROR: compressed images still exceed Gmail MIME budget ({mime_mb:.2f} MB > {max_gmail_mime_mb:.0f} MB). Split into fewer screenshots.",
            file=sys.stderr,
        )
        return 1

    size_badge = f"{raw_mb:.2f} MB raw (~{mime_mb:.2f} MB in Gmail / {max_gmail_mime_mb:.0f} MB limit)"

    intro_html = render_intro_html(plain_body)
    body_html = "\n".join(p for p in [intro_html, *pair_blocks] if p)
    plain_fallback = build_plain_fallback(plain_body, pairs)

    page = f"""<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <title>{html.escape(subject)}</title>
  <style>
    body {{ font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, Arial, sans-serif; background: #f8fafc; color: #0f172a; margin: 0; padding: 24px; }}
    .toolbar {{ max-width: 740px; margin: 0 auto 14px; background: #ffffff; border: 1px solid #e2e8f0; border-radius: 10px; padding: 14px 18px; display: flex; flex-wrap: wrap; gap: 10px; align-items: center; justify-content: space-between; }}
    .toolbar-left {{ font-size: 13px; color: #475569; }}
    .toolbar-actions {{ display: flex; gap: 8px; flex-wrap: wrap; }}
    button {{ background: #2563eb; color: #fff; border: 0; border-radius: 6px; padding: 9px 14px; font-size: 13px; font-weight: 600; cursor: pointer; }}
    button.secondary {{ background: #ffffff; color: #0f172a; border: 1px solid #cbd5e1; }}
    button:hover {{ opacity: 0.92; }}
    .subject-box {{ max-width: 740px; margin: 0 auto 12px; background: #ffffff; border: 1px solid #e2e8f0; border-radius: 10px; padding: 12px 18px; font-size: 14px; }}
    .email-card {{ max-width: 740px; margin: 0 auto; background: #ffffff; color: #222222; border: 1px solid #e2e8f0; border-radius: 10px; padding: 28px; line-height: 1.5; font-size: small; font-family: Arial, Helvetica, sans-serif; }}
    .status {{ font-size: 12px; color: #166534; font-weight: 600; margin-top: 4px; }}
  </style>
</head>
<body>
  <div class="toolbar">
    <div class="toolbar-left">
      <strong>Local Gmail Draft</strong> - Click "Copy formatted email" then press <strong>Ctrl+V</strong> inside Gmail.
      <div style="font-size:12px;color:#64748b;margin-top:2px;">Images: {html.escape(size_badge)}</div>
      <div id="status" class="status"></div>
    </div>
    <div class="toolbar-actions">
      <button class="secondary" onclick="copySubject()">Copy subject</button>
      <button onclick="copyEmail()">Copy formatted email</button>
    </div>
  </div>

  <div class="subject-box">
    <span style="color:#64748b;font-weight:600;">Subject:</span>
    <span id="subject-text">{html.escape(subject)}</span>
  </div>

  <div id="email-body" class="email-card">
{body_html}
  </div>

  <script>
    const plainFallback = {json.dumps(plain_fallback)};
    async function copySubject() {{
      await navigator.clipboard.writeText(document.getElementById('subject-text').innerText);
      document.getElementById('status').textContent = 'Subject copied!';
    }}
    async function copyEmail() {{
      const el = document.getElementById('email-body');
      try {{
        const htmlBlob = new Blob([el.innerHTML], {{ type: 'text/html' }});
        const textBlob = new Blob([plainFallback], {{ type: 'text/plain' }});
        await navigator.clipboard.write([new ClipboardItem({{ 'text/html': htmlBlob, 'text/plain': textBlob }})]);
        document.getElementById('status').textContent = 'Formatted email copied! Paste (Ctrl+V) into Gmail.';
      }} catch (e) {{
        const range = document.createRange();
        range.selectNodeContents(el);
        const sel = window.getSelection();
        sel.removeAllRanges();
        sel.addRange(range);
        document.execCommand('copy');
        sel.removeAllRanges();
        document.getElementById('status').textContent = 'Copied via selection! Paste (Ctrl+V) into Gmail.';
      }}
    }}
  </script>
</body>
</html>
"""

    html_name = spec.get("html_name", "email-draft.html")
    html_path = os.path.join(out_dir, html_name)
    with open(html_path, "w", encoding="utf-8") as f:
        f.write(page)
    print("HTML:", html_path)

    orca_dir = os.environ.get("ORCA_CHAT_SCRATCH_DIR", "").strip()
    if orca_dir and spec.get("orca_inline", True):
        os.makedirs(orca_dir, exist_ok=True)
        short_hash = hashlib.sha1(f"{subject}:{time.time_ns()}".encode("utf-8")).hexdigest()[:6]
        prefix = f"ui-change-{slugify(subject)}-{short_hash}"
        orca_file = f"{prefix}.html"
        orca_path = os.path.join(orca_dir, orca_file)

        # Prefer inline base64 images so Orca allows <script> (one-click Copy subject + Copy formatted email)
        # whenever the complete HTML fits safely under Orca's 512 KB inline visual limit.
        orca_inline_candidate = build_orca_inline_html(
            subject=subject,
            size_badge=size_badge,
            body_html=body_html,
            plain_fallback=plain_fallback,
            allow_script=True,
        )
        if len(orca_inline_candidate.encode("utf-8")) <= ORCA_MAX_INLINE_BYTES:
            orca_page = orca_inline_candidate
        else:
            orca_pair_blocks: list[str] = []
            for idx, (pair, out_path, _data) in enumerate(built_pairs):
                safe_base = re.sub(r"[^a-zA-Z0-9._-]+", "-", os.path.basename(out_path))
                rel_img = f"{prefix}-{idx:02d}-{safe_base}"
                shutil.copy2(out_path, os.path.join(orca_dir, rel_img))
                orca_pair_blocks.append(render_pair_block_html(pair["title"], html.escape(rel_img)))

            orca_body_html = "\n".join(p for p in [intro_html, *orca_pair_blocks] if p)
            orca_page = build_orca_inline_html(
                subject=subject,
                size_badge=size_badge,
                body_html=orca_body_html,
                plain_fallback=plain_fallback,
                allow_script=False,
            )
        with open(orca_path, "w", encoding="utf-8") as f:
            f.write(orca_page)
        safe_title = subject.replace('"', "'")
        print("ORCA_HTML:", orca_path)
        print(f'ORCA_VISUAL: ::orca-visual{{file="{orca_file}" title="{safe_title}"}}')

    return 0


if __name__ == "__main__":
    raise SystemExit(main())
