#!/usr/bin/env python3
"""Build the Garuda Lab blog from simple Markdown files.

Usage:
    python3 tools/build_blog.py

Sources:  content/blog/*.md
Outputs:  blog.html, blog/<slug>.html, feed.xml, and the blog block in sitemap.xml

The build uses only the Python standard library, so it works on Linux, macOS
and Windows without installing anything.
"""

from __future__ import annotations

import html
import json
import re
import sys
from dataclasses import dataclass, field
from datetime import date, datetime, time, timezone
from email.utils import format_datetime
from pathlib import Path
from typing import Any

ROOT = Path(__file__).resolve().parent.parent
SOURCE_DIR = ROOT / "content" / "blog"
POST_DIR = ROOT / "blog"
SITE_URL = "https://www.garudalab.cv"
DEFAULT_OG_IMAGE = "assets/og-card.png"
DEFAULT_AUTHOR_URL = "https://github.com/himkarr"
SITE_NAME = "Garuda Lab"
AUTHOR_NAME = "Himkar"
AUTHOR_URL = "https://github.com/himkarr"

MONTHS = [
    "January", "February", "March", "April", "May", "June",
    "July", "August", "September", "October", "November", "December",
]


# ---------------------------------------------------------------------------
# Front matter and helpers
# ---------------------------------------------------------------------------

@dataclass
class Post:
    slug: str
    title: str
    description: str
    excerpt: str
    date: str
    updated: str
    author: str
    category: str
    tags: list[str]
    cover: str
    featured: bool
    body: str
    content_html: str = ""
    toc: list[tuple[str, str]] = field(default_factory=list)
    word_count: int = 0
    reading_time: int = 1
    plain_text: str = ""

    @property
    def url_path(self) -> str:
        return f"/blog/{self.slug}"

    @property
    def canonical(self) -> str:
        return f"{SITE_URL}{self.url_path}"


def parse_scalar(value: str) -> Any:
    value = value.strip()
    if not value:
        return ""
    if value.startswith("[") and value.endswith("]"):
        try:
            parsed = json.loads(value)
            if isinstance(parsed, list):
                return [str(item).strip() for item in parsed]
        except json.JSONDecodeError:
            inner = value[1:-1].strip()
            if not inner:
                return []
            return [item.strip().strip("\"'") for item in inner.split(",")]
    if value.lower() in {"true", "yes"}:
        return True
    if value.lower() in {"false", "no"}:
        return False
    if (value.startswith('"') and value.endswith('"')) or (value.startswith("'") and value.endswith("'")):
        return value[1:-1]
    return value


def parse_markdown_file(path: Path) -> Post:
    text = path.read_text(encoding="utf-8").replace("\r\n", "\n").replace("\r", "\n")
    if not text.startswith("---\n"):
        raise ValueError(f"{path}: missing front matter (file must start with ---)")

    end_marker = text.find("\n---", 4)
    if end_marker == -1:
        raise ValueError(f"{path}: front matter is not closed with ---")

    raw_meta = text[4:end_marker].strip("\n")
    body = text[end_marker + 4 :].lstrip("\n")
    meta: dict[str, Any] = {}
    for line_no, line in enumerate(raw_meta.splitlines(), start=2):
        if not line.strip() or line.lstrip().startswith("#"):
            continue
        if ":" not in line:
            raise ValueError(f"{path}:{line_no}: expected 'key: value' in front matter")
        key, value = line.split(":", 1)
        meta[key.strip()] = parse_scalar(value)

    slug = str(meta.get("slug") or path.stem).strip()
    if not re.fullmatch(r"[a-z0-9]+(?:-[a-z0-9]+)*", slug):
        raise ValueError(f"{path}: slug must use lowercase letters, numbers and hyphens (got {slug!r})")

    title = str(meta.get("title") or "").strip()
    description = str(meta.get("description") or "").strip()
    published = str(meta.get("date") or "").strip()
    if not title or not description or not published:
        raise ValueError(f"{path}: title, description and date are required")

    try:
        date.fromisoformat(published)
    except ValueError as exc:
        raise ValueError(f"{path}: date must be YYYY-MM-DD") from exc

    updated = str(meta.get("updated") or published).strip()
    try:
        date.fromisoformat(updated)
    except ValueError as exc:
        raise ValueError(f"{path}: updated must be YYYY-MM-DD") from exc

    raw_tags = meta.get("tags") or []
    if isinstance(raw_tags, str):
        tags = [item.strip() for item in raw_tags.split(",") if item.strip()]
    else:
        tags = [str(item).strip() for item in raw_tags if str(item).strip()]

    return Post(
        slug=slug,
        title=title,
        description=description,
        excerpt=str(meta.get("excerpt") or description).strip(),
        date=published,
        updated=updated,
        author=str(meta.get("author") or AUTHOR_NAME).strip(),
        category=str(meta.get("category") or "Guide").strip(),
        tags=tags,
        cover=str(meta.get("cover") or "").strip(),
        featured=bool(meta.get("featured") or False),
        body=body,
    )


def format_date(iso_date: str) -> str:
    parsed = date.fromisoformat(iso_date)
    return f"{MONTHS[parsed.month - 1]} {parsed.day}, {parsed.year}"


def slugify(text: str) -> str:
    text = re.sub(r"\[([^\]]+)\]\([^)]*\)", r"\1", text)
    text = text.replace("`", "")
    text = re.sub(r"[*_~]", "", text)
    text = text.lower()
    text = re.sub(r"[^a-z0-9]+", "-", text)
    return text.strip("-") or "section"


def strip_markdown(text: str) -> str:
    text = re.sub(r"\[([^\]]+)\]\([^)]*\)", r"\1", text)
    text = text.replace("`", "")
    text = re.sub(r"\*\*(.+?)\*\*", r"\1", text)
    text = re.sub(r"\*(.+?)\*", r"\1", text)
    return re.sub(r"\s+", " ", text).strip()


def esc(value: str) -> str:
    return html.escape(str(value), quote=True)


def safe_href(url: str) -> str:
    url = url.strip()
    lowered = url.lower()
    if lowered.startswith(("javascript:", "data:", "vbscript:")):
        return "#"
    return url


# ---------------------------------------------------------------------------
# Markdown rendering
# ---------------------------------------------------------------------------

