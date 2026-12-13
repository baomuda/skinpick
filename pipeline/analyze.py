# -*- coding: utf-8 -*-
"""需求统计：分类提及、痛感、供给空白、样例引用、品牌/品类热度。

输入 ../data/clean.json，输出 ../data/analysis.json
"""
import json, os, re
from collections import Counter, defaultdict

BASE = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
DATA = os.path.join(BASE, 'build')

PAIN = ['踩雷', '烂脸', '过敏', '闷痘', '爆痘', '泛红', '刺痛', '闭口', '起皮', '爆皮', '翻车', '避雷',
        '不耐受', '刺激', '难受', '崩溃', '救命', '哭', '后悔', '浪费', '心疼', '纠结', '不知道', '不敢',
        '怕', '担心', '烦', '焦虑', '自卑', '智商税', '没用', '无效', '白花钱', '浪费钱']
GAP = ['找了很久', '找了好久', '找不到', '没有找到', '没找到', '没有一款', '没有这种', '哪有', '在哪买',
       '求推荐', '求安利', '求链接', '求个', '有推荐', '推荐一', '推荐个', '推荐下', '有没有推荐', '蹲一个', '蹲',
       '不知道买什么', '不知道选', '选不出来', '对比了半天', '全靠运气', '踩雷无数', '踩了好多',
       '全是广告', '广告太多', '不可信', '不敢信', '测评不真实', '恰饭', '软广', '真实测评', '到底哪个',
       '谁懂', '有没有人', '求真实', '怎么选', '哪个好', '该买哪个', '选哪个']
ASK = ['求', '推荐', '有没有', '怎么', '哪个', '哪款', '为什么', '能不能', '适合', '选', '纠结', '不知道', '想买', '要不要', '值得']

BRANDS = """兰蔻 雅诗兰黛 海蓝之谜 修丽可 倩碧 科颜氏 资生堂 黛珂 茵芙莎 SKII SK-II 希思黎 娇兰 赫莲娜 阿玛尼 圣罗兰 迪奥 香奈儿
纪梵希 芭比波朗 NARS MAC 魅可 完美日记 花西子 毛戈平 橘朵 酵色 INTOYOU 彩棠 卡姿兰 玛丽黛佳 珂拉琪 稚优泉
珀莱雅 薇诺娜 玉泽 至本 溪木源 润百颜 夸迪 可复美 敷尔佳 巨子生物 华熙生物 谷雨 瑷尔博士 毕生之研 逐本 且初
冰溪 绽妍 芯丝翠 宝拉珍选 理肤泉 雅漾 薇姿 适乐肤 优色林 妮维雅 欧莱雅 玉兰油 旁氏 露得清 芙丽芳丝 芳珂
安耐晒 碧柔 苏菲娜 城野医生 怡丽丝尔 悦木之源 欧舒丹 雅顿 露华浓 美宝莲 3CE 植村秀 玫珂菲 汤姆福特 古驰
娇韵诗 馥蕾诗 悦诗风吟 雪花秀 珂润 澳尔滨 高丝 嘉娜宝 曼秀雷敦 大宝 百雀羚 自然堂 韩束 丸美 佰草集
片仔癀 相宜本草 蜂花 上海家化 郁美净 修丽可 欧邦琪 仙丽施 醉象 芳疗 悦碧施 莱珀妮 雪花秀 呼吸 苏秘""".split()

CATS = ['C01 肤质适配', 'C02 成分与功效', 'C03 色号与试色', 'C04 预算与性价比', 'C05 真假与渠道',
        'C06 搭配与顺序', 'C07 踩雷与过敏', 'C08 国货与大牌', 'C09 场景与人群', 'C10 试用与小样',
        'C11 口碑与测评', 'C12 购买决策']

BRAND_ALIAS = {'SKII': 'SK-II', 'SK-II': 'SK-II', 'MAC': 'MAC', '魅可': 'MAC', 'INTOYOU': 'INTO YOU', '3CE': '3CE'}


def hit(text, words):
    return [w for w in words if w in text]


def main():
    rows = json.load(open(os.path.join(DATA, 'clean.json'), encoding='utf-8'))
    total = len(rows)

    per = {}
    for cat in CATS:
        items = [r for r in rows if cat in r['cats']]
        n = len(items)
        pain = sum(1 for r in items if hit(r['text'], PAIN))
        gap = sum(1 for r in items if hit(r['text'], GAP))
        ask = sum(1 for r in items if hit(r['text'], ASK))
        # 取互动最高、长度适中的若干条作为引用样例
        quotes = sorted(items, key=lambda r: (r.get('like_count') or 0, len(r['text'])), reverse=True)[:8]
        per[cat] = {
            'mentions': n,
            'share': round(n / total * 100, 1) if total else 0,
            'pain_share': round(pain / n * 100, 1) if n else 0,
            'gap_share': round(gap / n * 100, 1) if n else 0,
            'ask_share': round(ask / n * 100, 1) if n else 0,
            'avg_len': round(sum(len(r['text']) for r in items) / n, 1) if n else 0,
            'avg_like': round(sum((r.get('like_count') or 0) for r in items) / n, 1) if n else 0,
            'quotes': [{'text': r['text'][:120], 'likes': r.get('like_count') or 0,
                        'note': (r.get('note_title') or '')[:40]} for r in quotes],
        }

    bc = Counter()
    for r in rows:
        for b in BRANDS:
            if b in r['text']:
                bc[BRAND_ALIAS.get(b, b)] += 1

    kwc = Counter(r.get('keyword') or '' for r in rows)

    out = {
        'total_valid': total,
        'per_category': per,
        'brand_mentions': bc.most_common(30),
        'keyword_top': kwc.most_common(15),
        'avg_len': round(sum(len(r['text']) for r in rows) / total, 1) if total else 0,
        'ask_share': round(sum(1 for r in rows if hit(r['text'], ASK)) / total * 100, 1) if total else 0,
        'pain_share': round(sum(1 for r in rows if hit(r['text'], PAIN)) / total * 100, 1) if total else 0,
        'gap_share': round(sum(1 for r in rows if hit(r['text'], GAP)) / total * 100, 1) if total else 0,
        'multi_label_rate': round(sum(1 for r in rows if len(r['cats']) >= 2) / total * 100, 1) if total else 0,
    }
    json.dump(out, open(os.path.join(DATA, 'analysis.json'), 'w', encoding='utf-8'), ensure_ascii=False, indent=2)

    print(f"有效评论 {total}｜平均字数 {out['avg_len']}｜含诉求 {out['ask_share']}%｜含痛感 {out['pain_share']}%｜含供给空白 {out['gap_share']}%")
    print('-' * 70)
    for cat in CATS:
        p = per[cat]
        print(f"{cat:<12} 提及{p['mentions']:>4} ({p['share']:>4}%)  痛感{p['pain_share']:>5}%  空白{p['gap_share']:>5}%  诉求{p['ask_share']:>5}%")
    print('-' * 70)
    print('品牌提及 Top10:', '、'.join(f"{b}({c})" for b, c in bc.most_common(10)))


if __name__ == '__main__':
    main()
