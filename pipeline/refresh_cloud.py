# -*- coding: utf-8 -*-
"""肤择 SkinPick — 云端数据刷新（GitHub Actions 每天自动跑）。

和本机的 tools/refresh.py 是同一套逻辑，区别只在路径：
    仓库根/
      data-src/raw/*.jsonl   原始评论（提交进仓库，云端据此重算）
      pipeline/*.py          清洗 clean → 统计 analyze → 证据 evidence
      build/*.json           中间产物（不提交）
      data/*.json            线上数据（提交，Pages 直接发布）

每次运行会做四件事：
  1. 从原始评论重跑清洗 / 统计 / 证据，刷新 data/stats.json、data/evidence.json；
  2. 重算 data/meta.json（产品数、品牌数、评论漏斗、本次各阶段耗时）；
  3. 按当天日期确定性地抽一批「今日样本」写进 data/daily.json（每天换一批原话）；
  4. 把本次运行追加进 data/history.json（线上「后台运行记录」就是它）。

任何一步失败都以非 0 退出，Actions 会标红，不会把坏数据推上线。
"""
import json
import os
import random
import subprocess
import sys
import time
from datetime import datetime, timedelta, timezone

sys.stdout.reconfigure(encoding='utf-8')

BASE = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
BUILD = os.path.join(BASE, 'build')
DATA = os.path.join(BASE, 'data')
PY = sys.executable
TZ = timezone(timedelta(hours=8))
HISTORY_KEEP = 40
DAILY_QUOTES = 6
HOT_TERMS = 8
SKINS = ['干', '混干', '中性', '混油', '油', '敏感', '痘']


def now():
    return datetime.now(TZ)


def load(path, default=None):
    if not os.path.exists(path):
        return default
    with open(path, 'r', encoding='utf-8-sig') as f:
        return json.load(f)


def dump(path, obj, indent=1):
    os.makedirs(os.path.dirname(path), exist_ok=True)
    with open(path, 'w', encoding='utf-8') as f:
        json.dump(obj, f, ensure_ascii=False, indent=indent)
        f.write('\n')
    return os.path.getsize(path)


def stage(script, note=''):
    t0 = time.time()
    p = subprocess.run([PY, os.path.join(BASE, 'pipeline', script)], cwd=BASE,
                       capture_output=True, text=True, encoding='utf-8', errors='replace')
    cost = round(time.time() - t0, 1)
    ok = p.returncode == 0
    if not ok:
        print(f'  × {script}')
        print('    ' + (p.stderr or p.stdout or '').strip()[-1500:].replace('\n', '\n    '))
    else:
        print(f'  ✓ {script:<12} {cost:>5.1f}s')
    return ok, cost, note


def merge_inbox():
    """把 data-src/inbox/*.jsonl 增量并入 data-src/raw/，只加不删。

    采集一次（本机跑 crawler）→ 把新 jsonl 丢进 data-src/inbox/ → 提交 → 云端自动并库重算。
    同一个 id 只保留最先出现的那条，永远不会因为重跑而丢数据。
    """
    inbox = os.path.join(BASE, 'data-src', 'inbox')
    raw = os.path.join(BASE, 'data-src', 'raw')
    if not os.path.isdir(inbox):
        return 0, 0
    added_total = files = 0
    for name in sorted(os.listdir(inbox)):
        if not name.endswith('.jsonl'):
            continue
        src = os.path.join(inbox, name)
        dst = os.path.join(raw, name)
        have = set()
        if os.path.exists(dst):
            with open(dst, encoding='utf-8') as f:
                for line in f:
                    line = line.strip()
                    if not line:
                        continue
                    try:
                        row = json.loads(line)
                    except json.JSONDecodeError:
                        continue
                    rid = row.get('comment_id') or row.get('note_id')
                    if rid:
                        have.add(str(rid))
        added = 0
        with open(dst, 'a', encoding='utf-8', newline='\n') as out:
            with open(src, encoding='utf-8') as f:
                for line in f:
                    line = line.strip()
                    if not line:
                        continue
                    try:
                        row = json.loads(line)
                    except json.JSONDecodeError:
                        continue
                    rid = str(row.get('comment_id') or row.get('note_id') or '')
                    if rid and rid in have:
                        continue
                    if rid:
                        have.add(rid)
                    out.write(line + '\n')
                    added += 1
        os.remove(src)
        files += 1
        added_total += added
        if added:
            print(f'  + {name}：新增 {added} 条（只增不删）')
    return files, added_total