def render_inline(text: str) -> str:
    code_spans: list[str] = []

    def stash_code(match: re.Match[str]) -> str:
        code_spans.append(match.group(1))
        return f"\x00CODE{len(code_spans) - 1}\x00"

    text = re.sub(r"`([^`\n]+)`", stash_code, text)
    text = html.escape(text, quote=True)

    def render_link(match: re.Match[str]) -> str:
        label = match.group(1)
        url = html.unescape(match.group(2))
        href = html.escape(safe_href(url), quote=True)
        if href.startswith(("http://", "https://")) and not href.startswith(SITE_URL):
            return f'<a href="{href}" target="_blank" rel="noopener noreferrer">{label}</a>'
        return f'<a href="{href}">{label}</a>'

    text = re.sub(r"\[([^\]]+)\]\(([^)\s]+)\)", render_link, text)
    text = re.sub(r"\*\*(.+?)\*\*", r"<strong>\1</strong>", text)
    text = re.sub(r"(?<!\*)\*(?!\*)(.+?)(?<!\*)\*(?!\*)", r"<em>\1</em>", text)

    for index, code in enumerate(code_spans):
        escaped_code = html.escape(code, quote=True)
        text = text.replace(f"\x00CODE{index}\x00", f"<code>{escaped_code}</code>")
    return text


def is_table_separator(line: str) -> bool:
    cells = split_table_row(line)
    if not cells:
        return False
    return all(re.fullmatch(r":?-{3,}:?", cell.strip()) for cell in cells)


def split_table_row(line: str) -> list[str]:
    stripped = line.strip()
    if "|" not in stripped:
        return []
    if stripped.startswith("|"):
        stripped = stripped[1:]
    if stripped.endswith("|"):
        stripped = stripped[:-1]
    return [cell.strip() for cell in stripped.split("|")]


def is_table_start(lines: list[str], index: int) -> bool:
    if index + 1 >= len(lines):
        return False
    if "|" not in lines[index] or "|" not in lines[index + 1]:
        return False
    return is_table_separator(lines[index + 1])


def is_block_start(lines: list[str], index: int) -> bool:
    line = lines[index]
    stripped = line.strip()
    return (
        not stripped
        or stripped.startswith("```")
        or stripped.startswith("~~~")
        or stripped.startswith(">")
        or bool(re.match(r"^#{2,3}\s+", stripped))
        or bool(re.match(r"^(-{3,}|\*{3,}|_{3,})$", stripped))
        or bool(re.match(r"^[-*+]\s+", stripped))
        or bool(re.match(r"^\d+\.\s+", stripped))
        or is_table_start(lines, index)
    )


def render_callout(quote_lines: list[str]) -> str:
    first = quote_lines[0].strip() if quote_lines else ""
    match = re.fullmatch(r"\[!(NOTE|TIP|WARNING|IMPORTANT)\]", first, flags=re.IGNORECASE)
    if match:
        kind = match.group(1).lower()
        labels = {
            "note": "Note",
            "tip": "Tip",
            "warning": "Warning",
            "important": "Important",
        }
        content_lines = quote_lines[1:]
        paragraphs: list[str] = []
        current: list[str] = []
        for line in content_lines + [""]:
            if line.strip():
                current.append(line.strip())
            elif current:
                paragraphs.append(" ".join(current))
                current = []
        body = "".join(f"<p>{render_inline(p)}</p>" for p in paragraphs)
        return (
            f'<div class="callout callout-{kind}" role="note">'
            f'<p class="callout-title">{labels[kind]}</p>{body}</div>'
        )

    paragraphs: list[str] = []
    current = []
    for line in quote_lines + [""]:
        if line.strip():
            current.append(line.strip())
        elif current:
            paragraphs.append(" ".join(current))
            current = []
    body = "".join(f"<p>{render_inline(p)}</p>" for p in paragraphs)
    return f"<blockquote>{body}</blockquote>"


def render_markdown(markdown_text: str) -> tuple[str, list[tuple[str, str]], str, int]:
    lines = markdown_text.replace("\r\n", "\n").replace("\r", "\n").expandtabs(4).split("\n")
    out: list[str] = []
    toc: list[tuple[str, str]] = []
    used_ids: dict[str, int] = {}
    text_parts: list[str] = []
    word_count = 0
    index = 0

    def unique_id(raw: str) -> str:
        base = slugify(raw)
        used_ids[base] = used_ids.get(base, 0) + 1
        return base if used_ids[base] == 1 else f"{base}-{used_ids[base]}"

    while index < len(lines):
        line = lines[index]
        stripped = line.strip()

        if not stripped:
            index += 1
            continue

        # Fenced code block
        fence = re.match(r"^(```|~~~)\s*([\w+-]*)\s*$", stripped)
        if fence:
            marker = fence.group(1)
            language = fence.group(2) or "text"
            code_lines: list[str] = []
            index += 1
            while index < len(lines) and not lines[index].strip().startswith(marker):
                code_lines.append(lines[index])
                index += 1
            if index < len(lines):
                index += 1
            code_text = "\n".join(code_lines)
            out.append(
                '<div class="code-block">'
                f'<div class="code-head"><span class="code-lang">{esc(language)}</span>'
                '<button class="code-copy" type="button" data-copy>Copy</button></div>'
                f'<pre><code class="language-{esc(language)}">{html.escape(code_text, quote=True)}</code></pre>'
                "</div>"
            )
            text_parts.append(code_text)
            continue

        # Headings
        heading = re.match(r"^(#{2,3})\s+(.+?)\s*#*\s*$", stripped)
        if heading:
            level = len(heading.group(1))
            raw_title = heading.group(2).strip()
            title_html = render_inline(raw_title)
            plain_title = strip_markdown(raw_title)
            heading_id = unique_id(plain_title)
            out.append(
                f'<h{level} id="{esc(heading_id)}">{title_html}'
                f'<a class="heading-anchor" href="#{esc(heading_id)}" aria-label="Link to {esc(plain_title)}">#</a>'
                f"</h{level}>"
            )
            if level == 2:
                toc.append((heading_id, plain_title))
            text_parts.append(plain_title)
            index += 1
            continue

        # Horizontal rule
        if re.match(r"^(-{3,}|\*{3,}|_{3,})$", stripped):
            out.append('<hr class="prose-rule">')
            index += 1
            continue

        # Blockquote / callout
        if stripped.startswith(">"):
            quote_lines: list[str] = []
            while index < len(lines) and lines[index].lstrip().startswith(">"):
                content = lines[index].lstrip()[1:]
                if content.startswith(" "):
                    content = content[1:]
                quote_lines.append(content)
                index += 1
            out.append(render_callout(quote_lines))
            text_parts.append(" ".join(quote_lines))
            continue

        # Table
        if is_table_start(lines, index):
            headers = split_table_row(lines[index])
            index += 2
            rows: list[list[str]] = []
            while index < len(lines) and lines[index].strip() and "|" in lines[index]:
                rows.append(split_table_row(lines[index]))
                index += 1
            thead = "".join(f'<th scope="col">{render_inline(cell)}</th>' for cell in headers)
            body_rows = []
            for row in rows:
                padded = row + [""] * (len(headers) - len(row))
                cells = "".join(f"<td>{render_inline(cell)}</td>" for cell in padded[: len(headers)])
                body_rows.append(f"<tr>{cells}</tr>")
            out.append(
                '<div class="table-wrap"><table>'
                f"<thead><tr>{thead}</tr></thead>"
                f"<tbody>{''.join(body_rows)}</tbody>"
                "</table></div>"
            )
            for row in [headers] + rows:
                text_parts.append(" ".join(row))
            continue

        # Lists
        list_match = re.match(r"^([-*+]|\d+\.)\s+(.*)$", stripped)
        if list_match:
            ordered = list_match.group(1)[0].isdigit()
            items: list[str] = []
            pattern = re.compile(r"^(\d+\.)\s+(.*)$") if ordered else re.compile(r"^([-*+])\s+(.*)$")
            while index < len(lines):
                current = lines[index]
                current_stripped = current.strip()
                item_match = pattern.match(current_stripped)
                if not item_match:
                    break
                item_text = item_match.group(2).strip()
                index += 1
                # Fold indented continuation lines into the same item.
                while index < len(lines) and lines[index].startswith(("  ", "\t")) and lines[index].strip():
                    continuation = lines[index].strip()
                    if pattern.match(continuation) or continuation.startswith(("```", ">", "#")):
                        break
                    item_text += " " + continuation
                    index += 1
                items.append(item_text)
            tag = "ol" if ordered else "ul"
            item_html = "".join(f"<li>{render_inline(item)}</li>" for item in items)
            out.append(f'<{tag} class="prose-list">{item_html}</{tag}>')
            text_parts.append(" ".join(items))
            continue

        # Paragraph
        paragraph_lines = [stripped]
        index += 1
        while index < len(lines) and not is_block_start(lines, index):
            paragraph_lines.append(lines[index].strip())
            index += 1
        paragraph = " ".join(paragraph_lines)
        out.append(f"<p>{render_inline(paragraph)}</p>")
        text_parts.append(paragraph)

    plain_text = re.sub(r"\s+", " ", " ".join(text_parts)).strip()
    word_count = len(re.findall(r"\b[\w'-]+\b", plain_text))
    return "\n\n".join(out), toc, plain_text, word_count


