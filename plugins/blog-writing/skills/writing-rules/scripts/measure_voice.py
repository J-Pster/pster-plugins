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