def validate_products(items):
    """和 app/validate_data.mjs 同一套规则，云端用 Python 再拦一遍。"""
    problems = []
    seen_id, seen_key = set(), set()
    for p in items:
        pid = p.get('id')
        if not pid:
            problems.append('有产品缺 id')
        elif pid in seen_id:
            problems.append(f'id 重复：{pid}')
        seen_id.add(pid)

        key = (p.get('brand'), p.get('name'))
        if key in seen_key:
            problems.append(f'品牌+名重复：{key[0]} {key[1]}')
        seen_key.add(key)

        try:
            price = float(p.get('price'))
            if price <= 0:
                problems.append(f'{pid} 价格不是正数：{p.get("price")}')
        except (TypeError, ValueError):
            problems.append(f'{pid} 价格缺失：{p.get("price")}')

        skin = p.get('skin') or []
        if not isinstance(skin, list) or not skin:
            problems.append(f'{pid} 缺 skin')
        for s in skin:
            if s not in SKINS:
                problems.append(f'{pid} 肤质不在白名单：{s}')
    return problems


def build_daily(clean, analysis):
    """按日期抽一批原话：同一天跑多次结果一样，隔天换一批。"""
    day = now().strftime('%Y-%m-%d')
    pool = [c for c in clean
            if len((c.get('text') or '').strip()) >= 14
            and len((c.get('text') or '').strip()) <= 90
            and (c.get('like_count') or 0) >= 0]
    pool.sort(key=lambda c: -(c.get('like_count') or 0))
    head = pool[:400]
    rnd = random.Random(day)
    picks = rnd.sample(head, min(DAILY_QUOTES, len(head))) if head else []
    quotes = [{
        'text': (c.get('text') or '').strip(),
        'like': int(c.get('like_count') or 0),
        'keyword': c.get('keyword') or '',
        'cats': c.get('cats') or [],
    } for c in picks]

    per_cat = analysis.get('per_category') or {}
    themes = []
    for name, v in per_cat.items():
        if isinstance(v, dict):
            themes.append((name, v.get('count') or v.get('mentions') or 0))
    themes.sort(key=lambda x: -x[1])
    hot = [{'term': k, 'n': n} for k, n in (analysis.get('keyword_top') or [])[:HOT_TERMS]]
    return {
        'date': day,
        'generatedAt': now().isoformat(timespec='seconds'),
        'quotes': quotes,
        'hotTerms': hot,
        'themes': [{'name': n, 'n': c} for n, c in themes[:4]],
    }