# ---------------------------------------------------------------------------
# Shared page chrome
# ---------------------------------------------------------------------------

SPRITE = """<svg width="0" height="0" class="sr-sprite" aria-hidden="true">
  <symbol id="i-garuda" viewBox="0 0 64 64">
    <circle cx="32" cy="32" r="24" fill="none" stroke="currentColor" stroke-width="4.5" />
    <path d="M32 16v32M16 32h32" stroke="currentColor" stroke-width="4.5" stroke-linecap="round" />
    <circle cx="32" cy="32" r="6" fill="#e8501a" />
  </symbol>
  <symbol id="i-arrow-tr" viewBox="0 0 24 24">
    <path d="M7 17 17 7M8 7h9v9" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" />
  </symbol>
  <symbol id="i-arrow-r" viewBox="0 0 24 24">
    <path d="M5 12h14M13 6l6 6-6 6" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" />
  </symbol>
  <symbol id="i-arrow-left" viewBox="0 0 24 24">
    <path d="M19 12H5M11 6l-6 6 6 6" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" />
  </symbol>
  <symbol id="i-bolt" viewBox="0 0 24 24">
    <path d="M13 2 4.5 13.5H11l-1 8.5L19.5 10H13l1-8Z" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linejoin="round" />
  </symbol>
  <symbol id="i-menu" viewBox="0 0 24 24">
    <path d="M4 8h16M4 16h16" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" />
  </symbol>
  <symbol id="i-github" viewBox="0 0 24 24">
    <path d="M15 22v-4a4.8 4.8 0 0 0-1-3.5c3 0 6-2 6-5.5.08-1.25-.27-2.48-1-3.5.28-1.15.28-2.35 0-3.5 0 0-1 0-3 1.5-2.64-.5-5.36-.5-8 0C6 2 5 2 5 2c-.3 1.15-.3 2.35 0 3.5A5.4 5.4 0 0 0 4 9c0 3.5 3 5.5 6 5.5-.39.49-.68 1.05-.85 1.65S8.93 17.38 9 18v4" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round" />
    <path d="M9 18c-4.51 2-5-2-7-2" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round" />
  </symbol>
  <symbol id="i-clock" viewBox="0 0 24 24">
    <circle cx="12" cy="12" r="9" fill="none" stroke="currentColor" stroke-width="1.7" />
    <path d="M12 7v5l3 2" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" />
  </symbol>
  <symbol id="i-book" viewBox="0 0 24 24">
    <path d="M4 5.5A2.5 2.5 0 0 1 6.5 3H20v15H6.5A2.5 2.5 0 0 0 4 20.5v-15Z" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linejoin="round" />
    <path d="M4 20.5A2.5 2.5 0 0 1 6.5 18H20v3H6.5A2.5 2.5 0 0 1 4 20.5Z" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linejoin="round" />
  </symbol>
</svg>"""


def header_html(prefix: str) -> str:
    return f"""<a class="skip-link" href="#mainContent">Skip to main content</a>
<div class="matte-noise" aria-hidden="true"></div>
{SPRITE}
<div class="scroll-rail" aria-hidden="true">
  <div class="scroll-rail-fill" id="readingProgress"></div>
</div>

<header class="matte-header-wrap" role="banner">
  <div class="matte-header">
    <div class="header-left">
      <a href="{prefix}index.html#overview" class="matte-pill brand-pill" aria-label="Garuda Lab Home">
        <svg class="brand-glyph" aria-hidden="true"><use href="#i-garuda" /></svg>
        <span class="brand-word">GARUDA</span>
        <span class="brand-tag">LAB</span>
      </a>

      <span class="pill-divider" aria-hidden="true"></span>

      <nav class="matte-pill nav-pill blog-nav" aria-label="Primary sections">
        <a href="{prefix}index.html#overview" class="nav-link">Overview</a>
        <a href="{prefix}index.html#capabilities" class="nav-link">Build</a>
        <a href="{prefix}index.html#flashing" class="nav-link">Flashing</a>
        <a href="{prefix}index.html#preview" class="nav-link">Studio</a>
        <a href="{prefix}blog.html" class="nav-link is-active" aria-current="page">Blog</a>
      </nav>
    </div>

    <div class="header-right">
      <div class="matte-pill action-pill">
        <a href="https://github.com/himkarr/garuda" target="_blank" rel="noopener noreferrer" class="action-link action-gh" aria-label="Garuda on GitHub" title="Star Garuda on GitHub">
          <svg class="ico-sm ico-gh" aria-hidden="true"><use href="#i-github" /></svg>
          <span>GitHub</span>
        </a>
        <a href="{prefix}studio.html" class="action-link action-accent">Flasher <svg class="ico-sm" aria-hidden="true"><use href="#i-arrow-tr" /></svg></a>
      </div>

      <button class="matte-pill mobile-menu-btn" id="mobileMenuBtn" type="button" aria-expanded="false" aria-controls="mobileDrawer" aria-label="Toggle navigation menu">
        <svg class="ico" aria-hidden="true"><use href="#i-menu" /></svg>
      </button>
    </div>
  </div>

  <div class="mobile-drawer" id="mobileDrawer" hidden>
    <a href="{prefix}index.html#overview" class="drawer-link">Overview</a>
    <a href="{prefix}index.html#hardware" class="drawer-link">Board Anatomy &amp; Pinout</a>
    <a href="{prefix}index.html#capabilities" class="drawer-link">What You Can Build</a>
    <a href="{prefix}index.html#flashing" class="drawer-link">How It Flashes</a>
    <a href="{prefix}blog.html" class="drawer-link">Blog</a>
    <a href="{prefix}index.html#faq" class="drawer-link">FAQ</a>
    <a href="https://github.com/himkarr/garuda" target="_blank" rel="noopener noreferrer" class="drawer-link">GitHub · Star</a>
    <a href="{prefix}studio.html" class="drawer-link drawer-cta">Launch Flasher</a>
  </div>
</header>"""


