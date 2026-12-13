# -*- coding: utf-8 -*-
"""从清洗后的评论里抽取"场景证据"：每个主题挑出可引用的真实原话，供前端展示。

输出 app/data/evidence.json
"""
import json
import os
import re

BASE = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
CLEAN = os.path.join(BASE, "build", "clean.json")
OUT = os.path.join(BASE, "data", "evidence.json")
STATS_IN = os.path.join(BASE, "build", "clean_stats.json")
STATS_OUT = os.path.join(BASE, "data", "stats.json")

# key 与规则/产品标记对齐
THEMES = [
    ("R05", "皂基洁面洗完为什么紧绷", ["皂基", "洗完脸干", "洗完很干", "拔干", "紧绷", "脱脂"]),
    ("R01", "刷酸/水杨酸为什么会爆痘泛红", ["刷酸", "水杨酸", "果酸", "爆痘", "烂脸", "建立耐受"]),
    ("R03", "A醇/早C晚A用到脱皮刺痛", ["A醇", "早C晚A", "视黄醇", "脱皮", "刺痛", "不耐受"]),
    ("R04", "烟酰胺不耐受是什么体验", ["烟酰胺", "不耐受", "长闭口", "越用越"]),
    ("R07", "防晒和底妆搓泥假白", ["搓泥", "假白", "泛白", "卡粉", "闷痘"]),
    ("R12", "卸妆油没乳化会闷痘", ["卸妆油", "乳化", "卸不干净", "闷痘"]),
    ("P1", "孕期到底哪些成分要避开", ["孕期", "怀孕", "哺乳", "孕妇能用"]),
    ("P3", "医美术后为什么不能乱用功效产品", ["医美", "光电", "刷酸后", "反黑", "术后"]),
    ("C03", "粉底色号选错有多显脏", ["色号", "选错", "发灰", "假面", "黄一白", "冷白皮"]),
    ("C04", "平替到底能不能替", ["平替", "智商税", "不值", "学生党", "性价比"]),
    ("C10", "为什么建议先买小样", ["小样", "正装", "试用装", "先试"]),
    ("C11", "测评和广告的可信度", ["广告", "软广", "恰饭", "测评", "不敢相信", "全是广告"]),
]


def load(path, default):
    if not os.path.exists(path):
        return default
    with open(path, "r", encoding="utf-8") as f:
        return json.load(f)


def norm(text):
    return re.sub(r"\s+", " ", text or "").strip()


def pick(records, words, limit=4):
    hits = []
    for r in records:
        t = r.get("text") or ""
        if not t:
            continue
        if any(w in t for w in words):
            hits.append(r)
    hits.sort(key=lambda r: (-(r.get("like_count") or 0), -len(r.get("text") or "")))
    out, seen = [], set()
    for r in hits:
        t = norm(r["text"])
        # 只要足够短、能独立读懂的句子，前端引用更好看
        if len(t) > 220:
            t = t[:200].rstrip("，。、 ") + "…"
        key = t[:30]
        if key in seen:
            continue
        seen.add(key)
        out.append({
            "text": t,
            "likes": r.get("like_count") or 0,
            "note": (r.get("note_title") or "")[:40],
            "ip": r.get("ip") or "",
        })
        if len(out) >= limit:
            break
    return len(hits), out


def main():
    records = load(CLEAN, [])
    evidence = []
    for key, title, words in THEMES:
        cnt, quotes = pick(records, words)
        if quotes:
            evidence.append({"key": key, "title": title, "count": cnt, "quotes": quotes})
    os.makedirs(os.path.dirname(OUT), exist_ok=True)
    with open(OUT, "w", encoding="utf-8") as f:
        json.dump(evidence, f, ensure_ascii=False, indent=1)

    s = load(STATS_IN, {})
    stats = {
        "raw": s.get("raw") or s.get("total") or 0,
        "valid": s.get("kept") or s.get("valid") or len(records),
        "notes": s.get("notes") or 0,
        "rate": round(len(records) / max(1, s.get("raw") or len(records)) * 100, 1),
    }
    with open(STATS_OUT, "w", encoding="utf-8") as f:
        json.dump(stats, f, ensure_ascii=False, indent=1)
    print("evidence:", [(e["key"], e["count"]) for e in evidence])
    print("stats:", stats, "| clean_stats keys:", list(s.keys())[:12])


if __name__ == "__main__":
    main()
