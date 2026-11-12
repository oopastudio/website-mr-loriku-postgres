#!/usr/bin/env python3
"""slop-check: count AI-template tells in HTML/JSX/CSS files. Usage: slop-check.py <files...>"""
import re, sys
RULES = [
 ("gradient", r"bg-gradient|from-\w+-\d+\s+to-\w+-\d+|linear-gradient|radial-gradient|bg-clip-text"),
 ("glass/glow", r"backdrop-blur|backdrop-filter|box-shadow:[^;]*\d{2,}px[^;]*rgba\([^)]*0\.[3-9]"),
 ("eyebrow/uppercase-tracked", r"(uppercase[^\"']*tracking-|tracking-\w+[^\"']*uppercase|letter-spacing:\s*0\.\d+em;[^}]*text-transform:\s*uppercase|text-transform:\s*uppercase;[^}]*letter-spacing)"),
 ("eyebrow-above-heading", r"<(p|span|div|small)[^>]*>\s*[^<]{1,40}\s*</\1>\s*(<!--.*?-->\s*)?<h[1-3]\b"),
 ("emoji-as-icon", r"(<(button|a|li|span)[^>]*>\s*[\U0001F300-\U0001FAFF\u2600-\u27BF])"),
 ("arrow-on-link", r"(→|&rarr;|&#8594;)"),
 ("three-card-grid", r"grid-cols-3|grid-template-columns:\s*repeat\(3"),
 ("default-font-as-display", r"font-family:[^;]*\b(Inter|Roboto)\b|fonts\.googleapis\.com[^\"']*(Inter|Roboto)"),
 ("buzzwords", r"\b(seamless(ly)?|elevate|unlock|empower(ing)?|cutting-edge|best-in-class|innovative|journey|solutions|game-changing|next-level|effortless(ly)?)\b"),
 ("unsourced-number", r"\b\d{1,3}(,\d{3})+\+|\b\d+k\+|99\.9%|\b\d{2,3}%\s+(faster|better|more)"),
 ("generic-cta", r">\s*(Get started|Learn more|Get Started|Learn More)\s*<"),
 ("scroll-animation", r"animate-(fade|slide)|data-aos|IntersectionObserver"),
 ("second-wave-palette", r"#F4F1EA|#0B0B0B|#D97757"),
 ("emoji-bullet", r"<li>\s*[\U0001F300-\U0001FAFF✅✨🚀]"),
 ("numbered-markers", r">\s*0[1-9]\s*<"),
 ("middle-dot-meta", r"\w\s·\s\w[^<]*\s·\s\w"),
]
ICON_LIBS = r"from ['\"](lucide-react|@heroicons/react|react-icons|@phosphor-icons/react|@tabler/icons-react|@fortawesome|@expo/vector-icons|react-feather|@mui/icons-material)"
libs_all = set()
total = 0
for path in sys.argv[1:]:
    try: text = open(path, encoding="utf-8", errors="ignore").read()
    except Exception as e: print(path, e); continue
    for name, rx in RULES:
        hits = [m for m in re.finditer(rx, text, re.I)]
        if hits:
            total += len(hits)
            lines = sorted({text.count("\n", 0, m.start()) + 1 for m in hits})
            print(f"{path}: {name} x{len(hits)} (lines {lines[:6]}{'...' if len(lines)>6 else ''})")
    libs_all |= set(m.group(1) for m in re.finditer(ICON_LIBS, text))
if len(libs_all) > 1:
    total += 1; print(f"mixed icon libraries: {sorted(libs_all)} (use one set, one stroke width)")
print(f"TOTAL findings: {total}")
sys.exit(1 if total else 0)