def footer_html(prefix: str) -> str:
    return f"""<footer class="lab-footer blog-footer" id="footer">
  <div class="footer-container">
    <div class="footer-main">
      <div class="footer-left-cluster">
        <div class="footer-lead-col">
          <h2 class="footer-title">Learn how it works, then <span class="text-orange">flash it.</span></h2>
        </div>

        <nav class="footer-nav-vertical" aria-label="Footer navigation">
          <a href="{prefix}index.html">Home</a>
          <a href="{prefix}index.html#hardware">Board Anatomy</a>
          <a href="{prefix}index.html#capabilities">Firmware Builds</a>
          <a href="{prefix}index.html#flashing">How Flashing Works</a>
          <a href="{prefix}blog.html">Blog</a>
          <a href="{prefix}studio.html">Control Center</a>
        </nav>
      </div>

      <div class="footer-cta-col">
        <a href="{prefix}studio.html" class="btn-solid footer-cta-btn">
          <span>Launch Flasher</span>
          <svg class="ico" aria-hidden="true"><use href="#i-arrow-tr" /></svg>
        </a>
      </div>
    </div>

    <div class="footer-bottom">
      <span>&copy; 2027 Garuda Lab &middot; Built by <a href="https://github.com/himkarr" target="_blank" rel="noopener noreferrer" class="footer-credit-link">Himkar</a></span>
    </div>
  </div>

  <div class="footer-wordmark-wrap" aria-hidden="true">
    <div class="footer-wordmark">
      <span class="wordmark-char" data-char-i="0">G</span><span class="wordmark-char" data-char-i="1">A</span><span class="wordmark-char" data-char-i="2">R</span><span class="wordmark-char" data-char-i="3">U</span><span class="wordmark-char" data-char-i="4">D</span><span class="wordmark-char" data-char-i="5">A</span>
    </div>
  </div>
</footer>"""


def head_meta(
    *,
    title: str,
    description: str,
    canonical: str,
    keywords: str,
    og_type: str,
    og_image: str,
    published: str | None = None,
    modified: str | None = None,
    section: str | None = None,
    tags: list[str] | None = None,
    prefix: str,
) -> str:
    extra_article = ""
    if og_type == "article":
        extra_article = f"""
  <meta property="article:published_time" content="{esc(published or '')}">
  <meta property="article:modified_time" content="{esc(modified or published or '')}">
  <meta property="article:author" content="{esc(AUTHOR_NAME)}">
  <meta property="article:section" content="{esc(section or '')}">"""
        for tag in tags or []:
            extra_article += f'\n  <meta property="article:tag" content="{esc(tag)}">'

    return f"""  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <meta http-equiv="Content-Security-Policy" content="default-src 'self'; script-src 'self'; style-src 'self'; img-src 'self' data:; font-src 'self'; connect-src 'self'; object-src 'none'; base-uri 'self'; form-action 'self';">
  <title>{esc(title)}</title>
  <meta name="description" content="{esc(description)}">
  <meta name="keywords" content="{esc(keywords)}">
  <meta name="author" content="{esc(AUTHOR_NAME)}">
  <meta name="creator" content="{esc(AUTHOR_NAME)}">
  <meta name="publisher" content="{esc(AUTHOR_NAME)}">
  <meta name="application-name" content="Garuda Lab">
  <meta name="referrer" content="strict-origin-when-cross-origin">
  <meta name="robots" content="index, follow, max-image-preview:large, max-snippet:-1, max-video-preview:-1">
  <link rel="canonical" href="{esc(canonical)}">
  <link rel="alternate" hreflang="en" href="{esc(canonical)}">
  <link rel="sitemap" type="application/xml" title="Sitemap" href="/sitemap.xml">
  <link rel="alternate" type="application/rss+xml" title="Garuda Lab Blog RSS" href="{SITE_URL}/feed.xml">
  <meta property="og:title" content="{esc(title)}">
  <meta property="og:description" content="{esc(description)}">
  <meta property="og:type" content="{esc(og_type)}">
  <meta property="og:url" content="{esc(canonical)}">
  <meta property="og:site_name" content="Garuda Lab">
  <meta property="og:locale" content="en_US">
  <meta property="og:image" content="{esc(og_image)}">
  <meta property="og:image:secure_url" content="{esc(og_image)}">
  <meta property="og:image:type" content="image/png">
  <meta property="og:image:width" content="1200">
  <meta property="og:image:height" content="630">
  <meta property="og:image:alt" content="Garuda Lab — ESP32 guides and browser flashing">
  <meta name="twitter:card" content="summary_large_image">
  <meta name="twitter:title" content="{esc(title)}">
  <meta name="twitter:description" content="{esc(description)}">
  <meta name="twitter:image" content="{esc(og_image)}">
  <meta name="twitter:image:alt" content="Garuda Lab — ESP32 guides and browser flashing">{extra_article}
  <meta name="theme-color" content="#0b0b0d">
  <meta name="mobile-web-app-capable" content="yes">
  <meta name="apple-mobile-web-app-capable" content="yes">
  <meta name="apple-mobile-web-app-status-bar-style" content="black-translucent">
  <meta name="apple-mobile-web-app-title" content="Garuda Lab">
  <meta name="format-detection" content="telephone=no">
  <link rel="icon" href="{prefix}assets/logo.svg" type="image/svg+xml">
  <link rel="icon" href="{prefix}assets/icon-32.png" type="image/png" sizes="32x32">
  <link rel="shortcut icon" href="{prefix}favicon.ico" sizes="any">
  <link rel="apple-touch-icon" href="{prefix}assets/icon-180.png" sizes="180x180">
  <link rel="manifest" href="{prefix}manifest.webmanifest">
  <link rel="preload" href="{prefix}assets/lab.css?v=2" as="style">
  <link rel="preload" href="{prefix}assets/blog.css?v=2" as="style">
  <link rel="stylesheet" href="{prefix}assets/lab.css?v=2">
  <link rel="stylesheet" href="{prefix}assets/blog.css?v=2">"""