def main():
    t0 = time.time()
    started = now()
    print(f'== 云端刷新 {started.strftime("%Y-%m-%d %H:%M:%S")} ==')
    os.makedirs(BUILD, exist_ok=True)

    files, added = merge_inbox()
    if files:
        print(f'  ✓ 收件箱并入 {added} 条新数据（{files} 个文件）')

    prev_meta = load(os.path.join(DATA, 'meta.json'), {}) or {}
    prev_comments = (prev_meta.get('comments') or {}).get('raw') or 0
    prev_products = prev_meta.get('products') or 0

    stages, ok_all = [], True
    for script in ('clean.py', 'analyze.py', 'evidence.py'):
        ok, cost, _ = stage(script)
        stages.append({'name': script.replace('.py', ''), 'ok': ok, 'seconds': cost})
        ok_all &= ok
    if not ok_all:
        print('== 清洗/统计/证据失败，终止 ==')
        return 1

    products_doc = load(os.path.join(DATA, 'products.json'), None)
    if products_doc is None:
        print('  × data/products.json 不存在')
        return 1
    items = products_doc['products'] if isinstance(products_doc, dict) else products_doc
    problems = validate_products(items)
    stages.append({'name': 'validate', 'ok': not problems, 'seconds': 0})
    if problems:
        print(f'  × 产品库体检 {len(problems)} 个问题：')
        for p in problems[:10]:
            print('    ' + p)
        return 1
    print(f'  ✓ 产品库体检  problemCount: 0（{len(items)} 支）')

    clean = load(os.path.join(BUILD, 'clean.json'), [])
    stats = load(os.path.join(BUILD, 'clean_stats.json'), {}) or {}
    analysis = load(os.path.join(BUILD, 'analysis.json'), {}) or {}

    # 只增不删：这一轮的数字不能比上一轮小，小了就是数据被覆盖/丢了，直接失败
    cur_comments = stats.get('raw') or 0
    if cur_comments < prev_comments:
        print(f'  × 评论总数下降：{prev_comments} → {cur_comments}，拒绝覆盖，终止')
        return 1
    if len(items) < prev_products:
        print(f'  × 产品数下降：{prev_products} → {len(items)}，拒绝覆盖，终止')
        return 1
    delta = cur_comments - prev_comments
    if delta:
        print(f'  ✓ 本轮新增评论 {delta} 条（{prev_comments} → {cur_comments}）')

    daily = build_daily(clean, analysis)
    dump(os.path.join(DATA, 'daily.json'), daily)
    print(f'  ✓ data/daily.json  今日样本 {len(daily["quotes"])} 条 / 热词 {len(daily["hotTerms"])} 个')

    flags = sorted({f for p in items for f in (p.get('flags') or [])})
    cats = sorted({p.get('cat') for p in items if p.get('cat')})
    prices = [float(p.get('price') or 0) for p in items if p.get('price')]
    t = now()
    meta = {
        'generatedAt': t.isoformat(timespec='seconds'),
        'generatedAtText': t.strftime('%Y-%m-%d %H:%M'),
        'generatedAtDate': t.strftime('%Y-%m-%d'),
        'products': len(items),
        'brands': len({p.get('brand') for p in items if p.get('brand')}),
        'flags': len(flags),
        'cats': len(cats),
        'priceMin': int(min(prices)) if prices else 0,
        'priceMax': int(max(prices)) if prices else 0,
        'comments': {
            'raw': stats.get('raw') or 0,
            'valid': stats.get('valid') or 0,
            'notes': stats.get('notes') or 0,
            'rate': stats.get('rate') or 0,
        },
        'sources': {
            'comments': '小红书公开评论（关键词检索 → 笔记详情 → 评论含楼中楼）',
            'products': '人工整理的演示产品库 + 人工核价',
        },
        'stages': stages,
        'inboxAdded': added,
        'pipeline': 'GitHub Actions · pipeline/refresh_cloud.py',
        'cloud': {
            'trigger': os.environ.get('GITHUB_EVENT_NAME') or 'local',
            'runId': os.environ.get('GITHUB_RUN_ID') or '',
            'sha': (os.environ.get('GITHUB_SHA') or '')[:7],
        },
    }
    size = dump(os.path.join(DATA, 'meta.json'), meta)
    print(f'  ✓ data/meta.json  {meta["products"]} 支 / {meta["brands"]} 品牌 / '
          f'评论 {meta["comments"]["raw"]} → {meta["comments"]["valid"]}（{size} B）')

    history_path = os.path.join(DATA, 'history.json')
    hist = load(history_path, {'runs': []}) or {'runs': []}
    runs = hist.get('runs') or []
    runs.append({
        'at': started.isoformat(timespec='seconds'),
        'atText': started.strftime('%Y-%m-%d %H:%M'),
        'ok': True,
        'trigger': meta['cloud']['trigger'],
        'seconds': round(time.time() - t0, 1),
        'comments': meta['comments'],
        'products': meta['products'],
        'brands': meta['brands'],
        'added': delta,
    })
    hist = {'runs': runs[-HISTORY_KEEP:], 'updatedAt': t.isoformat(timespec='seconds')}
    dump(history_path, hist)
    print(f'  ✓ data/history.json  共 {len(hist["runs"])} 次运行记录')

    print(f'== 完成，用时 {time.time() - t0:.1f}s ==')
    return 0


if __name__ == '__main__':
    sys.exit(main())
