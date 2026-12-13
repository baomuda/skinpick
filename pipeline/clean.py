# -*- coding: utf-8 -*-
"""清洗小红书评论：规则与《需求分析报告》参考方法论一致，词表换成本领域。

输入：../data/raw/xhs_comments.jsonl
输出：../data/clean.json（逐条清洗结果）、../data/clean_stats.json（漏斗统计）
"""
import json, re, os, sys, io
from collections import Counter, defaultdict

BASE = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
RAW = os.path.join(BASE, 'data-src', 'raw')
OUT = os.path.join(BASE, 'build')

# ---------------- 词表 ----------------
# 领域相关词：命中任意一个才算与化妆品/护肤相关
DOMAIN = """
护肤 皮肤 肌肤 面部 脸部 脸颊 脸 面膜 眼膜 颈膜 水乳 水乳霜 爽肤水 柔肤水 化妆水 乳液 面霜 眼霜 精华 精华液 原液 安瓶 肌底液 洁面 洗面奶 洁颜 卸妆 卸妆油 卸妆水 卸妆膏 卸妆乳 磨砂膏 去角质 刷酸 酸类 水杨酸 果酸 杏仁酸 乳酸 壬二酸 玻尿酸 透明质酸 烟酰胺 视黄醇 a醇 A醇 维c VC 维生素c 神经酰胺 角鲨烷 积雪草 泛醇 甘油 氨基酸 皂基 表活 成分 配方 浓度 耐受 建立耐受 屏障 角质层 油皮 干皮 混油 混干 中性皮 敏感肌 敏感 痘肌 痘痘 长痘 爆痘 闭口 粉刺 黑头 白头 毛孔 出油 控油 滋润 保湿 补水 美白 提亮 祛斑 淡斑 抗老 抗皱 抗氧化 紧致 修护 修复 舒缓 镇静 镇静 泛红 红血丝 刺痛 过敏 烂脸 闷痘 搓泥 卡粉 斑驳 脱妆 浮粉 起皮 爆皮 暗沉 黄气 痘印 色斑 医美 光子嫩肤 水光针 皮秒 刷酶 换季 熬夜 彩妆 化妆 妆容 粉底 粉底液 气垫 遮瑕 定妆 散粉 蜜粉 粉饼 腮红 眼影 眼线 眉笔 眉粉 睫毛膏 高光 修容 口红 唇釉 唇泥 唇膏 唇彩 唇线 隔离 妆前 防晒 防晒霜 防晒喷雾 香水 身体乳 护手霜 洗发水 沐浴露 牙膏 素颜霜 妆感 持妆 服帖 色号 试色 假白 假滑 质地 肤感 上脸 涂脸 抹脸 涂在 推荐 测评 种草 拔草 踩雷 智商税 平替 大牌 国货 专柜 旗舰店 免税 代购 小样 试用 正装 回购 空瓶 成分党 早c晚a 早C晚A
""".split()

# 广告/引流特征（注意："求链接""求推荐"是需求表达，不能算广告）
AD_PAT = [
    '加微信', '加v信', '加V信', '加vx', '加VX', '私信我', '需要的私', '私我拿', '代购', '招代理', '一件代发',
    '二维码', '扫码', '点击领取', '免费送', '包邮', '厂家', '批发', '秒杀', '全网最低', '正品保证',
    '假一赔', '联系我', '小黄车', '橱窗', '优惠券', '领券', '店铺地址', '微信', '薇信', '扣扣',
]

# 诉求/场景词（用于质量分）
NEED_WORDS = ['推荐', '求', '有没有', '怎么', '如何', '哪个', '哪款', '为什么', '能不能', '可不可以',
              '适合', '选', '纠结', '不知道', '想买', '该买', '要不要', '值得', '好用', '不好用',
              '踩雷', '避雷', '翻车', '效果', '区别', '对比', '平替', '替代']
EMO_WORDS = ['崩溃', '救命', '哭', '难受', '烦', '焦虑', '自卑', '后悔', '心疼', '浪费', '气死', '无语',
             '救命啊', '要命', '绝望', '心累', '离谱', '栓Q', '栓q']