def json_ld(data: dict[str, Any]) -> str:
    return '<script type="application/ld+json">\n' + json.dumps(data, indent=2, ensure_ascii=False) + "\n  </script>"


def cover_url(post: Post) -> str:
    if not post.cover:
        return f"{SITE_URL}/{DEFAULT_OG_IMAGE}"
    if post.cover.startswith(("http://", "https://")):
        return post.cover
    return f"{SITE_URL}/{post.cover.lstrip('/')}"


def person_node() -> dict[str, Any]:
    return {
        "@type": "Person",
        "@id": f"{SITE_URL}/#author",
        "name": AUTHOR_NAME,
        "url": AUTHOR_URL,
        "sameAs": [AUTHOR_URL, "https://github.com/himkarr/garuda"],
        "knowsAbout": ["ESP32", "Web Serial API", "BLE HID", "Embedded Systems", "Firmware Engineering"],
    }


def website_node() -> dict[str, Any]:
    return {
        "@type": "WebSite",
        "@id": f"{SITE_URL}/#website",
        "name": SITE_NAME,
        "url": f"{SITE_URL}/",
        "publisher": {"@id": f"{SITE_URL}/#author"},
        "inLanguage": "en-US",
    }


# ---------------------------------------------------------------------------
# Index page
# ---------------------------------------------------------------------------

def render_post_card(post: Post, prefix: str, featured: bool, number: int) -> str:
    href = f"{prefix}blog/{post.slug}.html"
    meta = (
        f'<div class="post-card-meta"><span class="post-card-cat">{esc(post.category)}</span>'
        f'<span class="post-card-read"><svg class="ico-sm" aria-hidden="true"><use href="#i-clock" /></svg>'
        f"{post.reading_time} min read</span></div>"
    )
    tags_html = "".join(f'<span class="tag-chip">{esc(tag)}</span>' for tag in post.tags[:3])
    title_id = f"post-title-{post.slug}"
    if post.cover:
        media_inner = (
            f'<img src="{prefix}{esc(post.cover.lstrip("/"))}" alt="" width="1200" height="630" '
            f'loading="{"eager" if featured else "lazy"}" decoding="async">'
        )
    else:
        media_inner = (
            '<span class="gen-kicker">GARUDA LAB / FIELD NOTES</span>'
            f'<strong class="gen-title">{esc(post.category)}</strong>'
            f'<span class="gen-number">{number:02d}</span>'
        )
    badge = '<span class="post-card-badge">Start here</span>' if featured else ""
    media_class = "post-card-media" + ("" if post.cover else " post-card-media-generated")
    class_name = "post-card post-card-featured blog-card" if featured else "post-card blog-card"
    heading_level = "h2"
    if featured:
        heading_class = "post-card-title post-card-title-lg"
    else:
        heading_class = "post-card-title"
    return f"""<article class="{class_name}">
        <a class="{media_class}" href="{href}" tabindex="-1" aria-hidden="true">
          {media_inner}
          {badge}
        </a>
        <div class="post-card-body">
          {meta}
          <{heading_level} class="{heading_class}" id="{title_id}">
            <a href="{href}">{esc(post.title)}</a>
          </{heading_level}>
          <p class="post-card-excerpt">{esc(post.excerpt)}</p>
          <div class="post-card-foot">
            <div class="post-card-tags">{tags_html}</div>
            <a class="post-read-link" href="{href}" aria-label="Read {esc(post.title)}">
              <span>Read guide</span>
              <svg class="ico-sm" aria-hidden="true"><use href="#i-arrow-r" /></svg>
            </a>
          </div>
        </div>
      </article>"""


