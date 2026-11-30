# Measures first person, rhythm and punctuation of a markdown post.
# Usage: python3 <blog-writing plugin>/skills/writing-rules/scripts/measure_voice.py path/to/post.md
# How to read the result: rules fewer-periods and varied-rhythm in RULES.md (first person near zero, sentence length deviation well below 9, or more periods than commas, are warnings).
import re
import statistics
import sys

t = open(sys.argv[1], encoding="utf-8").read()
t = re.sub(r"^---\n.*?\n---\n", "", t, flags=re.S)  # frontmatter
t = re.sub(r"```.*?```", "", t, flags=re.S)  # code blocks
t = re.sub(r"^\|.*\|$", "", t, flags=re.M)  # tables
words = re.findall(r"\b\w+\b", t.lower())
sentences = [f for f in re.split(r"(?<=[.!?])\s+", t) if f.strip()]
lengths = [len(re.findall(r"\b\w+\b", f)) for f in sentences]
first_person = {"eu", "meu", "minha", "meus", "minhas", "me", "comigo", "i", "my", "mine", "me", "yo", "mi", "mis", "conmigo"}
hits = sum(w in first_person for w in words)
print("words", len(words))
print("first person per thousand", round(1000 * hits / len(words), 1))
print("sentences", len(sentences), "mean", round(statistics.mean(lengths), 1), "stdev", round(statistics.pstdev(lengths), 1))
print("sentences with 6 words or fewer", sum(n <= 6 for n in lengths), "sentences with 35 or more", sum(n >= 35 for n in lengths))
print("periods per thousand", round(1000 * t.count(".") / len(words), 1), "commas per thousand", round(1000 * t.count(",") / len(words), 1))
print("question marks", t.count("?"), "exclamation marks", t.count("!"), "parentheses", t.count("("))
# Rule varied-rhythm. Human marks models drop: a post with none of them, or under 0.5 parentheses per
# 1,000 words, reads like a model (João's published posts measure 0.9 to 6.5, models about 0.15).
prose = re.sub(r"\[([^\]]*)\]\([^)]*\)", r"\1", t)  # link targets are not punctuation
parens_per_mil = 1000 * prose.count("(") / len(words)
human_marks = prose.count("(") + prose.count("?") + prose.count("!") + prose.count("...") + prose.count("…")
print("parentheses per thousand", round(parens_per_mil, 1))
if human_marks == 0 or parens_per_mil < 0.5:
    print("WARN punctuation: no parenthesis, '?', '!' or '...' in the body, or under 0.5 parentheses per thousand words")
# Flat rhythm needs two of three: few short sentences, low length deviation, sections of nearly equal size.
sections = [len(re.findall(r"\b\w+\b", s)) for s in re.split(r"^## .*$", t, flags=re.M)[1:]]
section_cv = statistics.pstdev(sections) / statistics.mean(sections) if len(sections) >= 4 and statistics.mean(sections) else None
short_share = sum(n <= 12 for n in lengths) / len(lengths)
print("sentences with 12 words or fewer", f"{round(100 * short_share)}%", "section size variation", "n/a" if section_cv is None else round(section_cv, 2))
flat = [short_share < 0.10, statistics.pstdev(lengths) < 6, section_cv is not None and section_cv < 0.12]
if len(sentences) >= 40 and sum(flat) >= 2:
    print("WARN rhythm: flat (two of: under 10% short sentences, length deviation under 6, sections of nearly equal size)")
# Portuguese only (rule fewer-periods): clauses joined by "e" against clauses joined by their real relation.
# Detects Portuguese by words Spanish and English do not have, and counts only clause-joining words
# ("que", "pra", "como" are mostly relative pronoun or preposition, so they stay out).
subordinators = {"porque", "quando", "se", "então", "mas", "enquanto", "embora"}
if sum(w in {"não", "você", "pra", "também", "então"} for w in words) > sum(w in {"the", "and", "no", "también", "pero"} for w in words):
    e_count = sum(w == "e" for w in words)
    sub_count = sum(w in subordinators for w in words) + len(re.findall(r"\bsó que\b", t.lower()))
    print("pt: 'e' per thousand", round(1000 * e_count / len(words), 1), "subordinators per thousand", round(1000 * sub_count / len(words), 1))
    # Short, comma-poor sentences across the whole post (kenimo49 2026: TabNews humans 1.14 commas per
    # sentence, models 0.6 to 0.7). João's posts measure 1.4 to 1.7 and always have a sentence over 40
    # words, so both conditions must hold, and a post under 20 sentences is never scored.
    commas_per_sentence = t.count(",") / len(sentences)
    print("pt: commas per sentence", round(commas_per_sentence, 2), "longest sentence", max(lengths))
    if len(sentences) >= 20 and commas_per_sentence < 0.9 and max(lengths) <= 35:
        print("WARN pt rhythm: short, comma-poor sentences across the post (under 0.9 commas per sentence and none over 35 words), join neighbors by their real relation (porque, quando, se, então, que, mas)")