# 需求分类词表（12 类，多标签）
CATS = {
    'C01 肤质适配': ['油皮', '干皮', '混油', '混干', '敏感肌', '痘肌', '中性皮', '肤质', 't区', 'T区', '外油内干', '不好选'],
    'C02 成分与功效': ['成分', '烟酰胺', '视黄醇', 'a醇', 'A醇', '水杨酸', '果酸', '杏仁酸', '壬二酸', 'VC', '维c', '玻尿酸',
                  '神经酰胺', '积雪草', '角鲨烷', '耐受', '浓度', '功效', '美白', '抗老', '抗皱', '抗氧化', '祛斑', '淡斑'],
    'C03 色号与试色': ['色号', '试色', '假白', '黄一白', '黄二白', '冷白皮', '暖皮', '选色', '上脸颜色', '显白', '显黑', '色差'],
    'C04 预算与性价比': ['预算', '学生党', '平价', '性价比', '便宜', '贵', '几十', '百元', '平替', '大牌平替', '价格', '划算', '值不值'],
    'C05 真假与渠道': ['假货', '真假', '鉴定', '代购', '专柜', '免税', '旗舰店', '渠道', '正品', '小样真假', '官网', '海淘'],
    'C06 搭配与顺序': ['顺序', '搭配', '叠涂', '叠加', '搓泥', '冲突', '先用', '后用', '早c晚a', '早C晚A', '水乳精华', '步骤'],
    'C07 踩雷与过敏': ['踩雷', '烂脸', '过敏', '闷痘', '爆痘', '泛红', '刺痛', '闭口', '起皮', '爆皮', '翻车', '避雷', '不耐受', '刺激'],
    'C08 国货与大牌': ['国货', '大牌', '进口', '国际品牌', '国产', '品牌', '牌子', '小众'],
    'C09 场景与人群': ['学生', '孕期', '孕妇', '哺乳', '男士', '男生', '医美', '术后', '换季', '熬夜', '军训', '油痘', '熟龄', '初老', '25岁', '30岁'],
    'C10 试用与小样': ['小样', '试用', '分装', '买小样', '中样', '正装', '先试', '试了再买', '怕买错', '浪费'],
    'C11 口碑与测评': ['测评', '种草', '拔草', '榜单', '排行', '对比', '功课', '攻略', '真实', '推荐', '红黑榜', '素人'],
    'C12 购买决策': ['买什么', '不知道买', '求推荐', '推荐一下', '选哪个', '纠结', '该买', '要不要买', '值得买', '求安利', '安利'],
}

def has_any(text, words):
    return [w for w in words if w in text]

def norm(t):
    t = re.sub(r'\[[^\]]{1,8}R\]', '', t)      # 去掉 [害羞R] 这类表情标记
    t = re.sub(r'\s+', '', t)
    return t

def quality_score(text, likes):
    s = 0
    L = len(text)
    s += min(L / 20.0, 3) * 10                  # 长度 0-30
    if has_any(text, NEED_WORDS): s += 20       # 有明确诉求
    if has_any(text, EMO_WORDS): s += 15        # 有情绪
    if likes > 0: s += 10                       # 有互动
    if re.search(r'[A-Za-z]{2,}', text): s += 10  # 提到具体产品/成分英文名
    return round(s, 1)

def main():
    comments, notes = [], {}
    with open(os.path.join(RAW, 'xhs_comments.jsonl'), encoding='utf-8') as f:
        for line in f:
            line = line.strip()
            if line:
                comments.append(json.loads(line))
    np_ = os.path.join(RAW, 'xhs_notes.jsonl')
    if os.path.exists(np_):
        with open(np_, encoding='utf-8') as f:
            for line in f:
                if line.strip():
                    n = json.loads(line)
                    notes[n['note_id']] = n

    stats = Counter()
    stats['raw'] = len(comments)
    seen, rows = set(), []

    for c in comments:
        text = norm(c.get('content', ''))
        reasons = []
        stats['stage_input'] += 1
        if len(text) < 8:
            reasons.append('过短')
        if has_any(text, AD_PAT):
            reasons.append('广告')
        if not has_any(text, DOMAIN):
            reasons.append('非领域')
        key = text[:120]
        if key in seen:
            reasons.append('重复')
        q = quality_score(text, c.get('like_count', 0) or 0)
        if q < 30:
            reasons.append('低质量')

        rec = dict(c)
        rec['text'] = text
        rec['quality'] = q
        rec['drop_reasons'] = reasons
        rec['cats'] = [k for k, ws in CATS.items() if has_any(text, ws)]
        rec['domain_hits'] = has_any(text, DOMAIN)[:5]
        if not reasons:
            seen.add(key)
            rows.append(rec)
        else:
            stats['drop_' + reasons[0]] += 1

    stats['valid'] = len(rows)
    stats['demand_hits'] = sum(1 for r in rows if r['cats'])
    stats['notes'] = len(notes)
    stats['note_ids_in_comments'] = len({r.get('note_id') for r in rows})
    stats['keywords'] = len({r.get('keyword') for r in rows})

    cat_counts = Counter()
    for r in rows:
        for k in r['cats']:
            cat_counts[k] += 1
    stats['cat_counts'] = dict(cat_counts.most_common())

    with open(os.path.join(OUT, 'clean.json'), 'w', encoding='utf-8') as f:
        json.dump(rows, f, ensure_ascii=False, indent=1)
    with open(os.path.join(OUT, 'clean_stats.json'), 'w', encoding='utf-8') as f:
        json.dump(stats, f, ensure_ascii=False, indent=2)

    print(json.dumps({k: v for k, v in stats.items() if k != 'cat_counts'}, ensure_ascii=False, indent=2))
    for k, v in stats['cat_counts'].items():
        print(f"{k}: {v}")

if __name__ == '__main__':
    main()