def build_index(posts: list[Post]) -> str:
    prefix = ""
    title = "Garuda Lab Blog — ESP32, Firmware & Web Serial Guides"
    description = (
        "Simple guides for Garuda Lab and ESP32 boards. Learn how to flash firmware from your browser, "
        "use the serial console, run live Wi-Fi and BLE scans, and understand each firmware build."
    )
    canonical = f"{SITE_URL}/blog"
    keywords = (
        "Garuda Lab blog, how to use Garuda Lab, ESP32 Web Serial flasher, ESP32 firmware guide, "
        "ESP32-WROOM-32 tutorial, BLE HID payload, ESP32 Marauder guide, Garuda Suite"
    )
    og_image = f"{SITE_URL}/{DEFAULT_OG_IMAGE}"

    latest = posts[0]
    featured_post = next((post for post in posts if post.featured), latest)
    other_posts = [post for post in posts if post.slug != featured_post.slug]
    cards = render_post_card(featured_post, prefix, True, 1)
    if other_posts:
        other_cards = "\n".join(
            render_post_card(post, prefix, False, idx + 2) for idx, post in enumerate(other_posts)
        )
        cards += f'\n      <div class="blog-grid">{other_cards}</div>'

    latest_date = max(post.updated for post in posts)

    blog_node = {
        "@type": "Blog",
        "@id": f"{SITE_URL}/blog#blog",
        "url": canonical,
        "name": "Garuda Lab Blog",
        "description": description,
        "inLanguage": "en-US",
        "publisher": {"@id": f"{SITE_URL}/#author"},
        "blogPost": [
            {
                "@type": "BlogPosting",
                "headline": post.title,
                "description": post.description,
                "url": post.canonical,
                "datePublished": post.date,
                "dateModified": post.updated,
                "author": {"@id": f"{SITE_URL}/#author"},
                "image": cover_url(post),
            }
            for post in posts
        ],
    }
    breadcrumb_node = {
        "@type": "BreadcrumbList",
        "@id": f"{SITE_URL}/blog#breadcrumb",
        "itemListElement": [
            {"@type": "ListItem", "position": 1, "name": "Garuda Lab", "item": f"{SITE_URL}/"},
            {"@type": "ListItem", "position": 2, "name": "Blog", "item": canonical},
        ],
    }
    collection_node = {
        "@type": "CollectionPage",
        "@id": f"{SITE_URL}/blog#webpage",
        "url": canonical,
        "name": title,
        "description": description,
        "isPartOf": {"@id": f"{SITE_URL}/#website"},
        "breadcrumb": {"@id": f"{SITE_URL}/blog#breadcrumb"},
        "inLanguage": "en-US",
        "dateModified": latest_date,
    }
    data = {
        "@context": "https://schema.org",
        "@graph": [website_node(), person_node(), collection_node, blog_node, breadcrumb_node],
    }

    first_href = f"blog/{latest.slug}.html"
    topics_html = f"""<section class="section-tan blog-topics-section" aria-labelledby="topicsTitle">
      <div class="container">
        <div class="blog-section-head">
          <div>
            <div class="section-index dark-ink">WHAT YOU WILL FIND</div>
            <h2 class="display-xl dark-ink blog-heading" id="topicsTitle">Guides that stay <span class="text-orange">practical.</span></h2>
          </div>
          <p class="tan-lead">Every post is written to be followed on a real board. No filler, no vague tips, and no steps that skip the parts that usually go wrong.</p>
        </div>

        <div class="topic-grid">
          <article class="topic-card">
            <span class="topic-number">01</span>
            <h3>How to use Garuda Lab</h3>
            <p>Step-by-step setup: plug in the board, pick the right firmware, flash it, and find your way around the console and Live tab.</p>
            <span class="topic-status topic-status-live">Guide published</span>
          </article>
          <article class="topic-card">
            <span class="topic-number">02</span>
            <h3>How the firmware works</h3>
            <p>Plain-English explainers for Garuda Suite, BLE HID, the Open-Wi-Fi demo, EvilTwin and ESP32 Marauder. What each build does and when to use it.</p>
            <span class="topic-status">Coming next</span>
          </article>
          <article class="topic-card">
            <span class="topic-number">03</span>
            <h3>Lab demos and commands</h3>
            <p>Short demos with the exact commands, serial output and a note on what to expect from the board before you try it yourself.</p>
            <span class="topic-status">Coming next</span>
          </article>
        </div>
      </div>
    </section>"""

    return f"""<!DOCTYPE html>
<html lang="en">
<head>
{head_meta(
    title=title,
    description=description,
    canonical=canonical,
    keywords=keywords,
    og_type="website",
    og_image=og_image,
    prefix=prefix,
)}
  {json_ld(data)}
</head>
<body class="blog-page blog-index-page">
{header_html(prefix)}

<main id="mainContent">
  <section class="blog-hero" aria-labelledby="blogHeroTitle">
    <div class="hero-bg-elements" aria-hidden="true">
      <span class="bg-mark bg-mono bg-m2">ESP32 // 240MHz</span>
      <span class="bg-mark bg-kanji bg-k1">迦楼羅</span>
      <span class="bg-mark bg-mono bg-p3">WEB_SERIAL</span>
      <span class="bg-mark bg-sq bg-m12"></span>
    </div>

    <div class="container blog-hero-grid">
      <div class="blog-hero-copy">
        <div class="section-index">GARUDA LAB · BLOG</div>
        <h1 class="blog-hero-title" id="blogHeroTitle">ESP32 guides from the <span class="text-orange">Garuda lab.</span></h1>
        <p class="blog-hero-lead">Short, clear tutorials for flashing, testing and understanding ESP32 firmware with Garuda Lab. Start with the basics, then move on to the firmware builds and lab demos.</p>
        <div class="blog-hero-actions">
          <a href="{first_href}" class="btn-solid">
            <span>Start with the first guide</span>
            <svg class="ico" aria-hidden="true"><use href="#i-arrow-r" /></svg>
          </a>
          <a href="studio.html" class="btn-secondary">
            <span>Open Control Center</span>
            <svg class="ico" aria-hidden="true"><use href="#i-bolt" /></svg>
          </a>
        </div>
        <ul class="blog-hero-points">
          <li>Beginner-friendly steps</li>
          <li>Real firmware commands</li>
          <li>Built for ESP32-WROOM-32</li>
        </ul>
      </div>

      <div class="blog-hero-terminal" aria-hidden="true">
        <div class="hero-term-bar">
          <span>GARUDA / NOTES</span>
          <span class="term-live"><i></i>LIVE</span>
        </div>
        <div class="hero-term-body">
          <div class="term-line"><span class="term-prompt">$</span> flash --browser</div>
          <div class="term-line term-ok">Web Serial connected</div>
          <div class="term-line term-ok">Garuda Suite written at 0x10000</div>
          <div class="term-line term-gap"><span class="term-prompt">$</span> status</div>
          <div class="term-line term-muted">BLE HID · Wi-Fi AP · 2.4 GHz scan</div>
          <div class="term-line term-muted">GPIO lab · serial console · JSON telemetry</div>
          <div class="term-line term-gap"><span class="term-prompt">$</span> help</div>
          <div class="term-line term-cursor">Read the blog<span class="term-caret"></span></div>
        </div>
        <div class="hero-term-foot">
          <span>garudalab.cv/blog</span>
          <span>NO TOOLCHAIN</span>
        </div>
      </div>
    </div>
  </section>

  <section class="blog-list-section" id="latest" aria-labelledby="latestTitle">
    <div class="container">
      <div class="blog-section-head">
        <div>
          <div class="section-index dark-ink">LATEST GUIDES</div>
          <h2 class="display-xl dark-ink blog-heading" id="latestTitle">Start <span class="text-orange">here.</span></h2>
        </div>
        <p class="tan-lead">New to Garuda Lab? The first guide takes you from a blank ESP32 board to a flashed, connected device in one sitting.</p>
      </div>

      <div class="blog-cards">
        {cards}
      </div>

      <p class="blog-more-note">More firmware guides and lab demos are on the way. Follow updates on <a href="https://github.com/himkarr/garuda" target="_blank" rel="noopener noreferrer">GitHub</a>.</p>
    </div>
  </section>

  {topics_html}
</main>

{footer_html(prefix)}
<script defer src="assets/blog.js?v=2"></script>
</body>
</html>
"""


# ---------------------------------------------------------------------------
# Post page
# ---------------------------------------------------------------------------

