export type Lang = 'pt' | 'en' | 'es';

/** post: blog post with frontmatter. carousel: slide spec JSON. copy: republish .md whose deliverables sit in fenced blocks. text: any .txt, the whole file is prose (fenced code skipped). */
export type Format = 'post' | 'carousel' | 'copy' | 'text';

/** alt: an image's alt text or caption, read only by rules that ask for it (roles: ['alt']). */
export type Role = 'title' | 'body' | 'item' | 'heading' | 'paragraph' | 'alt';

export type Severity = 'error' | 'warning';

export interface Segment {
  readonly text: string;
  readonly role: Role;
  readonly lang: Lang;
  /** Human pointer to the source: "slides[7].title" or "line 42". */
  readonly where: string;
  /** Carousel slide kind, when the segment comes from a slide. */
  readonly slideKind?: string;
}

export interface Doc {
  readonly path: string;
  readonly format: Format;
  readonly lang: Lang;
  readonly segments: readonly Segment[];
  /** The file as written, for rules that look at what extraction drops (link targets, code blocks). */
  readonly raw: string;
}

export interface Finding {
  readonly rule: string;
  readonly severity: Severity;
  readonly where: string;
  readonly quote: string;
  readonly message: string;
  readonly fix: string;
}

export interface Rule {
  readonly id: string;
  readonly severity: Severity;
  /** What the rule catches, shown in the report. */
  readonly message: string;
  /** How to rewrite, shown to the agent that will fix it. */
  readonly fix: string;
  readonly langs?: readonly Lang[];
  readonly formats?: readonly Format[];
  readonly roles?: readonly Role[];
  readonly skipSlideKinds?: readonly string[];
  /** Returns the offending quotes found in the segment. */
  readonly test: (segment: Segment) => readonly string[];
}

export interface DocRule {
  readonly id: string;
  readonly severity: Severity;
  readonly formats?: readonly Format[];
  /** Languages whose text the rule reads (it filters by segment language itself). */
  readonly langs?: readonly Lang[];
  readonly test: (doc: Doc) => readonly Finding[];
}