def build_post(post: Post) -> str:
    prefix = "../"
    title = f"{post.title} | Garuda Lab Blog"
    canonical = post.canonical
    keywords = ", ".join(
        dict.fromkeys([post.title, post.category, "Garuda Lab", "ESP32", "Web Serial", *post.tags])
    )
    og_image = cover_url(post)

    published_display = format_date(post.date)
    updated_display = format_date(post.updated)
    updated_html = ""
    if post.updated != post.date:
        updated_html = (
            f'<div class="meta-item"><span>Updated</span><time datetime="{esc(post.updated)}">{esc(updated_display)}</time></div>'
        )

    tags_meta_html = "".join(f'<span class="tag-chip">{esc(tag)}</span>' for tag in post.tags)

    toc_html = ""
    if post.toc:
        toc_links = "".join(
            f'<a class="toc-link" href="#{esc(item_id)}">{esc(label)}</a>'
            for item_id, label in post.toc
        )
        toc_html = f"""<aside class="post-toc" aria-label="On this page">
        <details class="toc-details" open>
          <summary>On this page</summary>
          <nav class="toc-nav" aria-label="Article sections">{toc_links}</nav>
        </details>
      </aside>"""

    breadcrumb_node = {
        "@type": "BreadcrumbList",
        "@id": f"{post.canonical}#breadcrumb",
        "itemListElement": [
            {"@type": "ListItem", "position": 1, "name": "Garuda Lab", "item": f"{SITE_URL}/"},
            {"@type": "ListItem", "position": 2, "name": "Blog", "item": f"{SITE_URL}/blog"},
            {"@type": "ListItem", "position": 3, "name": post.title, "item": post.canonical},
        ],
    }
    article_node = {
        "@type": "BlogPosting",
        "@id": f"{post.canonical}#article",
        "headline": post.title,
        "description": post.description,
        "url": post.canonical,
        "mainEntityOfPage": {"@id": f"{post.canonical}#webpage"},
        "datePublished": post.date,
        "dateModified": post.updated,
        "author": {"@id": f"{SITE_URL}/#author"},
        "publisher": {"@id": f"{SITE_URL}/#author"},
        "image": {
            "@type": "ImageObject",
            "url": og_image,
            "width": 1200,
            "height": 630,
        },
        "articleSection": post.category,
        "keywords": ", ".join(post.tags),
        "wordCount": post.word_count,
        "timeRequired": f"PT{post.reading_time}M",
        "inLanguage": "en-US",
        "isPartOf": {"@id": f"{SITE_URL}/blog#blog"},
        "breadcrumb": {"@id": f"{post.canonical}#breadcrumb"},
    }
    webpage_node = {
        "@type": "WebPage",
        "@id": f"{post.canonical}#webpage",
        "url": post.canonical,
        "name": title,
        "description": post.description,
        "isPartOf": {"@id": f"{SITE_URL}/#website"},
        "breadcrumb": {"@id": f"{post.canonical}#breadcrumb"},
        "primaryImageOfPage": {"@id": f"{post.canonical}#article"},
        "inLanguage": "en-US",
        "datePublished": post.date,
        "dateModified": post.updated,
    }
    data = {
        "@context": "https://schema.org",
        "@graph": [
            website_node(),
            person_node(),
            webpage_node,
            article_node,
            breadcrumb_node,
        ],
    }

    return f"""<!DOCTYPE html>
<html lang="en">
<head>
{head_meta(
    title=title,
    description=post.description,
    canonical=canonical,
    keywords=keywords,
    og_type="article",
    og_image=og_image,
    published=post.date,
    modified=post.updated,
    section=post.category,
    tags=post.tags,
    prefix=prefix,
)}
  {json_ld(data)}
</head>
<body class="blog-page blog-post-page">
{header_html(prefix)}

<main id="mainContent">
  <article class="post">
    <header class="post-hero">
      <div class="hero-bg-elements" aria-hidden="true">
        <span class="bg-mark bg-mono bg-m2">0x10000 // APP</span>
        <span class="bg-mark bg-kanji bg-k1">迦楼羅</span>
        <span class="bg-mark bg-mono bg-p3">UART 115200</span>
        <span class="bg-mark bg-sq bg-m12"></span>
      </div>

      <div class="container post-hero-inner">
        <nav class="breadcrumb" aria-label="Breadcrumb">
          <a href="../index.html">Home</a>
          <span aria-hidden="true">/</span>
          <a href="../blog.html">Blog</a>
          <span aria-hidden="true">/</span>
          <span aria-current="page">{esc(post.category)}</span>
        </nav>

        <div class="post-hero-grid">
          <div class="post-hero-copy">
            <div class="post-kicker"><span class="pulse-dot"></span>{esc(post.category)} · {post.reading_time} min read</div>
            <h1 class="post-title">{esc(post.title)}</h1>
            <p class="post-deck">{esc(post.excerpt)}</p>

            <div class="post-meta">
              <div class="author-chip">
                <img src="../assets/icon-32.png" alt="" width="32" height="32">
                <div>
                  <span>Written by</span>
                  <a href="{AUTHOR_URL}" target="_blank" rel="noopener noreferrer">{esc(post.author)}</a>
                </div>
              </div>
              <div class="meta-item">
                <span>Published</span>
                <time datetime="{esc(post.date)}">{esc(published_display)}</time>
              </div>
              {updated_html}
            </div>
          </div>

          <aside class="post-hero-card" aria-label="Quick start overview">
            <div class="hero-card-head">
              <span>QUICK START</span>
              <span class="hero-card-badge">FIRST FLASH</span>
            </div>
            <ol class="hero-steps">
              <li>
                <span class="step-n">01</span>
                <div><b>Connect the board</b><span>USB data cable, then open the Control Center.</span></div>
              </li>
              <li>
                <span class="step-n">02</span>
                <div><b>Pick Garuda Suite</b><span>Classic ESP32, UART bridge, 115200 baud.</span></div>
              </li>
              <li>
                <span class="step-n">03</span>
                <div><b>Flash over USB</b><span>Click Connect &amp; flash and wait for the restart.</span></div>
              </li>
              <li>
                <span class="step-n">04</span>
                <div><b>Open Console and Live</b><span>Send <code>status</code>, then scan Wi-Fi and BLE.</span></div>
              </li>
            </ol>
            <div class="hero-card-foot">
              <span>Chrome · Edge · Brave</span>
              <span>No Python needed</span>
            </div>
          </aside>
        </div>
      </div>
    </header>

    <section class="post-body-section" aria-label="Article content">
      <div class="container post-layout">
        {toc_html}

        <div class="post-main">
          <div class="prose">
{post.content_html}
          </div>

          <div class="post-tags-row">
            <span class="post-tags-label">Filed under</span>
            <div class="post-tags">{tags_meta_html}</div>
          </div>

          <aside class="author-box" aria-label="About the author">
            <img class="author-box-avatar" src="../assets/icon-180.png" alt="" width="72" height="72">
            <div>
              <span class="author-box-label">WRITTEN BY</span>
              <h2 class="author-box-name">{esc(post.author)}</h2>
              <p>Builder of Garuda Lab. I write about ESP32 boards, browser flashing and firmware that is easy to test in a lab.</p>
              <div class="author-box-links">
                <a href="{AUTHOR_URL}" target="_blank" rel="noopener noreferrer">
                  <svg class="ico-sm" aria-hidden="true"><use href="#i-github" /></svg>
                  github.com/himkarr
                </a>
                <a href="../blog.html">
                  <svg class="ico-sm" aria-hidden="true"><use href="#i-book" /></svg>
                  All guides
                </a>
              </div>
            </div>
          </aside>

          <div class="post-cta">
            <div>
              <span class="post-cta-kicker">READY TO TRY IT?</span>
              <h2>Flash your ESP32 from the browser.</h2>
              <p>Plug in a board and open the Control Center. Chrome, Edge or Brave is all you need.</p>
            </div>
            <div class="post-cta-actions">
              <a href="../studio.html" class="btn-solid">
                <span>Launch Flasher</span>
                <svg class="ico" aria-hidden="true"><use href="#i-bolt" /></svg>
              </a>
              <a href="../blog.html" class="btn-secondary">
                <span>Back to blog</span>
                <svg class="ico" aria-hidden="true"><use href="#i-arrow-left" /></svg>
              </a>
            </div>
          </div>

          <div class="post-disclaimer">
            <strong>Test responsibly.</strong> Only flash devices you own. Only use network testing features on networks you own or have written permission to test.
          </div>
        </div>
      </div>
    </section>
  </article>
</main>

{footer_html(prefix)}
<script defer src="../assets/blog.js?v=2"></script>
</body>
</html>
"""


# ---------------------------------------------------------------------------
# Sitemap and main
# ---------------------------------------------------------------------------

def rfc822_date(date_str: str) -> str:
    day = date.fromisoformat(date_str)
    return format_datetime(datetime.combine(day, time.min, tzinfo=timezone.utc))


def build_feed(posts: list[Post]) -> str:
    description = (
        "Simple guides for Garuda Lab and ESP32 boards: Web Serial firmware flashing, "
        "serial console basics, live Wi-Fi and BLE scans, and firmware walkthroughs."
    )
    latest_date = max(post.updated for post in posts)
    items = []
    for post in sorted(posts, key=lambda item: (item.date, item.slug), reverse=True):
        categories = "".join(
            f"\n      <category>{esc(tag)}</category>" for tag in post.tags
        )
        items.append(
            "    <item>\n"
            f"      <title>{esc(post.title)}</title>\n"
            f"      <link>{esc(post.canonical)}</link>\n"
            f'      <guid isPermaLink="true">{esc(post.canonical)}</guid>\n'
            f"      <pubDate>{esc(rfc822_date(post.date))}</pubDate>\n"
            f"      <description>{esc(post.description)}</description>"
            f"{categories}\n"
            "    </item>"
        )
    return (
        '<?xml version="1.0" encoding="UTF-8"?>\n'
        '<rss version="2.0" xmlns:atom="http://www.w3.org/2005/Atom">\n'
        "  <channel>\n"
        "    <title>Garuda Lab Blog</title>\n"
        f"    <link>{SITE_URL}/blog</link>\n"
        f'    <atom:link href="{SITE_URL}/feed.xml" rel="self" type="application/rss+xml"/>\n'
        f"    <description>{esc(description)}</description>\n"
        "    <language>en-US</language>\n"
        f"    <lastBuildDate>{esc(rfc822_date(latest_date))}</lastBuildDate>\n"
        + "\n".join(items)
        + "\n  </channel>\n</rss>\n"
    )


def update_sitemap(posts: list[Post]) -> None:
    sitemap_path = ROOT / "sitemap.xml"
    text = sitemap_path.read_text(encoding="utf-8")
    start_marker = "<!-- BLOG_URLS:START -->"
    end_marker = "<!-- BLOG_URLS:END -->"
    start = text.find(start_marker)
    end = text.find(end_marker)
    if start == -1 or end == -1 or end < start:
        raise ValueError(
            "sitemap.xml is missing the blog markers. Add "
            f"{start_marker} and {end_marker} inside <urlset>."
        )

    latest_date = max(post.updated for post in posts)
    urls: list[tuple[str, str, str, str]] = [
        (f"{SITE_URL}/blog", latest_date, "weekly", "0.8"),
    ]
    for post in sorted(posts, key=lambda item: (item.date, item.slug), reverse=True):
        urls.append((post.canonical, post.updated, "monthly", "0.7"))

    blocks: list[str] = []
    for loc, lastmod, changefreq, priority in urls:
        blocks.append(
            "  <url>\n"
            f"    <loc>{esc(loc)}</loc>\n"
            f"    <lastmod>{esc(lastmod)}</lastmod>\n"
            f"    <changefreq>{changefreq}</changefreq>\n"
            f"    <priority>{priority}</priority>\n"
            "  </url>"
        )
    replacement = start_marker + "\n" + "\n".join(blocks) + "\n  " + end_marker
    sitemap_path.write_text(text[:start] + replacement + text[end + len(end_marker) :], encoding="utf-8")


def main() -> int:
    if not SOURCE_DIR.exists():
        print(f"Source folder not found: {SOURCE_DIR}", file=sys.stderr)
        return 1

    posts: list[Post] = []
    seen_slugs: set[str] = set()
    for path in sorted(SOURCE_DIR.glob("*.md")):
        post = parse_markdown_file(path)
        if post.slug in seen_slugs:
            raise ValueError(f"Duplicate post slug: {post.slug}")
        seen_slugs.add(post.slug)
        content_html, toc, plain_text, word_count = render_markdown(post.body)
        post.content_html = content_html
        post.toc = toc
        post.plain_text = plain_text
        post.word_count = word_count
        post.reading_time = max(1, round(word_count / 200))
        posts.append(post)

    if not posts:
        print(f"No Markdown posts found in {SOURCE_DIR}", file=sys.stderr)
        return 1

    posts.sort(key=lambda item: (item.date, item.slug), reverse=True)

    POST_DIR.mkdir(parents=True, exist_ok=True)
    index_html = build_index(posts)
    (ROOT / "blog.html").write_text(index_html, encoding="utf-8", newline="\n")

    expected_files: set[str] = set()
    for post in posts:
        output_path = POST_DIR / f"{post.slug}.html"
        output_path.write_text(build_post(post), encoding="utf-8", newline="\n")
        expected_files.add(output_path.name)
        print(f"Built blog/{post.slug}.html ({post.word_count} words, {post.reading_time} min read)")

    # Remove stale generated post pages so the folder matches the Markdown sources.
    for existing in POST_DIR.glob("*.html"):
        if existing.name not in expected_files:
            existing.unlink()
            print(f"Removed stale blog/{existing.name}")

    update_sitemap(posts)
    (ROOT / "feed.xml").write_text(build_feed(posts), encoding="utf-8", newline="\n")
    print(f"Built blog.html ({len(posts)} post{'s' if len(posts) != 1 else ''}), feed.xml, and updated sitemap.xml")
    return 0


if __name__ == "__main__":
    try:
        raise SystemExit(main())
    except (ValueError, OSError) as exc:
        print(f"Blog build failed: {exc}", file=sys.stderr)
        raise SystemExit(1)
